import type { Suggestion } from "@arabiccheck/core";
import { describe, expect, it } from "vitest";
import { byKind, formatReport, toJson, vocabulary, type SetRun } from "../src/report.ts";
import { scoreCase, ZERO, type TokenEvent } from "../src/score.ts";
import { parseCases, type TestCase } from "../src/sets.ts";

const line = (fields: Record<string, unknown>): string =>
  JSON.stringify({ id: "k1", lang: "ar", text: "خرجت مب البيت", expected: "خرجت من البيت", source: "seed-v2", ...fields });

describe("a case's declared kind", () => {
  it("is read when every mistake in the case is of that kind", () => {
    expect(parseCases(line({ kind: "dots" }), "ar-errors", "errors")[0]?.kind).toBe("dots");
    expect(parseCases(line({}), "ar-errors", "errors")[0]).not.toHaveProperty("kind");
  });

  it("is rejected when a mistake in the case is of another kind", () => {
    expect(() => parseCases(line({ kind: "hamza" }), "ar-errors", "errors")).toThrow(
      /ar-errors:1: declared kind hamza, but "مب" → "من" is dots/,
    );
  });

  it("written-form is taken as declared: the letters can't show it", () => {
    const written = line({ text: "لاكن الجو جميل", expected: "لكن الجو جميل", kind: "written-form" });
    expect(parseCases(written, "ar-errors", "errors")[0]?.kind).toBe("written-form");
  });

  it("written-form is rejected on a case with more than one mistake", () => {
    const two = line({ text: "لاكن الجو جميب", expected: "لكن الجو جميل", kind: "written-form" });
    expect(() => parseCases(two, "ar-errors", "errors")).toThrow(
      /ar-errors:1: a written-form case must have exactly one mistake, this one has 2/,
    );
  });

  it("is rejected when unknown, or on a clean set", () => {
    expect(() => parseCases(line({ kind: "unknown-word" }), "ar-errors", "errors")).toThrow(/unknown kind "unknown-word"/);
    const clean = line({ text: "خرجت من البيت", kind: "dots" });
    expect(() => parseCases(clean, "ar-clean", "clean")).toThrow(/a clean case has no mistake to give a kind/);
  });
});

const suggest = (text: string, typed: string, replacement: string): Suggestion => {
  const start = text.indexOf(typed);
  return { start, end: start + typed.length, typed, replacement, lang: "ar", kind: "spelling", score: 9, scoreKind: "margin", checker: "test" };
};

describe("scoreCase kinds", () => {
  const testCase: TestCase = { id: "k1", lang: "ar", text: "ذهبت الى مب البيت", expected: "ذهبت إلى من البيت", source: "s" };

  it("gives every mistake its computed kind, and a false alarm none", () => {
    const { events } = scoreCase(testCase, [suggest(testCase.text, "الى", "إلى"), suggest(testCase.text, "ذهبت", "ذهب")]);
    expect(events.map((e) => [e.outcome, e.kind])).toEqual([
      ["false-alarm", undefined],
      ["fixed", "hamza"],
      ["missed", "dots"],
    ]);
  });

  it("uses a declared written-form for the case's mistakes", () => {
    const written: TestCase = { id: "k2", lang: "ar", text: "لاكن الجو", expected: "لكن الجو", source: "s", kind: "written-form" };
    expect(scoreCase(written, []).events[0]?.kind).toBe("written-form");
  });
});

const ev = (outcome: TokenEvent["outcome"], kind?: TokenEvent["kind"], known?: boolean): TokenEvent => ({
  id: "c",
  index: 0,
  typed: "x",
  output: "x",
  expected: "y",
  outcome,
  ...(kind === undefined ? {} : { kind }),
  ...(known === undefined ? {} : { known }),
});

describe("byKind", () => {
  it("counts errors, fixes and wrong fixes per kind, most frequent first, without false alarms", () => {
    const rows = byKind([ev("fixed", "hamza"), ev("wrong-fix", "hamza"), ev("missed", "hamza"), ev("missed", "dots"), ev("false-alarm")]);
    expect(rows).toEqual([
      { kind: "hamza", errors: 3, fixed: 1, wrongFixes: 1, recall: 1 / 3, precision: 0.5 },
      { kind: "dots", errors: 1, fixed: 0, wrongFixes: 0, recall: 0, precision: null },
    ]);
  });

  it("orders kinds with the same count by name", () => {
    expect(byKind([ev("missed", "swap"), ev("missed", "dots")]).map((r) => r.kind)).toEqual(["dots", "swap"]);
  });
});

describe("vocabulary", () => {
  it("splits mistakes by whether the model knows the typed word", () => {
    expect(vocabulary([ev("fixed", "dots", true), ev("missed", "dots", false), ev("fixed", "dots", false)])).toEqual({
      known: 1,
      knownFixed: 1,
      unknown: 2,
      unknownFixed: 1,
    });
  });

  it("is null when the runner didn't look words up", () => {
    expect(vocabulary([ev("fixed", "dots")])).toBeNull();
  });
});

describe("the report's kinds", () => {
  const run: SetRun = {
    set: { name: "ar-owner-text", file: "x.jsonl", lang: "ar", kind: "errors", source: "s", licence: "MIT" },
    config: "careful",
    external: false,
    cases: 1,
    counts: { ...ZERO, tokens: 3, errors: 2, correctTokens: 1, changes: 1, correctFixes: 1 },
    events: [ev("fixed", "hamza", true), ev("missed", "dots", false)],
    ms: 5,
  };

  it("prints a table per error set, with the vocabulary line", () => {
    const text = formatReport([run]);
    expect(text).toContain("ar-owner-text (careful) by kind:");
    expect(text).toMatch(/hamza\s+\| 1\s+\| 1\s+\| 0\s+\| 100\.0%\s+\| 100\.0%/);
    expect(text).toContain("Words the Arabic model doesn't know: 1 of 2 mistakes, 0 fixed (known words: 1 of 1 fixed)");
  });

  it("leaves the vocabulary line out when nothing was looked up, and clean sets out", () => {
    expect(formatReport([{ ...run, events: [ev("fixed", "swap")] }])).not.toContain("doesn't know");
    expect(formatReport([{ ...run, set: { ...run.set, kind: "clean" } }])).not.toContain("by kind");
  });

  it("writes both to report.json", () => {
    const json = toJson([run], "2026-11-29T00:00:00.000Z") as { runs: { byKind: unknown[]; vocabulary: unknown }[] };
    expect(json.runs[0]?.byKind).toHaveLength(2);
    expect(json.runs[0]?.vocabulary).toEqual({ known: 1, knownFixed: 1, unknown: 1, unknownFixed: 0 });
  });
});
