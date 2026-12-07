import type { WordJudgement } from "tinyfix-ar";
import { describe, expect, it } from "vitest";
import {
  deepRows,
  deepSuggestion,
  deepWords,
  dotChange,
  DOTS_MAX_LENGTH,
  dotVariants,
  KNOWN_LM_WEIGHT,
  leftAlone,
  LEFT_PIECES,
  onKnownList,
  prefixSwap,
  propose,
  pseudoLogLikelihoods,
  RIGHT_PIECES,
  unknownCandidates,
  type DeepWord,
} from "../src/deep.js";
import { readWordList, type WordList } from "../src/spell.js";
import { readWordPiece } from "../src/wordpiece.js";

/** An empty known-words list. */
const none = (): boolean => false;
const list = (...words: string[]): WordList => readWordList(words.join("\n"), new Uint8Array(words.length).fill(1));

const judgement = (text: string, typed: string, best: string, margin: number, extra: Partial<WordJudgement> = {}): WordJudgement => {
  const start = text.indexOf(typed);
  return { start, end: start + typed.length, typed, best, margin, kind: "typo", misspelled: false, changes: false, ...extra };
};

describe("dotVariants", () => {
  const known = (w: string): boolean => ["النهار", "التهار", "النهاز", "البهار", "النهاب"].includes(w);

  it("finds vocabulary words one dot change away, and two, each sorted", () => {
    // ت→ن is one change; ت→ب is one; ت→ن plus ر→ز is two.
    expect(dotVariants("التهار", known)).toEqual({ one: ["البهار", "النهار"], two: ["النهاز"] });
  });

  it("never returns the word itself", () => {
    expect(dotVariants("النهار", known).one).not.toContain("النهار");
    expect(dotVariants("النهار", known).two).not.toContain("النهار");
  });

  it("finds nothing for letters without dot partners", () => {
    expect(dotVariants("كلام", () => true)).toEqual({ one: [], two: [] });
  });
});

describe("dotChange", () => {
  it("is true when only dots differ", () => {
    expect(dotChange("غلى", "على")).toBe(true);
    expect(dotChange("التسعنيات", "التسعينات")).toBe(true);
  });

  it("is false for the same word, other letters, or another length", () => {
    expect(dotChange("على", "على")).toBe(false);
    expect(dotChange("الماس", "الناس")).toBe(false);
    expect(dotChange("للإمبراطور", "الإمبراطور")).toBe(false);
    expect(dotChange("بكلفة", "بتكلفة")).toBe(false);
  });
});

describe("prefixSwap", () => {
  it("is true for a change between ي ت ن أ at the start or after a clitic", () => {
    expect(prefixSwap("سنلتقي", "سيلتقي")).toBe(true);
    expect(prefixSwap("ننساه", "ينساه")).toBe(true);
    expect(prefixSwap("وتكتب", "ونكتب")).toBe(true);
    // ب counts as a clitic too, so بيت → بنت is never proposed: the rule #29 measured.
    expect(prefixSwap("بيت", "بنت")).toBe(true);
  });

  it("is false inside the word, or for other letters", () => {
    expect(prefixSwap("التهار", "النهار")).toBe(false);
    expect(prefixSwap("حيث", "حنث")).toBe(false);
    expect(prefixSwap("يكتب", "يكتبون")).toBe(false);
  });
});

describe("onKnownList", () => {
  const has = (w: string): boolean => ["إيثرنت", "النيص", "ولد"].includes(w);

  it("is true for a listed word, and for one whose rest is listed after a leading و or ف", () => {
    expect(onKnownList("النيص", has)).toBe(true);
    expect(onKnownList("وإيثرنت", has)).toBe(true);
    expect(onKnownList("فإيثرنت", has)).toBe(true);
  });

  it("is false for other words, other prefixes, and words of 3 letters or fewer", () => {
    expect(onKnownList("المثساقظة", has)).toBe(false);
    expect(onKnownList("بإيثرنت", has)).toBe(false);
    // A word of 4 letters has its rest checked; one of 3 doesn't (و + لد).
    expect(onKnownList("وولد", has)).toBe(true);
    expect(onKnownList("ولد", (w) => w === "لد")).toBe(false);
  });
});

