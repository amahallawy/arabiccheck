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

  it("a hamza after a prefix, a missing hamza inside a word, and a final hamza", () => {
    expect(isRelaxed("والى", "وإلى")).toBe(false);
    expect(isRelaxed("الاسلام", "الإسلام")).toBe(false);
    expect(isRelaxed("مسول", "مسؤول")).toBe(false);
    expect(isRelaxed("شئ", "شيء")).toBe(false);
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

  it("a different length is never relaxed", () => {
    expect(isRelaxed("مسول", "مسؤول")).toBe(false);
    expect(isRelaxed("على", "علىى")).toBe(false);
  });
});
