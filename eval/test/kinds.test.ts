import { describe, expect, it } from "vitest";
import { bareWord, errorKind, isErrorKind } from "../src/kinds.ts";

describe("errorKind", () => {
  it.each<[string, string, string]>([
    // hamza: the letters that differ are hamza forms or their seats
    ["الى", "إلى", "hamza"],
    ["انا", "أنا", "hamza"],
    ["مسئول", "مسؤول", "hamza"],
    ["رئيت", "رأيت", "hamza"],
    // taa marbuta and alef maqsura
    ["الحديقه", "الحديقة", "taa-marbuta"],
    ["مستشفي", "مستشفى", "alef-maqsura"],
    ["علي", "على", "alef-maqsura"],
    // letters that sound alike
    ["سحيح", "صحيح", "sound-alike"],
    ["زكي", "ذكي", "sound-alike"],
    ["تاولة", "طاولة", "sound-alike"],
    // letters that share a shape and differ only in dots
    ["شهران", "سهران", "dots"],
    ["مب", "من", "dots"],
    ["الفريبة", "القريبة", "dots"],
    ["خزجت", "خرجت", "dots"],
    ["المطز", "المطر", "dots"],
    ["جدثدا", "جديدا", "dots"],
    ["مشرف", "مشرق", "dots"],
    ["عرفة", "غرفة", "dots"],
    ["كتاي", "كتاب", "dots"],
    // two dot mistakes in one word are still dots
    ["كيابا", "كتابا", "dots"],
    ["بتتها", "بيتها", "dots"],
    // neighbouring keys on the Arabic keyboard
    ["تشفيل", "تشغيل", "keyboard"],
    // neighbouring keys that also share a shape count as dots (dots comes first)
    ["تشعيل", "تشغيل", "dots"],
    ["قلم", "ثلم", "keyboard"],
    ["سلم", "يلم", "keyboard"],
    // English keyboard neighbours, any case
    ["tge", "the", "keyboard"],
    ["Tge", "The", "keyboard"],
    ["cat", "cot", "letter"],
    // swaps, extra and missing letters
    ["form", "from", "swap"],
    ["recieve", "receive", "swap"],
    ["مدرسس", "مدرسة", "letter"],
    ["المدرسسة", "المدرسة", "extra-letter"],
    ["مسؤل", "مسؤول", "missing-letter"],
    ["acommodate", "accommodate", "missing-letter"],
    // letters of different kinds in one word
    ["ساره", "سارة", "taa-marbuta"],
    ["سازه", "سارة", "mixed"],
    ["abc", "xyzw", "other"],
    ["ab", "abcd", "other"],
  ])("%s → %s is %s", (typed, expected, kind) => {
    expect(errorKind(typed, expected)).toBe(kind);
  });

  it("ignores punctuation that is the same on both sides", () => {
    expect(errorKind("المطز.", "المطر.")).toBe("dots");
    expect(errorKind("«الى»", "«إلى»")).toBe("hamza");
  });

  it("refuses two equal words: they are not a mistake", () => {
    expect(() => errorKind("كتاب", "كتاب")).toThrow(/not a mistake/);
  });
});

describe("isErrorKind", () => {
  it("knows the kinds, including the declared-only written-form", () => {
    expect(isErrorKind("dots")).toBe(true);
    expect(isErrorKind("written-form")).toBe(true);
    expect(isErrorKind("unknown-word")).toBe(false);
    expect(isErrorKind(3)).toBe(false);
  });
});

describe("bareWord", () => {
  it("drops punctuation around the word, diacritics and tatweel", () => {
    expect(bareWord("«الكِتَابُ»،")).toBe("الكتاب");
    expect(bareWord("جمـــيل.")).toBe("جميل");
    expect(bareWord("(word)")).toBe("word");
    expect(bareWord("...")).toBe("");
  });
});
