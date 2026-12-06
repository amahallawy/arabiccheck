import { describe, expect, it } from "vitest";
import { normalize, readWordPiece, words } from "../src/wordpiece.js";

const VOCAB = ["[PAD]", "[UNK]", "[CLS]", "[SEP]", "[MASK]", "ذهب", "الولد", "الى", "المدرسة", "مدرس", "##ة", "ال", "##مدرس", ".", "،", "a", "##b"].join("\n");

describe("normalize", () => {
  it("strips diacritics and the hamza of أ إ آ ؤ ئ, as BERT's uncased normalizer does", () => {
    expect(normalize("ذَهَبَ إلى أمّه")).toBe("ذهب الى امه");
    expect(normalize("سؤال قائم آخر")).toBe("سوال قايم اخر");
  });

  it("lowercases, drops control characters and turns whitespace into spaces", () => {
    expect(normalize("AB\u0000c\td​")).toBe("abc d");
  });
});

describe("words", () => {
  it("splits on whitespace and puts each punctuation mark on its own", () => {
    expect(words("ذهب، الولد.")).toEqual(["ذهب", "،", "الولد", "."]);
  });
});

describe("readWordPiece", () => {
  const wp = readWordPiece(VOCAB);

  it("gives each entry its line number as id", () => {
    expect(wp.id("[MASK]")).toBe(4);
    expect(wp.id("ذهب")).toBe(5);
    expect(wp.size).toBe(17);
  });

  it("splits words into the longest pieces, later ones prefixed ##", () => {
    expect(wp.pieces("ذهب الولد إلى المدرسة.")).toEqual([5, 6, 7, 8, 13]);
    expect(wp.pieces("مدرسة")).toEqual([9, 10]);
    expect(wp.pieces("المدرس")).toEqual([11, 12]);
    expect(wp.pieces("AB")).toEqual([15, 16]);
  });

  it("makes a word it can't split, or one over 100 characters, one [UNK]", () => {
    expect(wp.pieces("كتاب")).toEqual([1]);
    expect(wp.pieces("a".repeat(101))).toEqual([1]);
  });

  it("refuses a vocabulary without [UNK]", () => {
    expect(() => readWordPiece("[PAD]\nذهب")).toThrow("[UNK]");
  });
});
