import type { Suggestion } from "@arabiccheck/core";
import { tokenize, type WordJudgement } from "tinyfix-ar";
import { reading, type WordList } from "./spell.js";
import type { WordPiece } from "./wordpiece.js";

/**
 * The deep check (AgDR-0016): after the fast check, a masked language model reads each sentence and scores
 * candidate words for the words the fast check left alone. This file is the model-free part: which words are
 * asked, with which candidates, the rows the model scores, and the decision.
 */

/** Letters that share a shape and differ only in dots. */
export const DOT_GROUPS = ["بتثنيى", "جحخ", "دذ", "رز", "سش", "صض", "طظ", "عغ", "فق", "هة"] as const;
const SHAPE = new Map<string, string>(DOT_GROUPS.flatMap((group) => [...group].map((letter) => [letter, group] as const)));

/** A known word is asked only when tinyfix-ar's own margin for its best word is at least this (#29). */
export const KNOWN_MIN_MARGIN = -2;
/** The masked LM's lead counts half against tinyfix-ar's margin, for known words (#29's `sum0.5`). */
export const KNOWN_LM_WEIGHT = 0.5;
/**
 * The longest unknown word the deep check asks about. Two dot changes make about (5n)² strings for a word of n
 * letters, so a long run of letters with no space would stall the worker; no proposal in the calibration was
 * over 10 letters. The speller's own limit (TWO_EDIT_MAX_LENGTH).
 */
export const DOTS_MAX_LENGTH = 15;
/** Pieces of context the model reads on each side of the word (#29). */
export const LEFT_PIECES = 60;
export const RIGHT_PIECES = 30;

/** Imperfect-tense prefixes: a change between them after a clitic changes the verb's person, not a typo. */
const PREFIX_LETTERS = new Set(["ي", "ت", "ن", "أ"]);
const CLITICS = new Set(["", "و", "ف", "ل", "س", "وس", "فس", "ول", "فل", "ولي", "ب"]);
/** A word of Arabic letters only (hamza to yaa). */
const ARABIC_WORD = /^[ء-ي]+$/;

/**
 * Whether the known-words list (AgDR-0017) has `typed`: Arabic Wikipedia uses it on at least 10 articles. A word
 * of more than 3 letters with a leading و or ف is also on it when its rest is (وإيثرنت as و + إيثرنت).
 */
export function onKnownList(typed: string, has: (word: string) => boolean): boolean {
  if (has(typed)) return true;
  return typed.length > 3 && (typed.startsWith("و") || typed.startsWith("ف")) && has(typed.slice(1));
}

/**
 * The vocabulary words one dot change away (`one`) and two (`two`), each sorted. `known` says whether a
 * string is a vocabulary word.
 */
export function dotVariants(word: string, known: (word: string) => boolean): { one: string[]; two: string[] } {
  const step = (from: Iterable<string>): Set<string> => {
    const next = new Set<string>();
    for (const w of from) {
      const letters = [...w];
      letters.forEach((letter, i) => {
        for (const other of SHAPE.get(letter) ?? "") {
          if (other !== letter) next.add([...letters.slice(0, i), other, ...letters.slice(i + 1)].join(""));
        }
      });
    }
    return next;
  };
  const first = step([word]);
  const second = step(first);
  const one = [...first].filter((w) => w !== word && known(w)).sort();
  const oneSet = new Set(one);
  const two = [...second].filter((w) => w !== word && !oneSet.has(w) && known(w)).sort();
  return { one, two };
}

/** Whether `candidate` differs from `typed` only in dots: the same length, each changed letter in its own shape group. */
export function dotChange(typed: string, candidate: string): boolean {
  const a = [...typed];
  const b = [...candidate];
  if (a.length !== b.length || typed === candidate) return false;
  return a.every((letter, i) => letter === b[i] || (SHAPE.get(letter) !== undefined && SHAPE.get(letter) === SHAPE.get(b[i]!)));
}

