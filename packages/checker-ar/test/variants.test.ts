import { describe, expect, it } from "vitest";
import { MAX_RANK, readWordList, type WordList } from "../src/spell.js";
import { chooseVariant, isVariantAsk, RARE_WORD_LEAD, RARE_WORD_RATIO, TO_ME_TOLERANCE, variantCandidates, variantFix } from "../src/variants.js";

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

  it("leaves a command alone, which is right without a hamza", () => {
    const words = at({ يكتب: 1, أكتب: 2, أكتبها: 3, وأكتب: 4, أكتبوا: 5, يربط: 6, أربطة: 7, يلهم: 8, الهمة: 9, يقضي: 10, أقض: 11 });
    for (const word of ["اكتب", "اكتبها", "واكتب", "اكتبوا", "اربطه", "الهمه", "اقض"]) expect(fixed(word, words), word).toBeUndefined();
    // No command has ا before its last letter, though يضاف is a verb.
    expect(fixed("اضافه", at({ إضافة: 9, يضاف: 10 }))).toBe("إضافة");
    // وأردت isn't a command: there is no يردت.
    expect(fixed("واردت", at({ وأردت: 9, يرد: 10 }))).toBe("وأردت");
  });

  it("leaves alone a verb in ى with its object, and سنري (we will show)", () => {
    expect(fixed("زكاه", at({ زكاة: 9 }))).toBeUndefined();
    expect(fixed("القضاه", at({ القضاة: 9 }))).toBe("القضاة");
    // استباحه is a verb (violated him); only a noun as common as استراحة is taken for one.
    expect(fixed("استباحه", at({ استباحة: MAX_RANK + 1 }))).toBeUndefined();
    expect(fixed("استراحه", at({ استراحة: MAX_RANK }))).toBe("استراحة");
    expect(fixed("سنري", at({ سنرى: 9 }))).toBeUndefined();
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
  const rare = (ratio: number) => at({ جامعة: 4, جامعه: 4 * ratio });

  it("is changed outright only when hardly anyone means it, however rare it is", () => {
    const words = at({ مرة: 4, مره: 400, واحدة: 5, واحده: 500, يحدو: 6 });
    expect(fixed("مره", words)).toBe("مرة");
    expect(variantCandidates("مره", words)).toEqual([]);
    expect(fixed("واحده", words)).toBe("واحدة");
    expect(fixed("جامعه", rare(900))).toBeUndefined();
  });

  it("is otherwise put to the sentence, when it is rare enough", () => {
    expect(variantCandidates("جامعه", rare(RARE_WORD_RATIO))).toEqual([{ word: "جامعة", detail: "taa_marbuta", rank: 4, seen: 0 }]);
    expect(variantCandidates("جامعه", rare(RARE_WORD_RATIO - 1))).toEqual([]);
    expect(isVariantAsk("جامعه", rare(50))).toBe(true);
    expect(isVariantAsk("جامغه", rare(50))).toBe(false);
  });

  it("is changed only when the model clearly prefers the variant", () => {
    const asked = variantCandidates("جامعه", rare(RARE_WORD_RATIO));
    const lead = (by: number) => chooseVariant(asked, { typed: 1, scores: [1 + by] });
    expect(lead(RARE_WORD_LEAD)).toEqual({ replacement: "جامعة", detail: "taa_marbuta", margin: RARE_WORD_LEAD });
    expect(lead(RARE_WORD_LEAD - 0.1)).toBeUndefined();
    expect(lead(NaN)).toBeUndefined();
  });

  it("asks nothing for an unlisted word, or a command to a woman", () => {
    expect(variantCandidates("متداخله", at({ متداخلة: 9 }))).toEqual([]);
    expect(variantCandidates("صلي", at({ صلى: 1, يصلي: 2, صلي: 100 }))).toEqual([]);
  });
});

describe("الي", () => {
  const words = at({ إلى: 2, إلي: 9, الي: 900 });
  const both = variantCandidates("الي", words);
  const choose = (to: number, toMe: number) => chooseVariant(both, { typed: 0, scores: [to, toMe] })?.replacement;

  it("is never changed without the sentence", () => {
    expect(fixed("الي", words)).toBeUndefined();
    expect(both.map((c) => c.word)).toEqual(["إلى", "إلي"]);
    expect(variantCandidates("الي", at({ إلى: 2, الي: 900 }))).toEqual([]);
  });

  it("is إلي when the model finds that likely enough, and otherwise إلى", () => {
    expect(choose(5, 5 - TO_ME_TOLERANCE - 0.1)).toBe("إلى");
    expect(choose(5, 5 - TO_ME_TOLERANCE + 0.1)).toBe("إلي");
    expect(chooseVariant(both, { typed: 0, scores: [5, 0] })).toEqual({ replacement: "إلى", detail: "alif_maqsura", margin: 2.5 });
    expect(chooseVariant(both, { typed: 0, scores: [90, 0] })?.margin).toBe(16);
  });
});
