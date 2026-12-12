import { isRelaxed, type Suggestion } from "@arabiccheck/core";
import { errorKind, type ErrorKind } from "./kinds.ts";
import { tokens, type TestCase } from "./sets.ts";

/** Token counts for one case or a whole set (AgDR-0004). */
export interface Counts {
  readonly tokens: number;
  /** Tokens whose typed form differs from the expected one. */
  readonly errors: number;
  /** Tokens that were already right. */
  readonly correctTokens: number;
  /** Tokens the checker changed. */
  readonly changes: number;
  /** Changed, and now as expected. */
  readonly correctFixes: number;
  /** Changed, though it was already right. */
  readonly falseAlarms: number;
  /** Changed an error, but not to the expected word. */
  readonly wrongFixes: number;
}

export const ZERO: Counts = {
  tokens: 0,
  errors: 0,
  correctTokens: 0,
  changes: 0,
  correctFixes: 0,
  falseAlarms: 0,
  wrongFixes: 0,
};

export type Outcome = "fixed" | "missed" | "false-alarm" | "wrong-fix";

/** One token worth looking at: anything but a correct token left alone. */
export interface TokenEvent {
  readonly id: string;
  readonly index: number;
  readonly typed: string;
  readonly output: string;
  readonly expected: string;
  readonly outcome: Outcome;
  /** The kind of mistake, for every outcome but a false alarm (AgDR-0009). */
  readonly kind?: ErrorKind;
  /** Whether the Arabic model's vocabulary has the typed word; set by the runner for Arabic mistakes. */
  readonly known?: boolean;
}

/** What a token becomes when a suggestion crosses a token boundary: no expected token can match it. */
export const CROSSING = "\u0000(changed across a token boundary)";

/**
 * The text's tokens after the suggestions, one per original token. Each suggestion is
 * applied inside its own token, so punctuation attached to a word stays as typed.
 */
export function outputTokens(text: string, suggestions: readonly Suggestion[]): string[] {
  const out: string[] = [];
  for (const match of text.matchAll(/\S+/g)) {
    const start = match.index;
    const end = start + match[0].length;
    const touching = suggestions.filter((s) => s.start < end && s.end > start);
    if (touching.some((s) => s.start < start || s.end > end)) {
      out.push(CROSSING);
      continue;
    }
    let token = match[0];
    for (const s of [...touching].sort((a, b) => b.start - a.start)) {
      token = token.slice(0, s.start - start) + s.replacement + token.slice(s.end - start);
    }
    out.push(token);
  }
  return out;
}

/**
 * Scores one case: per token, error = typed ≠ expected, changed = output ≠ typed. `relaxed` scores as spec Story 6
 * scenario 3 says (AgDR-0028): a token whose typed form differs from the expected one only by forms on the relaxed
 * list is no mistake, so a change to it is a false alarm; and a change that differs from the expected form only by
 * those forms is a fix.
 */
export function scoreCase(
  testCase: TestCase,
  suggestions: readonly Suggestion[],
  relaxed = false,
): { counts: Counts; events: TokenEvent[] } {
  // `form` stands where `want` is expected: the same word, or in relaxed a listed form of it (typed against suggested).
  const same = (form: string, want: string): boolean => form === want || (relaxed && isRelaxed(form, want));
  const typed = tokens(testCase.text);
  const expected = tokens(testCase.expected);
  if (typed.length !== expected.length) {
    throw new Error(`${testCase.id}: text has ${typed.length} tokens but expected has ${expected.length}`);
  }
  const output = outputTokens(testCase.text, suggestions);
  let errors = 0;
  let changes = 0;
  let correctFixes = 0;
  let falseAlarms = 0;
  let wrongFixes = 0;
  const events: TokenEvent[] = [];

  typed.forEach((word, index) => {
    const want = expected[index] ?? word;
    const got = output[index] ?? word;
    const isError = !same(word, want);
    const changed = got !== word;
    if (isError) errors++;
    if (changed) changes++;
    let outcome: Outcome | undefined;
    if (changed && !isError) outcome = "false-alarm";
    else if (changed && same(got, want)) outcome = "fixed";
    else if (changed) outcome = "wrong-fix";
    else if (isError) outcome = "missed";
    if (outcome === "fixed") correctFixes++;
    if (outcome === "false-alarm") falseAlarms++;
    if (outcome === "wrong-fix") wrongFixes++;
    if (outcome) {
      const event: TokenEvent = { id: testCase.id, index, typed: word, output: got, expected: want, outcome };
      const kind = !isError ? undefined : testCase.kind === "written-form" ? "written-form" : errorKind(word, want);
      events.push(kind === undefined ? event : { ...event, kind });
    }
  });

  return {
    counts: { tokens: typed.length, errors, correctTokens: typed.length - errors, changes, correctFixes, falseAlarms, wrongFixes },
    events,
  };
}

export function addCounts(a: Counts, b: Counts): Counts {
  return {
    tokens: a.tokens + b.tokens,
    errors: a.errors + b.errors,
    correctTokens: a.correctTokens + b.correctTokens,
    changes: a.changes + b.changes,
    correctFixes: a.correctFixes + b.correctFixes,
    falseAlarms: a.falseAlarms + b.falseAlarms,
    wrongFixes: a.wrongFixes + b.wrongFixes,
  };
}

export interface Metrics {
  /** Correct fixes / changes. */
  readonly precision: number | null;
  /** Correct fixes / errors. */
  readonly recall: number | null;
  /** Changes to already-correct tokens per 1,000 correct tokens. */
  readonly falseAlarmsPer1000: number | null;
}

/** The three numbers AgDR-0004 defines. A ratio with nothing to divide by is null, not 0. */
export function metrics(counts: Counts): Metrics {
  return {
    precision: counts.changes === 0 ? null : counts.correctFixes / counts.changes,
    recall: counts.errors === 0 ? null : counts.correctFixes / counts.errors,
    falseAlarmsPer1000: counts.correctTokens === 0 ? null : (counts.falseAlarms / counts.correctTokens) * 1000,
  };
}
