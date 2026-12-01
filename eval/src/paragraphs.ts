import type { Suggestion } from "@arabiccheck/core";
import { tokens, type TestCase } from "./sets.ts";

/** SC-003's "one paragraph (about 100 words)": the product checks text a paragraph at a time. */
export const PARAGRAPH_WORDS = 100;

/** Consecutive cases joined by a space, and where each one starts in the joined text. */
export interface Paragraph {
  readonly text: string;
  readonly parts: readonly { readonly testCase: TestCase; readonly start: number }[];
}

/**
 * Groups cases, in order, into paragraphs of at least `words` words; the last one may be
 * shorter. Checked whole and scored per case, they show how the checkers do on running
 * text rather than one sentence at a time (AgDR-0011).
 */
export function paragraphs(cases: readonly TestCase[], words: number = PARAGRAPH_WORDS): Paragraph[] {
  const out: Paragraph[] = [];
  let parts: { testCase: TestCase; start: number }[] = [];
  let length = 0;
  let count = 0;
  const close = (): void => {
    out.push({ text: parts.map((p) => p.testCase.text).join(" "), parts });
    parts = [];
    length = 0;
    count = 0;
  };
  for (const testCase of cases) {
    if (parts.length > 0) length += 1; // the joining space
    parts.push({ testCase, start: length });
    length += testCase.text.length;
    count += tokens(testCase.text).length;
    if (count >= words) close();
  }
  if (parts.length > 0) close();
  return out;
}

/**
 * Each case's suggestions from a check of the whole paragraph, in the case's own offsets.
 * A suggestion that spans two cases would mean a checker changed text across a sentence
 * boundary; it is an error rather than something to score.
 */
export function perCase(
  paragraph: Paragraph,
  suggestions: readonly Suggestion[],
): { readonly testCase: TestCase; readonly suggestions: Suggestion[] }[] {
  const out = paragraph.parts.map(({ testCase }) => ({ testCase, suggestions: [] as Suggestion[] }));
  for (const s of suggestions) {
    const i = paragraph.parts.findIndex(
      ({ testCase, start }) => s.start >= start && s.end <= start + testCase.text.length,
    );
    const part = paragraph.parts[i];
    if (part === undefined) {
      throw new Error(`a suggestion at ${s.start}–${s.end} ("${s.typed}") spans two cases of a paragraph`);
    }
    out[i]!.suggestions.push({ ...s, start: s.start - part.start, end: s.end - part.start });
  }
  return out;
}
