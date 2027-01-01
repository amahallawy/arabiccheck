import { describe, expect, it } from "vitest";
import {
  CONTEXT_MARGIN,
  CONTEXT_TYPED_MARGIN,
  PAD,
  TEXT_TYPED_TOLERANCE,
  START,
  UNK,
  chooseInContext,
  contextInputs,
  readKinds,
  readScores,
  readShape,
  tokenId,
  unknownClass,
  type Ask,
  type ModelShape,
} from "../src/context.js";
import { readWordList, type ContextCandidate } from "../src/spell.js";

/** A vocabulary in line order: ids are 0-based lines, as in tinyfix-ar's vocab.txt. */
const vocab = ["<pad>", "<unk>", "<num>", "<s>", "<unk:ال-ة>", "<unk:->", "ذهب", "إلى", "قبل", "قتل", "الحافلة", "،"];
const words = readWordList(vocab.join("\n"), new Uint8Array(vocab.length).fill(1));
const id = (w: string) => vocab.indexOf(w);
const KINDS = { hamza: 1, taa_marbuta: 2, alif_maqsura: 3, alif_fariqa: 4, sound_alike: 6, dots: 8, keyboard: 8 } as const;
/** A small shape so rows are easy to read: 3 words before, 2 after, 3 columns (typed + 2 candidates). */
const SHAPE: ModelShape = { leftWindow: 3, rightWindow: 2, candidates: 3 };
const cand = (word: string, rank: number, detail: ContextCandidate["detail"] = "dots", seen = 0): ContextCandidate => ({
  word,
  detail,
  rank,
  seen,
});

describe("the model's inputs", () => {
  it("reads an Arabic word outside the vocabulary as tinyfix-ar's class, keeping its clitics and ending", () => {
    expect(unknownClass("الخاقلة")).toBe("<unk:ال-ة>");
    expect(unknownClass("قنل")).toBe("<unk:->");
    expect(unknownClass("والمكثبات")).toBe("<unk:وال-ات>");
    expect(unknownClass("لن")).toBe("<unk:->"); // too short for ل to be a clitic
  });

  it("gives a known token its own id, an unknown Arabic word its class, and anything else <unk>", () => {
    expect(tokenId("قبل", words)).toBe(id("قبل"));
    expect(tokenId("الخاقلة", words)).toBe(id("<unk:ال-ة>"));
    expect(tokenId("والمكثبات", words)).toBe(UNK); // its class isn't in this vocabulary
    expect(tokenId("؟", words)).toBe(UNK);
    expect(tokenId("،", words)).toBe(id("،"));
  });

  it("reads the window and column count from manifest.json", () => {
    expect(readShape('{"left_window":16,"right_window":4,"candidates":9,"vocabulary":100000}')).toEqual({
      leftWindow: 16,
      rightWindow: 4,
      candidates: 9,
    });
    expect(() => readShape('{"left_window":16,"right_window":4}')).toThrow(/candidates/);
    expect(() => readShape('{"left_window":0,"right_window":4,"candidates":9}')).toThrow(/left_window/);
  });

  it("maps each class to the model's kind: dots and keyboard slips are its typo", () => {
    const kinds = readKinds('{"typed":0,"hamza":1,"taa_marbuta":2,"alif_maqsura":3,"alif_fariqa":4,"sound_alike":6,"typo":8}');
    expect(kinds).toEqual(KINDS);
    expect(() => readKinds('{"hamza":1}')).toThrow(/taa_marbuta/);
  });

  it("lays out a row as tinyfix-ar's engine does: start and words before, words after nearest last, padded in front", () => {
    const ask: Ask = { tokens: ["ذهب", "قنل", "إلى", "،"], position: 1, candidates: [cand("قبل", 1), cand("قتل", 2)] };
    const inputs = contextInputs([ask], words, KINDS, SHAPE);
    expect(inputs.rows).toBe(1);
    expect([...inputs.left].map(Number)).toEqual([PAD, START, id("ذهب")]);
    expect([...inputs.right].map(Number)).toEqual([id("،"), id("إلى")]);
    expect([...inputs.candidates].map(Number)).toEqual([id("<unk:->"), id("قبل"), id("قتل")]);
    expect([...inputs.kinds].map(Number)).toEqual([0, 8, 8]);
  });

  it("reads only the last words of a long sentence, and gives an ask with more candidates than fit more rows", () => {
    const ask: Ask = {
      tokens: ["ذهب", "إلى", "ذهب", "إلى", "قنل"],
      position: 4,
      candidates: [cand("قبل", 1), cand("قتل", 2), cand("إلى", 3, "hamza")],
    };
    const inputs = contextInputs([ask], words, KINDS, SHAPE);
    expect(inputs.rows).toBe(2);
    expect([...inputs.left].map(Number)).toEqual([id("إلى"), id("ذهب"), id("إلى"), id("إلى"), id("ذهب"), id("إلى")]);
    expect([...inputs.right].map(Number)).toEqual([PAD, PAD, PAD, PAD]);
    expect([...inputs.candidates].map(Number)).toEqual([id("<unk:->"), id("قبل"), id("قتل"), id("<unk:->"), id("إلى"), PAD]);
    expect([...inputs.kinds].map(Number)).toEqual([0, 8, 8, 0, 1, 0]);
  });

  it("splits the scores back by ask, in each ask's candidate order", () => {
    const one: Ask = { tokens: ["قنل"], position: 0, candidates: [cand("قبل", 1), cand("قتل", 2), cand("إلى", 3)] };
    const two: Ask = { tokens: ["الخاقلة"], position: 0, candidates: [cand("الحافلة", 4)] };
    const scores = [0.5, 1, 2, 0.5, 3, -1e4, -2, 7, -1e4];
    expect(readScores([one, two], scores, SHAPE)).toEqual([
      { typed: 0.5, scores: [1, 2, 3] },
      { typed: -2, scores: [7] },
    ]);
    expect(() => readScores([one, two], scores.slice(1), SHAPE)).toThrow(/8 scores for 3 rows of 3/);
  });
});

