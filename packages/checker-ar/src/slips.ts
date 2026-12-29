import type { Suggestion } from "@arabiccheck/core";
import type { OnnxRuntime } from "tinyfix-ar";
import type { Session } from "./batch.js";
import { sentences } from "./sentences.js";
import type { WordPiece } from "./wordpiece.js";

/**
 * The deep check (AgDR-0032): the typing-slips model reads each sentence once and says, for every letter of every
 * word, which letter should be there. A search over those letters finds the likeliest dictionary word of the same
 * length; its lead over the typed word decides whether it is suggested. In the same way, a fast-check change whose
 * typed word the model finds much likelier is dropped (AgDR-0033).
 *
 * training/slips/text.py and rules.py are the reference: this file must read a text exactly as they do, and
 * test/slips.test.ts holds it to their output.
 */

export const MAX_LETTERS = 16;
export const MAX_PIECES = 5;
/** hamza to ghain, and faa to yaa. A letter's id is its place here, from 1. */
const LETTERS = [..."ءآأؤإئابةتثجحخدذرزسشصضطظعغفقكلمنهوىي"];
const LETTER_ID: ReadonlyMap<string, number> = new Map(LETTERS.map((letter, i) => [letter, i + 1]));
/** Log-probabilities per letter position. Column 0 is never a letter. */
const COLUMNS = LETTERS.length + 1;
/** The single id of a token that isn't written in LETTERS. */
const DIGIT_ID = 37;
const LATIN_ID = 38;
const OTHER_ID = 39;

// An Arabic word (nothing that can sit inside it splits it), a number, a Latin word, or any other visible character.
const IN_WORD = String.raw`(?:(?=\p{Script=Arabic})\p{L}|\p{M}|ـ)`;
const TOKEN = new RegExp(
  String.raw`${IN_WORD}+(?:\p{Cf}+${IN_WORD}+)*|[0-9٠-٩]+|[A-Za-z\u00c0-\u024f][A-Za-z\u00c0-\u024f\p{M}ـ]*|[^\s\p{Cf}]`,
  "gu",
);
const REMOVED = /[\p{M}\p{Cf}ـ]/gu;

const PART_ENDS: ReadonlySet<string> = new Set([".", "!", "?", "؟", "؛"]);
const PART_MIN_TOKENS = 12;
const PART_MAX_TOKENS = 60;

const BEAM_WIDTH = 60;
const LETTERS_PER_POSITION = 6;

/** Imperfect-tense prefixes: swapping them after a clitic changes the verb's person, which is often a choice. */
const PREFIX_LETTERS: ReadonlySet<string> = new Set("يتنأ");
const CLITICS: ReadonlySet<string> = new Set(["", "و", "ف", "ل", "س", "وس", "فس", "ول", "فل", "ولي", "ب"]);

/** Parts sent to the model in one call. Between calls the check yields, so a newer one can stop it. */
export const PARTS_PER_RUN = 4;
/** How many recent parts' readings, and recent sentences' suggestions, are remembered: more for a longer text. */
export const REMEMBERED = 400;

/** The lowest lead at which a word is suggested, by what was typed, and the one at which a change is dropped. */
export interface SlipsLevels {
  /** The typed word is a dictionary word. */
  readonly realWord: number;
  /** The typed word is not in the dictionary, so it is probably a mistake already. */
  readonly nonWord: number;
  /** The change swaps a verb's person, whatever was typed. */
  readonly person: number;
  /** The typed word's lead over the fast check's replacement at which that change is dropped (AgDR-0033). */
  readonly block: number;
}

/** A word, number or symbol: `typed` is the text's own, `word` is it composed and without marks. */
export interface Token {
  readonly start: number;
  readonly end: number;
  readonly typed: string;
  readonly word: string;
}

/** The likeliest other dictionary word for a typed one, and its lead: how much likelier the model finds it. */
export interface Reading {
  readonly other: string;
  readonly lead: number;
}

/** Splits a text into tokens, with UTF-16 offsets into it exactly as given. */
export function tokens(text: string): Token[] {
  const out: Token[] = [];
  for (const match of text.matchAll(TOKEN)) {
    const typed = match[0];
    const word = typed.normalize("NFC").replace(REMOVED, "");
    if (word !== "") out.push({ start: match.index, end: match.index + typed.length, typed, word });
  }
  return out;
}

