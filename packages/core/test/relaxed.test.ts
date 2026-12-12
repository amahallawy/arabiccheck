// The relaxed list (docs/relaxed-list.md, AgDR-0028): each listed form is relaxed, what isn't listed isn't.
import { describe, expect, it } from "vitest";
import { isRelaxed } from "../src/index.js";

describe("isRelaxed: the listed forms", () => {
  it("final ي / ى, either way", () => {
    expect(isRelaxed("علي", "على")).toBe(true);
    expect(isRelaxed("فى", "في")).toBe(true);
    expect(isRelaxed("مستشفي", "مستشفى")).toBe(true);
  });

  it("a bare alef for a hamza at the start of a word", () => {
    expect(isRelaxed("الى", "إلى")).toBe(true); // and its final ى
    expect(isRelaxed("انا", "أنا")).toBe(true);
    expect(isRelaxed("اخي", "أخي")).toBe(true);
    expect(isRelaxed("اخر", "آخر")).toBe(true);
  });

  it("another hamza seat inside a word", () => {
    expect(isRelaxed("مسئول", "مسؤول")).toBe(true);
    expect(isRelaxed("شئون", "شؤون")).toBe(true);
    expect(isRelaxed("يقرءون", "يقرؤون")).toBe(true);
  });

  it("final ه for ة", () => {
    expect(isRelaxed("المدرسه", "المدرسة")).toBe(true);
    expect(isRelaxed("جميله", "جميلة")).toBe(true);
  });

  it("several listed differences in one suggestion, and with diacritics or tatweel", () => {
    expect(isRelaxed("الى المدرسه", "إلى المدرسة")).toBe(true);
    expect(isRelaxed("الَى", "إلَى")).toBe(true);
    expect(isRelaxed("المدرســه", "المدرسة")).toBe(true);
  });

  it("a word ending before punctuation still has an end", () => {
    expect(isRelaxed("المدرسه.", "المدرسة.")).toBe(true);
    expect(isRelaxed("(علي)", "(على)")).toBe(true);
  });
});

describe("isRelaxed: what isn't listed", () => {
  it("a listed difference with another mistake", () => {
    expect(isRelaxed("المدرصه", "المدرسة")).toBe(false);
    expect(isRelaxed("الرياظ", "الرياض")).toBe(false);
  });

  it("a missing hamza inside or at the end of a word, and a bare alef for a hamza after letters that aren't a prefix", () => {
    expect(isRelaxed("مسول", "مسؤول")).toBe(false);
    expect(isRelaxed("يقرا", "يقرأ")).toBe(false);
    expect(isRelaxed("شي", "شيء")).toBe(false);
    expect(isRelaxed("مسالة", "مسألة")).toBe(false);
  });

  it("ي / ى and ة anywhere but the end of a word", () => {
    expect(isRelaxed("مدرةسه", "مدرهسه")).toBe(false);
    expect(isRelaxed("يىكتب", "ييكتب")).toBe(false);
  });

  it("English", () => {
    expect(isRelaxed("recieve", "receive")).toBe(false);
    expect(isRelaxed("form", "from")).toBe(false);
  });

  it("no change at all, or a change of diacritics only", () => {
    expect(isRelaxed("على", "على")).toBe(false);
    expect(isRelaxed("عَلى", "على")).toBe(false);
  });
});

describe("isRelaxed: added by the owner on 2026-12-13 (AgDR-0028)", () => {
  it("a bare alef for a hamza at the start of a stem, after a prefix", () => {
    expect(isRelaxed("والى", "وإلى")).toBe(true);
    expect(isRelaxed("الاسلام", "الإسلام")).toBe(true);
    expect(isRelaxed("بالامس", "بالأمس")).toBe(true);
    expect(isRelaxed("للاسلام", "للإسلام")).toBe(true);
    expect(isRelaxed("فالانسان", "فالإنسان")).toBe(true);
    expect(isRelaxed("ساكتب", "سأكتب")).toBe(true);
    expect(isRelaxed("والإسلام", "والاسلام")).toBe(false); // the other way
    expect(isRelaxed("وأذا", "وإذا")).toBe(false); // one hamza form for another
  });

  it("a final hamza in another form, seated or on the line", () => {
    expect(isRelaxed("شئ", "شيء")).toBe(true);
    expect(isRelaxed("بطئ", "بطء")).toBe(true);
    expect(isRelaxed("شيئ", "شيء")).toBe(true);
    expect(isRelaxed("هدوؤ", "هدوء")).toBe(true);
    expect(isRelaxed("الشئ.", "الشيء.")).toBe(true);
  });

  it("a seated final hamza lines up only with that same letter typed", () => {
    expect(isRelaxed("شء", "شيء")).toBe(false); // the ي is missing
    expect(isRelaxed("شأ", "شيء")).toBe(false);
    expect(isRelaxed("سأ", "سوء")).toBe(false);
    expect(isRelaxed("سؤ", "سوء")).toBe(true);
  });

  it("a prefix is matched by its letters alone, so a stem starting with one reads as prefix and stem", () => {
    expect(isRelaxed("كاس", "كأس")).toBe(true);
    expect(isRelaxed("سال", "سأل")).toBe(true);
  });
});

describe("isRelaxed: each form in its own direction (AgDR-0028)", () => {
  it("never one initial hamza form for another", () => {
    expect(isRelaxed("أذا", "إذا")).toBe(false);
    expect(isRelaxed("إن", "أن")).toBe(false);
    expect(isRelaxed("أخر", "آخر")).toBe(false);
    expect(isRelaxed("اذا", "إذا")).toBe(true);
  });

  it("never a hamza typed where a bare alef is suggested", () => {
    expect(isRelaxed("إلي", "الي")).toBe(false);
  });

  it("final ه for ة, not ة for ه", () => {
    expect(isRelaxed("المدرسه", "المدرسة")).toBe(true);
    expect(isRelaxed("كتابة", "كتابه")).toBe(false);
  });

  it("a one-letter word: a bare alef for its hamza only", () => {
    expect(isRelaxed("ا", "أ")).toBe(true);
    expect(isRelaxed("أ", "ا")).toBe(false);
  });

  it("seat pairs that are different words are silenced too, as the list says", () => {
    expect(isRelaxed("سئل", "سأل")).toBe(true);
  });

  it("a different length is never relaxed, but for a final seated hamza", () => {
    expect(isRelaxed("مسول", "مسؤول")).toBe(false);
    expect(isRelaxed("على", "علىى")).toBe(false);
    expect(isRelaxed("شيءء", "شيء")).toBe(false);
  });
});