/** Whether `candidate` swaps an imperfect prefix (ي ت ن أ) right after an optional clitic. */
export function prefixSwap(typed: string, candidate: string): boolean {
  const a = [...typed];
  const b = [...candidate];
  if (a.length !== b.length) return false;
  return a.some((letter, i) => {
    const other = b[i]!;
    return letter !== other && PREFIX_LETTERS.has(letter) && PREFIX_LETTERS.has(other) && CLITICS.has(a.slice(0, i).join(""));
  });
}

/** A word the deep check asks about. `candidates[0]` is the typed word. */
export interface DeepWord {
  readonly start: number;
  readonly end: number;
  readonly typed: string;
  /**
   * - `known`: tinyfix-ar's own pick, a dot change away, weighed by the masked LM;
   * - `dots`: a word outside its vocabulary;
   * - `clitic`: a word outside its vocabulary that reads as a known word with clitics or endings (the speller's
   *   strong reading, such as بأغلب as ب + أغلب), held to a higher threshold.
   */
  readonly rule: "known" | "dots" | "clitic";
  readonly candidates: readonly string[];
  /** For `known`: tinyfix-ar's judgement of the word. */
  readonly judgement?: WordJudgement;
}

/**
 * The candidates for a word outside the vocabulary (`known` says what is in it): the vocabulary words a dot change
 * or two away that don't swap a verb's person prefix, for a word of at most DOTS_MAX_LENGTH Arabic letters. None
 * means the deep check never asks about the word; the known-words list holds only words with some (AgDR-0017).
 */
export function unknownCandidates(typed: string, known: (word: string) => boolean): string[] {
  if (!ARABIC_WORD.test(typed) || [...typed].length > DOTS_MAX_LENGTH) return [];
  const { one, two } = dotVariants(typed, known);
  return [...one, ...two].filter((c) => !prefixSwap(typed, c));
}

/**
 * Whether the deep check leaves `word` alone because it is on the known-words list (AgDR-0017): the `dots` and
 * `clitic` rules only. Checked after scoring, so the model scores the same rows as in calibration: the int8 model's
 * scores shift slightly with the rows batched together, and skipping words first made a wrong fix on the owner's
 * text (يلامش → يلامس) that calibration had below threshold.
 */
export function leftAlone(word: DeepWord, knownList: (word: string) => boolean): boolean {
  return word.rule !== "known" && onKnownList(word.typed, knownList);
}

/**
 * The words of one sentence to ask about: every word the fast check left alone (`taken` are its suggestions'
 * spans), typed without diacritics or tatweel, either judged by tinyfix-ar with a margin of at least
 * KNOWN_MIN_MARGIN and a best word a dot change away, or outside its vocabulary, of at most DOTS_MAX_LENGTH
 * Arabic letters, with a vocabulary word a dot change or two away that doesn't swap a verb's person prefix.
 * On Wikipedia text, tinyfix-ar's other picks (للإمبراطور → الإمبراطور, بوليوود → هوليوود) were false alarms.
 */
export function deepWords(
  text: string,
  words: WordList,
  judgements: readonly WordJudgement[],
  taken: readonly { readonly start: number; readonly end: number }[],
): DeepWord[] {
  const known = (word: string): boolean => words.id(word) !== undefined;
  const judged = new Map(judgements.map((j) => [`${j.start}:${j.end}`, j]));
  const out: DeepWord[] = [];
  for (const token of tokenize(text).tokens) {
    const typed = text.slice(token.start, token.end);
    if (typed !== token.value) continue;
    if (taken.some((t) => t.start < token.end && token.start < t.end)) continue;
    const at = { start: token.start, end: token.end, typed };
    if (known(typed)) {
      const judgement = judged.get(`${token.start}:${token.end}`);
      if (!judgement || judgement.changes || !dotChange(typed, judgement.best) || !(judgement.margin >= KNOWN_MIN_MARGIN)) continue;
      out.push({ ...at, rule: "known", candidates: [typed, judgement.best], judgement });
      continue;
    }
    const candidates = unknownCandidates(typed, known);
    if (candidates.length === 0) continue;
    const rule = reading(typed, words).kind === "strong" ? "clitic" : "dots";
    out.push({ ...at, rule, candidates: [typed, ...candidates] });
  }
  return out;
}