describe("unknownCandidates", () => {
  const known = (w: string): boolean => ["النهار", "البهار", "سيلتقب"].includes(w);

  it("lists the dot variants in the vocabulary, one change before two", () => {
    expect(unknownCandidates("التهار", known)).toEqual(["البهار", "النهار"]);
  });

  it("is empty for prefix swaps only, non-Arabic or long words", () => {
    expect(unknownCandidates("سنلتقب", known)).toEqual([]);
    expect(unknownCandidates("text", known)).toEqual([]);
    expect(unknownCandidates("ت".repeat(DOTS_MAX_LENGTH + 1), () => true)).toEqual([]);
  });
});

describe("deepWords", () => {
  const words = list("النهار", "ذهب", "الولد", "في", "البهار", "سنلتقي", "سيلتقي", "غلى", "على", "بالبهار");

  it("asks a known word with tinyfix-ar's best word, when it is a dot change away and the margin is at least -2", () => {
    const text = "ذهب غلى النهار";
    const asked = deepWords(text, words, [judgement(text, "غلى", "على", -1.5)], []);
    expect(asked).toEqual([
      { start: 4, end: 7, typed: "غلى", rule: "known", candidates: ["غلى", "على"], judgement: judgement(text, "غلى", "على", -1.5) },
    ]);
  });

  it("skips a known word tinyfix-ar changes, judges below -2, doesn't judge, or would change more than dots", () => {
    const text = "ذهب غلى النهار";
    expect(deepWords(text, words, [judgement(text, "غلى", "على", 5, { changes: true })], [])).toEqual([]);
    expect(deepWords(text, words, [judgement(text, "غلى", "على", -2.5)], [])).toEqual([]);
    expect(deepWords(text, words, [judgement(text, "غلى", "على", Number.NaN)], [])).toEqual([]);
    expect(deepWords(text, words, [], [])).toEqual([]);
    const other = "ذهب الولد";
    expect(deepWords(other, words, [judgement(other, "الولد", "البهار", 5)], [])).toEqual([]);
  });

  it("holds an unknown word that reads as a known word with clitics to the clitic rule", () => {
    // بالنهار isn't listed but reads as ب + النهار; بالبهار is a dot change away.
    expect(deepWords("بالنهار", words, [], [])).toEqual([
      { start: 0, end: 7, typed: "بالنهار", rule: "clitic", candidates: ["بالنهار", "بالبهار"] },
    ]);
  });

  it("asks an unknown Arabic word with its dot variants", () => {
    const text = "في التهار";
    expect(deepWords(text, words, [], [])).toEqual([
      { start: 3, end: 9, typed: "التهار", rule: "dots", candidates: ["التهار", "البهار", "النهار"] },
    ]);
  });

  it("drops candidates that only swap a verb's person prefix", () => {
    // سنلتقب is unknown; its only dot variant in the list is a prefix swap.
    expect(deepWords("سنلتقب", list("سيلتقب"), [], [])).toEqual([]);
  });

  it("skips unknown words longer than DOTS_MAX_LENGTH letters", () => {
    const long = `${"ت".repeat(DOTS_MAX_LENGTH)}ر`;
    expect(deepWords(long, list(`${"ن".repeat(DOTS_MAX_LENGTH)}ر`), [], [])).toEqual([]);
    const fits = "ت".repeat(DOTS_MAX_LENGTH);
    expect(deepWords(fits, list(`${"ت".repeat(DOTS_MAX_LENGTH - 1)}ن`), [], [])).toHaveLength(1);
  });

  it("skips words the fast check took, words with diacritics, and non-Arabic words", () => {
    expect(deepWords("في التهار", words, [], [{ start: 3, end: 9 }])).toEqual([]);
    expect(deepWords("في التَّهار", words, [], [])).toEqual([]);
    expect(deepWords("in text", words, [], [])).toEqual([]);
  });
});

describe("leftAlone", () => {
  const words = list("النهار", "البهار", "والنهار", "غلى", "على");
  const listed = (w: string): boolean => w === "التهار" || w === "غلى";

  it("leaves alone dots and clitic words on the known-words list, with or without a leading و (AgDR-0017)", () => {
    const [plain] = deepWords("في التهار", words, [], []);
    const [withAnd] = deepWords("والتهار", words, [], []);
    expect(leftAlone(plain!, listed)).toBe(true);
    expect(leftAlone(withAnd!, listed)).toBe(true);
    expect(leftAlone(plain!, none)).toBe(false);
  });

  it("never leaves alone a known word: tinyfix-ar's pick still goes to the known rule", () => {
    const text = "ذهب غلى النهار";
    const [known] = deepWords(text, words, [judgement(text, "غلى", "على", -1.5)], []);
    expect(known?.rule).toBe("known");
    expect(leftAlone(known!, listed)).toBe(false);
  });
});

