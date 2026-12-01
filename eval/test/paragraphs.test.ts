import type { Suggestion } from "@arabiccheck/core";
import { describe, expect, it } from "vitest";
import { paragraphs, perCase } from "../src/paragraphs.ts";
import type { TestCase } from "../src/sets.ts";

const testCase = (id: string, text: string): TestCase => ({ id, lang: "ar", text, expected: text, source: "test" });
const suggestion = (start: number, end: number, typed: string): Suggestion => ({
  start,
  end,
  typed,
  replacement: "x",
  lang: "ar",
  kind: "spelling",
  score: 1,
  scoreKind: "margin",
  checker: "test",
});

const cases = [testCase("a", "واحد اثنان"), testCase("b", "ثلاثة"), testCase("c", "أربعة خمسة ستة"), testCase("d", "سبعة")];

describe("paragraphs", () => {
  it("joins consecutive cases with a space until a paragraph has enough words", () => {
    const out = paragraphs(cases, 3);
    expect(out.map((p) => p.text)).toEqual(["واحد اثنان ثلاثة", "أربعة خمسة ستة", "سبعة"]);
    expect(out.map((p) => p.parts.map((part) => [part.testCase.id, part.start]))).toEqual([
      [
        ["a", 0],
        ["b", 11],
      ],
      [["c", 0]],
      [["d", 0]],
    ]);
  });

  it("gives each case its own paragraph when asked for 0 words, as a check of one case at a time", () => {
    expect(paragraphs(cases, 0).map((p) => p.text)).toEqual(cases.map((c) => c.text));
  });

  it("makes paragraphs of about 100 words by default", () => {
    const many = Array.from({ length: 30 }, (_, i) => testCase(String(i), "كلمة كلمة كلمة كلمة كلمة"));
    expect(paragraphs(many).map((p) => p.parts.length)).toEqual([20, 10]);
    expect(paragraphs([])).toEqual([]);
  });
});

describe("perCase", () => {
  it("hands each case the suggestions inside it, in its own offsets", () => {
    const [paragraph] = paragraphs(cases, 3);
    const out = perCase(paragraph!, [suggestion(5, 10, "اثنان"), suggestion(11, 16, "ثلاثة")]);
    expect(out.map((c) => [c.testCase.id, c.suggestions.map((s) => [s.start, s.end, s.typed])])).toEqual([
      ["a", [[5, 10, "اثنان"]]],
      ["b", [[0, 5, "ثلاثة"]]],
    ]);
  });

  it("refuses a suggestion that spans two cases", () => {
    const [paragraph] = paragraphs(cases, 3);
    expect(() => perCase(paragraph!, [suggestion(5, 16, "اثنان ثلاثة")])).toThrow(/spans two cases/);
  });
});