/** One model row: a sentence with one piece masked, and which candidate's piece it scores. */
export interface Row {
  /** [CLS], the pieces, [SEP]. */
  readonly ids: readonly number[];
  /** The masked position in `ids`. */
  readonly at: number;
  /** The piece whose log-probability is read there. */
  readonly target: number;
  readonly word: number;
  readonly candidate: number;
}

/**
 * The rows that score every candidate of `asked` (words of `text`): each candidate in the sentence as typed,
 * each of its pieces masked in turn. A candidate's score is the sum of its pieces' log-probabilities (its
 * pseudo-log-likelihood).
 */
export function deepRows(text: string, asked: readonly DeepWord[], wp: WordPiece): Row[] {
  const cls = wp.id("[CLS]");
  const sep = wp.id("[SEP]");
  const mask = wp.id("[MASK]");
  if (cls === undefined || sep === undefined || mask === undefined) throw new Error("The masked LM's vocab.txt lacks [CLS], [SEP] or [MASK].");
  const rows: Row[] = [];
  asked.forEach((word, w) => {
    const left = wp.pieces(text.slice(0, word.start)).slice(-LEFT_PIECES);
    const right = wp.pieces(text.slice(word.end)).slice(0, RIGHT_PIECES);
    word.candidates.forEach((candidate, c) => {
      const pieces = wp.pieces(candidate);
      pieces.forEach((target, i) => {
        const masked = pieces.map((piece, j) => (j === i ? mask : piece));
        rows.push({ ids: [cls, ...left, ...masked, ...right, sep], at: 1 + left.length + i, target, word: w, candidate: c });
      });
    });
  });
  return rows;
}

/** Each asked word's candidates' scores, from each row's log-probability of its target piece. */
export function pseudoLogLikelihoods(asked: readonly DeepWord[], rows: readonly Row[], logprobs: ArrayLike<number>): number[][] {
  const out = asked.map((word) => word.candidates.map(() => 0));
  rows.forEach((row, i) => {
    out[row.word]![row.candidate]! += logprobs[i]!;
  });
  return out;
}

/** The deep check's proposal for a word, before its threshold: the replacement and its score. */
export interface Proposal {
  readonly replacement: string;
  readonly score: number;
}

/**
 * - `known`: tinyfix-ar's best word, scored by its margin plus KNOWN_LM_WEIGHT times the masked LM's lead of
 *   that word over the typed one.
 * - `dots` and `clitic`: the candidate the masked LM likes best (the first, on a tie), scored by its lead over the typed word.
 * NaN scores give no proposal.
 */
export function propose(word: DeepWord, pll: readonly number[]): Proposal | undefined {
  const typed = pll[0]!;
  if (word.rule === "known") {
    const margin = word.judgement?.margin ?? Number.NaN;
    const score = margin + KNOWN_LM_WEIGHT * (pll[1]! - typed);
    return Number.isNaN(score) ? undefined : { replacement: word.candidates[1]!, score };
  }
  let best = -1;
  for (let i = 1; i < word.candidates.length; i++) if (best < 0 || pll[i]! > pll[best]!) best = i;
  const score = best < 0 ? Number.NaN : pll[best]! - typed;
  return Number.isNaN(score) ? undefined : { replacement: word.candidates[best]!, score };
}

/** The lowest score each rule suggests at (AgDR-0016). */
export interface DeepThresholds {
  readonly known: number;
  readonly dots: number;
  readonly clitic: number;
}

/** A proposal that reached its rule's threshold, as a suggestion. */
export function deepSuggestion(word: DeepWord, proposal: Proposal, checker: string): Suggestion {
  const known = word.rule === "known" ? word.judgement : undefined;
  return {
    start: word.start,
    end: word.end,
    typed: word.typed,
    replacement: proposal.replacement,
    lang: "ar",
    kind: known && !known.misspelled ? "real-word" : "spelling",
    detail: known ? known.kind : "typo",
    score: proposal.score,
    scoreKind: "margin",
    checker,
  };
}