const isArabic = (word: string): boolean => [...word].every((c) => LETTER_ID.has(c));

/** An Arabic word of 2 to MAX_LETTERS letters, typed without marks: a replacement would drop the user's own. */
export const isCheckable = (token: Token): boolean =>
  token.typed.normalize("NFC") === token.word &&
  token.word.length >= 2 &&
  token.word.length <= MAX_LETTERS &&
  isArabic(token.word);

/** The ids of a word's first letters, or one id for a token that isn't Arabic. */
export function letterIds(word: string): number[] {
  if (isArabic(word)) return [...word].slice(0, MAX_LETTERS).map((c) => LETTER_ID.get(c)!);
  const first = String.fromCodePoint(word.codePointAt(0)!);
  if (/[\p{Nd}¹²³⁰⁴-⁹₀-₉]/u.test(first)) return [DIGIT_ID];
  return [/\p{L}/u.test(first) && /\p{Script=Latin}/u.test(first) ? LATIN_ID : OTHER_ID];
}

/** The pieces the model reads one at a time: to sentence punctuation after 12 tokens, and at most 60 tokens. */
export function parts(all: readonly Token[]): Token[][] {
  const out: Token[][] = [];
  let part: Token[] = [];
  for (const token of all) {
    part.push(token);
    if ((PART_ENDS.has(token.word) && part.length >= PART_MIN_TOKENS) || part.length >= PART_MAX_TOKENS) {
      out.push(part);
      part = [];
    }
  }
  if (part.length > 0) out.push(part);
  return out;
}

/** How much likelier the model finds `other` than `typed`, two Arabic words of the same length. */
export function leadOf(typed: string, other: string, logprobs: Float32Array, at: number): number {
  const score = (position: number, letter: string): number => logprobs[at + position * COLUMNS + LETTER_ID.get(letter)!]!;
  return [...typed].reduce((sum, c, i) => sum + score(i, other[i]!) - score(i, c), 0);
}

/**
 * The likeliest dictionary word other than `word`, of its length, by a beam search over each position's likeliest
 * letters. `logprobs` holds the word's rows from `at`. The lead can be negative; undefined if none was found.
 */
export function bestWord(word: string, logprobs: Float32Array, at: number, inDictionary: (word: string) => boolean): Reading | undefined {
  const score = (position: number, id: number): number => logprobs[at + position * COLUMNS + id]!;
  const typed = [...word];
  let beam = [{ total: 0, text: "" }];
  typed.forEach((_, i) => {
    const likeliest = LETTERS.map((_, c) => c + 1)
      .sort((a, b) => score(i, b) - score(i, a))
      .slice(0, LETTERS_PER_POSITION);
    beam = beam
      .flatMap(({ total, text }) => likeliest.map((id) => ({ total: total + score(i, id), text: text + LETTERS[id - 1]! })))
      .sort((a, b) => b.total - a.total)
      .slice(0, BEAM_WIDTH);
  });
  const other = beam.find(({ text }) => text !== word && inDictionary(text))?.text;
  return other === undefined ? undefined : { other, lead: leadOf(word, other, logprobs, at) };
}

/** Whether the model's likeliest letters spell the typed word: then no other word can lead, and the search is skipped. */
function prefersTyped(word: string, logprobs: Float32Array, at: number): boolean {
  return [...word].every((c, i) => {
    const row = at + i * COLUMNS;
    const own = logprobs[row + LETTER_ID.get(c)!]!;
    for (let id = 1; id < COLUMNS; id++) if (logprobs[row + id]! > own) return false;
    return true;
  });
}

const foldTaaYaa = (word: string): string => word.replaceAll("ة", "ه").replaceAll("ى", "ي");

/** Whether an imperfect prefix (ي ت ن أ) is swapped for another right after an optional clitic. */
export function changesPerson(typed: string, other: string): boolean {
  return [...typed].some(
    (old, i) => old !== other[i] && PREFIX_LETTERS.has(old) && PREFIX_LETTERS.has(other[i]!) && CLITICS.has(typed.slice(0, i)),
  );
}

