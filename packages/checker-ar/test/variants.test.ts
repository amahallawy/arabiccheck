import { describe, expect, it } from "vitest";
import { MAX_RANK, readWordList, type WordList } from "../src/spell.js";
import { CERTAIN_RATIO, chooseTo, RARE_WORD_RATIO, TO_ME_TOLERANCE, variantCandidates, variantFix } from "../src/variants.js";

/** A word list with each word at the given rank; `known` are in it as known misspellings, `more` in the larger list. */
function at(ranks: Record<string, number>, { known = [], more = [] }: { known?: string[]; more?: string[] } = {}): WordList {
  const size = Math.max(...Object.values(ranks));
  const vocab = Array.from({ length: size }, () => "");
  for (const [word, rank] of Object.entries(ranks)) vocab[rank - 1] = word;
  const valid = new Uint8Array(size + known.length).fill(1, 0, size);
  return readWordList([...vocab, ...known].join("\n"), valid, (word) => more.includes(word));
}
const fixed = (word: string, words: WordList) => variantFix(word, words)?.replacement;

describe("variantFix, for a word the list doesn't have", () => {
  it("puts back a left-out hamza, also after و, ب and ال, and inside the word", () => {
    const words = at({ وأردت: 9, الأسئلة: 10, بأمان: 11, نائمة: 12, آخرون: 13 });
    expect(variantFix("واردت", words)).toEqual({ replacement: "وأردت", detail: "hamza", score: 16 });
    expect(fixed("بامان", words)).toBe("بأمان");
    expect(fixed("اخرون", words)).toBe("آخرون");
    expect(fixed("الاسيله", words)).toBe("الأسئلة");
    expect(fixed("نايمه", words)).toBe("نائمة");
  });

  it("puts ة for ه after ال, or when the word without it isn't listed or is rarer", () => {
    expect(variantFix("متداخله", at({ متداخلة: 20, متداخل: 80 }))).toEqual({ replacement: "متداخلة", detail: "taa_marbuta", score: 16 });
    expect(fixed("متداخله", at({ متداخلة: 20 }))).toBe("متداخلة");
    expect(fixed("المكسوره", at({ المكسورة: 80, المكسور: 20 }))).toBe("المكسورة");
    // His rapporteur: مقرر is the commoner word.
    expect(fixed("مقرره", at({ مقررة: 80, مقرر: 20 }))).toBeUndefined();
  });

  it("puts ي for ى and ى for ي only for a common word", () => {
    expect(variantFix("ويأتى", at({ ويأتي: MAX_RANK }))).toMatchObject({ replacement: "ويأتي", detail: "alif_maqsura" });
    expect(fixed("الكبري", at({ الكبرى: 9 }))).toBe("الكبرى");
    expect(fixed("تدنى", at({ تدني: MAX_RANK + 1 }))).toBeUndefined();
    expect(fixed("لاننى", at({ لأنني: 9 }))).toBe("لأنني");
  });

  it("needs one variant to be clearly the most frequent", () => {
    expect(fixed("انها", at({ إنها: 10, أنها: 20 }))).toBeUndefined();
    expect(variantFix("انها", at({ إنها: 10, أنها: 80 }))).toMatchObject({ replacement: "إنها", score: 3 });
  });

  it("leaves alone a word of the larger list, a known misspelling, a command to a woman, and short words", () => {
    expect(fixed("واردت", at({ وأردت: 9 }, { more: ["واردت"] }))).toBeUndefined();
    expect(fixed("واردت", at({ وأردت: 9 }, { known: ["واردت"] }))).toBeUndefined();
    expect(fixed("امشي", at({ أمشي: 9, يمشي: 10 }))).toBeUndefined();
    expect(fixed("اب", at({ أب: 9 }))).toBeUndefined();
  });
});

describe("a rare listed word with a much more frequent variant", () => {
  const rare = (ratio: number) => at({ مرة: 4, مره: 4 * ratio });

  it("is changed outright only when hardly anyone means it", () => {
    expect(fixed("مره", rare(CERTAIN_RATIO))).toBe("مرة");
    expect(fixed("مره", rare(CERTAIN_RATIO - 1))).toBeUndefined();
  });

  it("is put to the sentence from a lower ratio", () => {
    expect(variantCandidates("مره", rare(RARE_WORD_RATIO))).toEqual([{ word: "مرة", detail: "taa_marbuta", rank: 4, seen: 0 }]);
    expect(variantCandidates("مره", rare(RARE_WORD_RATIO - 1))).toEqual([]);
  });

  it("asks nothing for an unlisted word, or a command to a woman", () => {
    expect(variantCandidates("متداخله", at({ متداخلة: 9 }))).toEqual([]);
    expect(variantCandidates("صلي", at({ صلى: 1, يصلي: 2, صلي: 100 }))).toEqual([]);
  });
});

describe("الي", () => {
  const words = at({ إلى: 2, إلي: 9, الي: 900 });
  const both = variantCandidates("الي", words);
  const choose = (to: number, toMe: number) => chooseTo(both, { typed: 0, scores: [to, toMe] })?.replacement;

  it("is never changed without the sentence", () => {
    expect(fixed("الي", words)).toBeUndefined();
    expect(both.map((c) => c.word)).toEqual(["إلى", "إلي"]);
    expect(variantCandidates("الي", at({ إلى: 2, الي: 900 }))).toEqual([]);
  });

  it("is إلي when the model finds that likely enough, and otherwise إلى", () => {
    expect(choose(5, 5 - TO_ME_TOLERANCE - 0.1)).toBe("إلى");
    expect(choose(5, 5 - TO_ME_TOLERANCE + 0.1)).toBe("إلي");
    expect(chooseTo(both, { typed: 0, scores: [5, 0] })).toEqual({ replacement: "إلى", detail: "alif_maqsura", margin: 2.5 });
    expect(chooseTo(both, { typed: 0, scores: [90, 0] })?.margin).toBe(16);
  });

  it("leaves the choice between other words to chooseInContext", () => {
    expect(chooseTo(both.slice(0, 1), { typed: 0, scores: [5] })).toBeUndefined();
    expect(chooseTo([both[1]!, both[0]!], { typed: 0, scores: [5, 5] })).toBeUndefined();
  });
});