describe("chooseInContext", () => {
  it("picks the candidate the sentence clearly favours, its lead counting frequency", () => {
    // قبل leads قتل by 1 in score and by log2(16) = 4 in frequency.
    const choice = chooseInContext([cand("قبل", 1), cand("قتل", 16)], { typed: 0, scores: [3, 2] });
    expect(choice).toEqual({ replacement: "قبل", detail: "dots", margin: 5 });
  });

  it("lets frequency overturn a small lead in score, as for وبدأ over the rare وبذا", () => {
    const choice = chooseInContext([cand("وبذا", 49_967, "hamza"), cand("وبدأ", 629)], { typed: 0, scores: [5, 3] });
    expect(choice?.replacement).toBe("وبدأ");
  });

  it("stays silent when the lead is under CONTEXT_MARGIN", () => {
    expect(chooseInContext([cand("أكثر", 1), cand("أكبر", 1)], { typed: 0, scores: [3.5, 3.5 - CONTEXT_MARGIN + 0.1] })).toBeUndefined();
    expect(chooseInContext([cand("أكثر", 1), cand("أكبر", 1)], { typed: 0, scores: [3.5, 3.5 - CONTEXT_MARGIN] })).toBeDefined();
  });

  it("stays silent when the pick barely beats the typed word's own class", () => {
    const pick = [cand("الحافلة", 9669)];
    expect(chooseInContext(pick, { typed: 2, scores: [2 + CONTEXT_TYPED_MARGIN - 0.1] })).toBeUndefined();
    expect(chooseInContext(pick, { typed: 2, scores: [2 + CONTEXT_TYPED_MARGIN] })).toEqual({
      replacement: "الحافلة",
      detail: "dots",
      margin: CONTEXT_TYPED_MARGIN,
    });
    expect(chooseInContext([cand("قبل", 1), cand("قتل", 1024)], { typed: 3, scores: [3.5, -5] })).toBeUndefined();
  });

  it("chooses nothing from no candidates", () => {
    expect(chooseInContext([], { typed: 0, scores: [] })).toBeUndefined();
  });
});

describe("chooseInContext with the text's own words (#28)", () => {
  it("prefers the name the text uses when the sentence agrees, though the model scores it under the typed word", () => {
    // سامي leads شامي by 0.7 - log2(6601) - (0.8 - log2(52335)) ≈ 2.9, but its score is 2.3 under the typed word's.
    const choice = chooseInContext([cand("شامي", 52_335), cand("سامي", 6_601, "dots", 3)], { typed: 3, scores: [0.8, 0.7] });
    expect(choice?.replacement).toBe("سامي");
    expect(choice?.margin).toBeCloseTo(0.7 - Math.log2(6_601) - (0.8 - Math.log2(52_335)));
  });

  it("falls back to the sentence's own pick when the model ranks another candidate above the text's word", () => {
    // The text uses يحمل, but the sentence wants تحمل.
    const choice = chooseInContext([cand("تحمل", 3_000), cand("يحمل", 3_000, "dots", 1)], { typed: 0, scores: [5, 2] });
    expect(choice?.replacement).toBe("تحمل");
    expect(chooseInContext([cand("تحمل", 3_000), cand("يحمل", 3_000, "dots", 1)], { typed: 0, scores: [3, 2] })).toBeUndefined();
  });

  it("prefers the word the text uses most often, and settles a tie by frequency", () => {
    const often = chooseInContext([cand("سامي", 6_601, "dots", 1), cand("سالم", 9_000, "dots", 4)], { typed: 3, scores: [1, 1] });
    expect(often).toBeUndefined(); // سالم is used more, but the model ranks سامي (more frequent) above it
    const tie = [cand("سامي", 6_601, "dots", 2), cand("شامي", 52_335, "dots", 2)];
    expect(chooseInContext(tie, { typed: 3, scores: [1, 1] })?.replacement).toBe("سامي"); // 7.9× more frequent
    const close = [cand("سامي", 6_601, "dots", 2), cand("سالم", 9_000, "dots", 2)];
    expect(chooseInContext(close, { typed: 3, scores: [1, 1] })).toBeUndefined(); // under 4×, and no clear margin
  });

  it("takes the text's word when it is the only candidate, but never scores it as a sure fix", () => {
    expect(chooseInContext([cand("سامي", 80_000, "dots", 2)], { typed: 1, scores: [-3] })).toEqual({
      replacement: "سامي",
      detail: "dots",
      margin: 0,
    });
  });

  it("leaves a word alone when the model clearly rejects the text's word in the sentence", () => {
    // A correct name the list lacks (سامر), one dot from a word the text uses, which the sentence doesn't want.
    const near = [cand("سامي", 6_601, "dots", 3)];
    expect(chooseInContext(near, { typed: 9, scores: [9 - TEXT_TYPED_TOLERANCE - 0.1] })).toBeUndefined();
    expect(chooseInContext(near, { typed: 9, scores: [9 - TEXT_TYPED_TOLERANCE] })?.replacement).toBe("سامي");
    expect(TEXT_TYPED_TOLERANCE).toBe(6);
  });

  it("refuses rather than passes when a score is not a number", () => {
    expect(chooseInContext([cand("سامي", 6_601, "dots", 3)], { typed: 0, scores: [Number.NaN] })).toBeUndefined();
    expect(chooseInContext([cand("سامي", 6_601, "dots", 3), cand("شامي", 52_335)], { typed: 0, scores: [1, Number.NaN] })).toBeUndefined();
  });
});