/** Whether to suggest `other` for a word the fast check left alone. */
export function adds(typed: string, { other, lead }: Reading, inDictionary: (word: string) => boolean, levels: SlipsLevels): boolean {
  const real = inDictionary(typed);
  // كتابه and كتابة are both words: the choice stays with the fast check.
  if (real && foldTaaYaa(typed) === foldTaaYaa(other)) return false;
  return lead >= (changesPerson(typed, other) ? levels.person : real ? levels.realWord : levels.nonWord);
}

/** A letter as it is compared for spelling variants: every hamza form alike, ة as ه and ى as ي. */
const HAMZA_LETTERS: ReadonlySet<string> = new Set("ءأإآؤئ");
const VARIANTS: ReadonlyMap<string, string> = new Map([
  ["ة", "ه"],
  ["ى", "ي"],
  ["أ", "ا"],
  ["إ", "ا"],
  ["آ", "ا"],
  ["ؤ", "و"],
  ["ئ", "ي"],
]);
const isVariant = (a: string, b: string): boolean =>
  (HAMZA_LETTERS.has(a) && HAMZA_LETTERS.has(b)) || (VARIANTS.get(a) ?? a) === (VARIANTS.get(b) ?? b);
const isDadZa = (a: string, b: string): boolean => a === b || (a === "ض" && b === "ظ") || (a === "ظ" && b === "ض");

/**
 * Whether the model may drop the fast check's change of a token: only a change of letters that keeps the length.
 * Changes of hamza, ة/ه or ى/ي alone never, nor of ض and ظ alone: the training held no such slips, so the model
 * prefers the typed word there even when it is wrong.
 */
export function canBlock(token: Token, replacement: string): boolean {
  const { typed, word } = token;
  if (!isCheckable(token) || typed !== word || replacement.length !== word.length || !isArabic(replacement)) return false;
  const letters = [...word];
  return !letters.every((c, i) => isVariant(c, replacement[i]!)) && !letters.every((c, i) => isDadZa(c, replacement[i]!));
}

/** A map that forgets what was used longest ago. */
export class Recent<V> {
  readonly #entries = new Map<string, V>();
  readonly #least: number;
  #limit: number;

  constructor(limit: number) {
    this.#least = limit;
    this.#limit = limit;
  }

  /** Makes room for a text with `count` entries, so that none of its own push each other out. */
  fit(count: number): void {
    this.#limit = Math.max(this.#least, count);
  }

  get(key: string): V | undefined {
    const value = this.#entries.get(key);
    if (value !== undefined) this.set(key, value);
    return value;
  }