describe("deepRows and pseudoLogLikelihoods", () => {
  const wp = readWordPiece(["[PAD]", "[UNK]", "[CLS]", "[SEP]", "[MASK]", "في", "ال", "##نهار", "##تهار", "##بهار", "غدا"].join("\n"));
  const word: DeepWord = { start: 3, end: 9, typed: "التهار", rule: "dots", candidates: ["التهار", "النهار"] };

  it("masks each piece of each candidate in turn, in the sentence as typed", () => {
    const rows = deepRows("في التهار غدا", [word], wp);
    expect(rows).toEqual([
      { ids: [2, 5, 4, 8, 10, 3], at: 2, target: 6, word: 0, candidate: 0 },
      { ids: [2, 5, 6, 4, 10, 3], at: 3, target: 8, word: 0, candidate: 0 },
      { ids: [2, 5, 4, 7, 10, 3], at: 2, target: 6, word: 0, candidate: 1 },
      { ids: [2, 5, 6, 4, 10, 3], at: 3, target: 7, word: 0, candidate: 1 },
    ]);
    expect(pseudoLogLikelihoods([word], rows, [-1, -2, -0.5, -0.25])).toEqual([[-3, -0.75]]);
  });

  it("keeps at most LEFT_PIECES before the word and RIGHT_PIECES after it", () => {
    const text = `${"في ".repeat(70)}التهار${" غدا".repeat(40)}`;
    const at = { ...word, start: 3 * 70, end: 3 * 70 + 6, candidates: ["التهار"] };
    const [row] = deepRows(text, [at], wp);
    expect(row!.ids.length).toBe(1 + LEFT_PIECES + 2 + RIGHT_PIECES + 1);
    expect(row!.at).toBe(1 + LEFT_PIECES);
  });

  it("refuses a vocabulary without the special pieces", () => {
    expect(() => deepRows("في", [word], readWordPiece("[UNK]\nفي"))).toThrow("[MASK]");
  });
});

describe("propose", () => {
  const dots: DeepWord = { start: 0, end: 6, typed: "التهار", rule: "dots", candidates: ["التهار", "البهار", "النهار"] };
  const text = "ذهب الولد";
  const known: DeepWord = {
    start: 4, end: 9, typed: "الولد", rule: "known", candidates: ["الولد", "البهار"], judgement: judgement(text, "الولد", "البهار", 3),
  };

  it("for dots, picks the candidate the model likes best and scores its lead over the typed word", () => {
    expect(propose(dots, [-20, -9, -5])).toEqual({ replacement: "النهار", score: 15 });
    expect(propose(dots, [-20, -5, -5])).toEqual({ replacement: "البهار", score: 15 }); // the first, on a tie
  });

  it("for known words, adds half the model's lead to tinyfix-ar's margin", () => {
    expect(propose(known, [-10, -4])).toEqual({ replacement: "البهار", score: 3 + KNOWN_LM_WEIGHT * 6 });
  });

  it("gives no proposal for NaN scores", () => {
    expect(propose(dots, [Number.NaN, -1, -2])).toBeUndefined();
    expect(propose(known, [-10, Number.NaN])).toBeUndefined();
  });
});

describe("deepSuggestion", () => {
  it("labels a dots fix as a spelling typo, and a known word with tinyfix-ar's kind", () => {
    const dots: DeepWord = { start: 3, end: 9, typed: "التهار", rule: "dots", candidates: ["التهار", "النهار"] };
    expect(deepSuggestion(dots, { replacement: "النهار", score: 15 }, "deep")).toEqual({
      start: 3, end: 9, typed: "التهار", replacement: "النهار", lang: "ar", kind: "spelling", detail: "typo", score: 15, scoreKind: "margin", checker: "deep",
    });
    const text = "ذهب غلى";
    const known: DeepWord = {
      start: 4, end: 7, typed: "غلى", rule: "known", candidates: ["غلى", "على"], judgement: judgement(text, "غلى", "على", 5, { kind: "typo" }),
    };
    expect(deepSuggestion(known, { replacement: "على", score: 10 }, "deep")).toMatchObject({ kind: "real-word", detail: "typo" });
    const misspelled = { ...known, judgement: { ...known.judgement!, misspelled: true, kind: "hamza" } };
    expect(deepSuggestion(misspelled, { replacement: "على", score: 10 }, "deep")).toMatchObject({ kind: "spelling", detail: "hamza" });
  });
});