  set(key: string, value: V): void {
    this.#entries.delete(key);
    this.#entries.set(key, value);
    while (this.#entries.size > this.#limit) this.#entries.delete(this.#entries.keys().next().value!);
  }
}

/** The model and what it needs: its runtime, its session and its word pieces. */
export interface SlipsModel {
  readonly ort: OnnxRuntime;
  readonly session: Session;
  readonly wordPiece: WordPiece;
}

export interface SlipsOptions {
  readonly inDictionary: (word: string) => boolean;
  readonly levels: SlipsLevels;
  /** The `checker` of every suggestion made here. */
  readonly id: string;
  readonly yieldTurn?: () => Promise<void>;
}

/**
 * The deep check's answers, and its memory of recent text: in memory only, never stored. `fast` is everything the
 * fast check found, in text order. Each answer is the full list: `fast` without the changes the model drops, and
 * with what it adds.
 */
export interface Slips {
  /** `fast` with what was already decided for this text's unchanged sentences. Runs no model. */
  remembered(text: string, fast: readonly Suggestion[]): Suggestion[];
  /** Reads the text. Returns undefined if `stale()` turned true before it finished. */
  check(model: SlipsModel, text: string, fast: readonly Suggestion[], stale?: () => boolean): Promise<Suggestion[] | undefined>;
}

const nextTask = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

/** Runs parts through the model together: the log-probabilities, and where in them each token's rows start. */
export async function score(
  { ort, session, wordPiece }: SlipsModel,
  batch: readonly (readonly Token[])[],
): Promise<{ readonly logprobs: Float32Array; readonly at: (part: number, token: number) => number }> {
  const unknown = wordPiece.id("[UNK]")!;
  const width = Math.max(...batch.map((part) => part.length));
  const letters = new BigInt64Array(batch.length * width * MAX_LETTERS);
  const pieces = new BigInt64Array(batch.length * width * MAX_PIECES);
  batch.forEach((part, row) => {
    part.forEach(({ word }, j) => {
      const place = row * width + j;
      const found = wordPiece.pieces(word).slice(0, MAX_PIECES);
      letterIds(word).forEach((id, k) => (letters[place * MAX_LETTERS + k] = BigInt(id)));
      (found.length > 0 ? found : [unknown]).forEach((id, k) => (pieces[place * MAX_PIECES + k] = BigInt(id)));
    });
  });
  const outputs = await session.run({
    letters: new ort.Tensor("int64", letters, [batch.length, width, MAX_LETTERS]),
    pieces: new ort.Tensor("int64", pieces, [batch.length, width, MAX_PIECES]),
  });
  const output = outputs["logprobs"];
  const expected = [batch.length, width, MAX_LETTERS, COLUMNS];
  if (!(output?.data instanceof Float32Array) || output.dims.join() !== expected.join()) {
    throw new Error(`The typing-slips model didn't return logprobs of [${expected.join(", ")}].`);
  }
  return { logprobs: output.data, at: (part, token) => (part * width + token) * MAX_LETTERS * COLUMNS };
}

/** A replacement the fast check wants for the token at `token` in its part. */
interface Asked {
  readonly token: number;
  readonly replacement: string;
}
const askKey = ({ token, replacement }: Asked): string => `${token} ${replacement}`;

/** What the model said of a part: each token's reading, if another word leads, and the lead of each word asked about. */
interface PartReading {
  readonly best: readonly (Reading | undefined)[];
  readonly leads: ReadonlyMap<string, number>;
}

/** A part to read, and the fast check's replacements to weigh in it. */
interface Unread {
  readonly part: readonly Token[];
  readonly asked: ReadonlyMap<string, Asked>;
}

async function read(model: SlipsModel, batch: readonly Unread[], inDictionary: (word: string) => boolean): Promise<PartReading[]> {
  const { logprobs, at } = await score(model, batch.map(({ part }) => part));
  return batch.map(({ part, asked }, row) => ({
    best: part.map((token, j) => {
      if (!isCheckable(token) || prefersTyped(token.word, logprobs, at(row, j))) return undefined;
      const best = bestWord(token.word, logprobs, at(row, j), inDictionary);
      return best !== undefined && best.lead > 0 ? best : undefined;
    }),
    leads: new Map([...asked].map(([key, { token, replacement }]) => [key, leadOf(part[token]!.word, replacement, logprobs, at(row, token))])),
  }));
}

/** A sentence's outcome: what the model adds, and the fast check's changes it drops. */
interface Outcome {
  readonly added: readonly Suggestion[];
  readonly dropped: readonly Suggestion[];
}

const spot = (s: Suggestion): string => `${s.start}:${s.end}:${s.replacement}`;
const sameOutcome = (a: Outcome, b: Outcome): boolean =>
  a.added.map(spot).join() === b.added.map(spot).join() && a.dropped.map(spot).join() === b.dropped.map(spot).join();
const moved = (list: readonly Suggestion[], by: number): Suggestion[] => list.map((s) => ({ ...s, start: s.start + by, end: s.end + by }));

/** The full list. A word whose change was dropped gets nothing else, so additions avoid every fast change. */
function settle(fast: readonly Suggestion[], { added, dropped }: Outcome): Suggestion[] {
  const gone = new Set(dropped.map(spot));
  const free = added.filter((s) => !fast.some((f) => f.start < s.end && s.start < f.end));
  return [...fast.filter((s) => !gone.has(spot(s))), ...free].sort((a, b) => a.start - b.start);
}

export function createSlips({ inDictionary, levels, id, yieldTurn = nextTask }: SlipsOptions): Slips {
  /** Each part's readings, by its words: the model reads nothing else of it. */
  const byPart = new Recent<PartReading>(REMEMBERED);
  /** Each sentence's last outcome. Its additions still hold words the fast check changed. Offsets are the sentence's. */
  const bySentence = new Recent<Outcome>(REMEMBERED);

  return {
    remembered(text, fast) {
      const added: Suggestion[] = [];
      const dropped: Suggestion[] = [];
      for (const { start, end } of sentences(text)) {
        const known = bySentence.get(text.slice(start, end).trimEnd());
        if (known === undefined) continue;
        added.push(...moved(known.added, start));
        dropped.push(...moved(known.dropped, start));
      }
      return settle(fast, { added, dropped });
    },

    async check(model, text, fast, stale = () => false) {
      // A part is read the same however its words were typed, except that marked words aren't checked.
      const keyOf = (part: readonly Token[]): string => part.map((t) => (isCheckable(t) ? t.word : `${t.word}*`)).join(" ");
      const changes = new Map(fast.map((s) => [`${s.start}:${s.end}`, s]));
      const changeOf = (token: Token): Suggestion | undefined => {
        const change = changes.get(`${token.start}:${token.end}`);
        return change !== undefined && canBlock(token, change.replacement) ? change : undefined;
      };
      const found = parts(tokens(text)).map((part) => ({ part, key: keyOf(part), changes: part.map(changeOf) }));
      byPart.fit(found.length);
      const wanted = new Map<string, { part: readonly Token[]; asked: Map<string, Asked> }>();
      for (const { part, key, changes } of found) {
        const { asked } = wanted.get(key) ?? wanted.set(key, { part, asked: new Map() }).get(key)!;
        changes.forEach((change, token) => {
          if (change === undefined) return;
          const ask = { token, replacement: change.replacement };
          asked.set(askKey(ask), ask);
        });
      }
      const readings = new Map<string, PartReading>();
      const unread = new Map<string, Unread>();
      for (const [key, want] of wanted) {
        const known = byPart.get(key);
        // A part read before is read again only when the fast check now wants a word it wasn't asked about.
        if (known !== undefined && [...want.asked.keys()].every((ask) => known.leads.has(ask))) readings.set(key, known);
        else unread.set(key, want);
      }
      // Parts of similar length go together, to pad less. Padding never changes an answer (AgDR-0031).
      const waiting = [...unread].sort(([, a], [, b]) => a.part.length - b.part.length);
      for (let i = 0; i < waiting.length; i += PARTS_PER_RUN) {
        await yieldTurn();
        if (stale()) return undefined;
        const batch = waiting.slice(i, i + PARTS_PER_RUN);
        const results = await read(model, batch.map(([, want]) => want), inDictionary);
        batch.forEach(([key], row) => {
          readings.set(key, results[row]!);
          byPart.set(key, results[row]!);
        });
      }
      if (stale()) return undefined;

      const out = found.flatMap(({ part, key }) =>
        part.flatMap((token, j): Suggestion[] => {
          const reading = readings.get(key)!.best[j];
          if (reading === undefined || !adds(token.word, reading, inDictionary, levels)) return [];
          return [
            {
              start: token.start,
              end: token.end,
              typed: token.typed,
              replacement: reading.other,
              lang: "ar",
              kind: inDictionary(token.word) ? "real-word" : "spelling",
              detail: "typo",
              score: reading.lead,
              scoreKind: "margin",
              checker: id,
            },
          ];
        }),
      );
      const dropped = found.flatMap(({ key, changes }) =>
        changes.flatMap((change, token) =>
          change !== undefined && readings.get(key)!.leads.get(askKey({ token, replacement: change.replacement }))! <= -levels.block ? [change] : [],
        ),
      );
      const spans = sentences(text);
      bySentence.fit(spans.length);
      const answers = new Map<string, Outcome>();
      /** The next items of a list in text order that start before `end`. */
      const taking = (list: readonly Suggestion[]) => {
        let next = 0;
        return (end: number): Suggestion[] => {
          const from = next;
          while (next < list.length && list[next]!.start < end) next++;
          return list.slice(from, next);
        };
      };
      const [nextAdded, nextDropped] = [taking(out), taking(dropped)];
      for (const { start, end } of spans) {
        const own: Outcome = { added: moved(nextAdded(end), -start), dropped: moved(nextDropped(end), -start) };
        const key = text.slice(start, end).trimEnd();
        const other = answers.get(key);
        // Copies of a sentence can get different answers from their neighbours: then none is remembered.
        answers.set(key, other === undefined || sameOutcome(other, own) ? own : { added: [], dropped: [] });
      }
      for (const [key, own] of answers) bySentence.set(key, own);
      return settle(fast, { added: out, dropped });
    },
  };
}
