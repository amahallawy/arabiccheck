import type { Suggestion } from "@arabiccheck/core";
import type { OnnxRuntime } from "tinyfix-ar";
import type { Session } from "./batch.js";
import { sentences } from "./sentences.js";
import type { WordPiece } from "./wordpiece.js";

/**
 * The deep check (AgDR-0032): the typing-slips model reads each sentence once and says, for every letter of every
 * word, which letter should be there. A search over those letters finds the likeliest dictionary word of the same
 * length; its lead over the typed word decides whether it is suggested. In the same way, a fast-check change whose
 * typed word the model finds much likelier is dropped (AgDR-0033). Last, the fast check reads a corrected sentence
 * again when a corrected word may still have ه for ة (AgDR-0037). A sentence with a word that may have two letters
 * switched, or م for ن, is read once more with that word put right (AgDR-0039).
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
export const CLITICS: ReadonlySet<string> = new Set(["", "و", "ف", "ل", "س", "وس", "فس", "ول", "فل", "ولي", "ب"]);

/** Parts sent to the model in one call. Between calls the check yields, so a newer one can stop it. */
export const PARTS_PER_RUN = 4;
/** The words on each side that are read again with a switched word: with more, the answers were the same (AgDR-0039). */
export const SWITCH_CONTEXT = 4;
/** Parts looked through for such words in one go, before a newer check may stop it. */
export const PARTS_PER_SCAN = 20;
/** Those short stretches sent to the model in one call. */
export const STRETCHES_PER_RUN = 8;
/** Corrected sentences the fast check reads again in one go, for the same reason. */
export const SENTENCES_PER_RUN = 8;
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

/** How likely the model finds a token's own letters: 0 is certain, and lower is less likely. */
function ownScore(word: string, logprobs: Float32Array, at: number): number {
  return letterIds(word).reduce((sum, id, i) => sum + (id < COLUMNS ? logprobs[at + i * COLUMNS + id]! : 0), 0);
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
export function adds(
  typed: string,
  { other, lead }: Reading,
  inDictionary: (word: string) => boolean,
  levels: SlipsLevels,
  leastLead: (typed: string, other: string) => number = () => 0,
): boolean {
  const real = inDictionary(typed);
  // كتابه and كتابة are both words: the choice stays with the fast check.
  if (real && foldTaaYaa(typed) === foldTaaYaa(other)) return false;
  const level = changesPerson(typed, other) ? levels.person : real ? levels.realWord : levels.nonWord;
  return lead >= level && lead >= leastLead(typed, other);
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

/**
 * Whether the model may drop the fast check's change of a token: only a change of letters that keeps the length.
 * Changes of hamza, ة/ه or ى/ي alone never: the model prefers the typed word there even when it is wrong (measured,
 * AgDR-0033).
 */
export function canBlock(token: Token, replacement: string): boolean {
  const { typed, word } = token;
  if (!isCheckable(token) || typed !== word || replacement.length !== word.length || !isArabic(replacement)) return false;
  return !isSpellingVariant(word, replacement);
}

/** Whether two words differ at most in hamza, ة/ه or ى/ي. */
export function isSpellingVariant(a: string, b: string): boolean {
  return a.length === b.length && [...a].every((c, i) => isVariant(c, b[i]!));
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
  /** The fast check's changes to each of these sentences, read on its own. Without it no word is finished (AgDR-0037). */
  readonly again?: (sentences: readonly string[]) => Promise<readonly (readonly Suggestion[])[]>;
  /** The word to weigh against a typed one with the slips the model can't undo itself, and the lead it needs (AgDR-0039). */
  readonly switched?: (typed: string, current?: string) => { readonly other: string; readonly level: number } | undefined;
  /** The lead a change needs whatever the levels say: more for a word to or about women (AgDR-0040). */
  readonly leastLead?: (typed: string, other: string) => number;
  /** Whether a fast-check change gives way to what the model wants for that word instead (AgDR-0041). */
  readonly yields?: Yields;
  readonly yieldTurn?: () => Promise<void>;
}
type Yields = (fast: Suggestion, added: Suggestion) => boolean;

/**
 * The deep check's answers, and its memory of recent text: in memory only, never stored. `fast` is everything the
 * fast check found, sentence by sentence. Each answer is the full list: `fast` without the changes the model drops,
 * with what it adds, and with half-fixed words finished.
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

/**
 * What the model said of a part: each token's reading, if another word leads, how likely it finds each token as
 * typed, and the lead of each word asked about.
 */
interface PartReading {
  readonly own: readonly number[];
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
    own: part.map(({ word }, j) => ownScore(word, logprobs, at(row, j))),
    best: part.map((token, j) => {
      if (!isCheckable(token) || prefersTyped(token.word, logprobs, at(row, j))) return undefined;
      const best = bestWord(token.word, logprobs, at(row, j), inDictionary);
      return best !== undefined && best.lead > 0 ? best : undefined;
    }),
    leads: new Map([...asked].map(([key, { token, replacement }]) => [key, leadOf(part[token]!.word, replacement, logprobs, at(row, token))])),
  }));
}

/** Places in text order, in groups whose words around them would overlap. */
function stretches(places: readonly number[]): number[][] {
  const out: number[][] = [];
  for (const place of places) {
    const last = out.at(-1);
    if (last !== undefined && place - last.at(-1)! <= 2 * SWITCH_CONTEXT) last.push(place);
    else out.push([place]);
  }
  return out;
}

type Place = Pick<Suggestion, "start" | "end" | "replacement">;

/**
 * A sentence's outcome: what the model adds, the fast check's changes it drops, the words whose switched letters are
 * put right (AgDR-0039), and the words finished (AgDR-0037).
 */
interface Outcome {
  readonly added: readonly Suggestion[];
  readonly switched: readonly Suggestion[];
  readonly dropped: readonly Suggestion[];
  readonly finished: readonly Finish[];
}

/** A suggestion whose replacement should end in ة, not ه, by its place and that replacement. */
type Finish = Place;
const NOTHING: Outcome = { added: [], switched: [], dropped: [], finished: [] };

const spot = (s: Place): string => `${s.start}:${s.end}:${s.replacement}`;
const sameSpots = (a: readonly Place[], b: readonly Place[]): boolean => a.map(spot).join() === b.map(spot).join();
const sameOutcome = (a: Outcome, b: Outcome): boolean =>
  sameSpots(a.added, b.added) && sameSpots(a.switched, b.switched) && sameSpots(a.dropped, b.dropped) && sameSpots(a.finished, b.finished);
const moved = <T extends Place>(list: readonly T[], by: number): T[] => list.map((s) => ({ ...s, start: s.start + by, end: s.end + by }));

const overlap = (a: Place, b: Place): boolean => a.start < b.end && b.start < a.end;

/**
 * The full list. A word whose change was dropped gets nothing else from `added`, so additions avoid every fast
 * change, save one that yields to them (AgDR-0041). A switched word takes the place of whatever else was suggested for it.
 */
function settle(all: readonly Suggestion[], { added, switched, dropped, finished }: Outcome, yields: Yields): Suggestion[] {
  const fast = all.filter((f) => !added.some((s) => overlap(f, s) && yields(f, s)));
  const gone = new Set(dropped.map(spot));
  const half = new Set(finished.map(spot));
  const free = added.filter((s) => !fast.some((f) => overlap(f, s)));
  const others = [...fast.filter((s) => !gone.has(spot(s))), ...free];
  return [...others.filter((s) => !switched.some((w) => overlap(w, s))), ...switched]
    .map((s) => (half.has(spot(s)) ? { ...s, replacement: withTaa(s.replacement) } : s))
    .sort((a, b) => a.start - b.start);
}

/** The same word with ة for its last letter. */
const withTaa = (word: string): string => `${word.slice(0, -1)}ة`;

/** `sentence` with every one of `list` made, in text order, and where each replacement then is. */
function corrected(sentence: string, list: readonly Suggestion[]): { readonly text: string; readonly starts: readonly number[] } {
  let text = "";
  let from = 0;
  const starts = list.map((s) => {
    text += sentence.slice(from, s.start);
    from = s.end;
    text += s.replacement;
    return text.length - s.replacement.length;
  });
  return { text: text + sentence.slice(from), starts };
}

export function createSlips({ inDictionary, levels, id, again, switched = () => undefined, leastLead, yields = () => false, yieldTurn = nextTask }: SlipsOptions): Slips {
  const settled = (fast: readonly Suggestion[], outcome: Outcome): Suggestion[] => settle(fast, outcome, yields);
  /** Each part's readings, by its words: the model reads nothing else of it. */
  const byPart = new Recent<PartReading>(REMEMBERED);
  /** Each sentence's last outcome. Its additions still hold words the fast check changed. Offsets are the sentence's. */
  const bySentence = new Recent<Outcome>(REMEMBERED);
  /** How likely the model finds each token of a stretch read with switched words put right (AgDR-0039). */
  const byPlaced = new Recent<readonly number[]>(REMEMBERED);
  /** The fast check's changes to each corrected sentence. */
  const byCorrected = new Recent<readonly Suggestion[]>(REMEMBERED);
  /** Whether a suggested word may be half fixed: it ends in ه, and with ة it is a word too, and not the typed one. */
  const mayBeHalf = ({ typed, replacement }: Suggestion): boolean =>
    replacement.endsWith("ه") && withTaa(replacement) !== typed && inDictionary(withTaa(replacement));

  /**
   * The words of `list` that the fast check, reading the corrected sentence (`changes`), writes with ة for a last ه.
   * It can't start a change: a word outside `list` stays alone.
   */
  const finish = (list: readonly Suggestion[], starts: readonly number[], changes: readonly Suggestion[]): Finish[] =>
    list.filter((s, i) => mayBeHalf(s) && changes.some((c) => c.start === starts[i] && c.typed === s.replacement && c.replacement === withTaa(s.replacement)));

  /** Finishes the words of these sentences' outcomes. Undefined if `stale()` turned true before that was done. */
  async function finishing(
    sentencesOf: readonly { readonly text: string; readonly fast: readonly Suggestion[]; readonly own: Outcome }[],
    stale: () => boolean,
  ): Promise<Outcome[] | undefined> {
    if (again === undefined) return sentencesOf.map(({ own }) => own);
    byCorrected.fit(sentencesOf.length);
    const read = sentencesOf.map(({ text, fast, own }) => {
      const list = settled(fast, own);
      return { own, list, ...corrected(text, list) };
    });
    const changes = new Map<string, readonly Suggestion[]>();
    const unread = new Set<string>();
    for (const { list, text } of read) {
      if (!list.some(mayBeHalf)) continue;
      const known = byCorrected.get(text);
      if (known === undefined) unread.add(text);
      else changes.set(text, known);
    }
    const waiting = [...unread];
    for (let i = 0; i < waiting.length; i += SENTENCES_PER_RUN) {
      await yieldTurn();
      if (stale()) return undefined;
      const texts = waiting.slice(i, i + SENTENCES_PER_RUN);
      const results = await again(texts);
      texts.forEach((text, j) => {
        changes.set(text, results[j]!);
        byCorrected.set(text, results[j]!);
      });
    }
    if (stale()) return undefined;
    return read.map(({ own, list, text, starts }) => ({ ...own, finished: finish(list, starts, changes.get(text) ?? []) }));
  }

  /** The suggestion of `other` for a token. */
  const suggestion = (token: Token, { other, lead }: Reading): Suggestion => ({
    start: token.start,
    end: token.end,
    typed: token.typed,
    replacement: other,
    lang: "ar",
    kind: inDictionary(token.word) ? "real-word" : "spelling",
    detail: "typo",
    score: lead,
    scoreKind: "margin",
    checker: id,
  });

  /**
   * The words with switched letters, or م for ن (AgDR-0039). The words around each are read again with it put right
   * and the other suggestions (`list`) and possible switches made, so that one mistake doesn't hide another.
   * Undefined if `stale()` turned true before that was done.
   */
  async function switching(
    model: SlipsModel,
    read: readonly { readonly part: readonly Token[]; readonly own: readonly number[] }[],
    list: readonly Suggestion[],
    stale: () => boolean,
  ): Promise<Suggestion[] | undefined> {
    const bySpan = new Map(list.map((s) => [`${s.start}:${s.end}`, s]));
    const ask = ({ part, own }: (typeof read)[number]) => {
      const wanted = part.map((token, j) => {
        if (!isCheckable(token)) return undefined;
        const current = bySpan.get(`${token.start}:${token.end}`);
        if (current === undefined && list.some((s) => overlap(s, { ...token, replacement: "" }))) return undefined;
        const want = switched(token.word, current?.replacement);
        // No word can score above 0, so this one's lead can't reach the level.
        return want === undefined || -own[j]! < want.level ? undefined : want;
      });
      const placed = part.map((token, j) => {
        const word = wanted[j]?.other ?? bySpan.get(`${token.start}:${token.end}`)?.replacement;
        return word !== undefined && isArabic(word) ? { ...token, typed: word, word } : token;
      });
      return stretches(wanted.flatMap((want, j) => (want === undefined ? [] : [j]))).map((places) => {
        const from = Math.max(0, places[0]! - SWITCH_CONTEXT);
        const words = placed.slice(from, places.at(-1)! + SWITCH_CONTEXT + 1);
        const asks = places.map((j) => ({ token: part[j]!, own: own[j]!, want: wanted[j]!, at: j - from }));
        return { asks, words, key: words.map(({ word }) => word).join(" ") };
      });
    };
    const asked: ReturnType<typeof ask>[number][] = [];
    for (const [i, part] of read.entries()) {
      if (i > 0 && i % PARTS_PER_SCAN === 0) {
        await yieldTurn();
        if (stale()) return undefined;
      }
      asked.push(...ask(part));
    }
    byPlaced.fit(asked.length);
    const scores = new Map<string, readonly number[]>();
    const unread = new Map<string, readonly Token[]>();
    for (const { key, words } of asked) {
      const known = byPlaced.get(key);
      if (known === undefined) unread.set(key, words);
      else scores.set(key, known);
    }
    const waiting = [...unread].sort(([, a], [, b]) => a.length - b.length);
    for (let i = 0; i < waiting.length; i += STRETCHES_PER_RUN) {
      await yieldTurn();
      if (stale()) return undefined;
      const batch = waiting.slice(i, i + STRETCHES_PER_RUN);
      const { logprobs, at } = await score(model, batch.map(([, words]) => words));
      batch.forEach(([key, words], row) => {
        const own = words.map(({ word }, j) => ownScore(word, logprobs, at(row, j)));
        scores.set(key, own);
        byPlaced.set(key, own);
      });
    }
    if (stale()) return undefined;
    return asked.flatMap(({ asks, key }) =>
      asks.flatMap(({ token, own, want, at }) => {
        const lead = scores.get(key)![at]! - own;
        return lead >= want.level ? [suggestion(token, { other: want.other, lead })] : [];
      }),
    );
  }

  return {
    remembered(text, fast) {
      const added: Suggestion[] = [];
      const right: Suggestion[] = [];
      const dropped: Suggestion[] = [];
      const finished: Finish[] = [];
      for (const { start, end } of sentences(text)) {
        const known = bySentence.get(text.slice(start, end).trimEnd());
        if (known === undefined) continue;
        added.push(...moved(known.added, start));
        right.push(...moved(known.switched, start));
        dropped.push(...moved(known.dropped, start));
        finished.push(...moved(known.finished, start));
      }
      return settled(fast, { added, switched: right, dropped, finished });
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
          if (reading === undefined || !adds(token.word, reading, inDictionary, levels, leastLead)) return [];
          return [suggestion(token, reading)];
        }),
      );
      const dropped = found.flatMap(({ key, changes }) =>
        changes.flatMap((change, token) =>
          change !== undefined && readings.get(key)!.leads.get(askKey({ token, replacement: change.replacement }))! <= -levels.block ? [change] : [],
        ),
      );
      const right = await switching(
        model,
        found.map(({ part, key }) => ({ part, own: readings.get(key)!.own })),
        settled(fast, { ...NOTHING, added: out, dropped }),
        stale,
      );
      if (right === undefined) return undefined;
      const spans = sentences(text);
      bySentence.fit(spans.length);
      /** The next items of a list in text order that start before `end`. */
      const taking = (list: readonly Suggestion[]) => {
        let next = 0;
        return (end: number): Suggestion[] => {
          const from = next;
          while (next < list.length && list[next]!.start < end) next++;
          return list.slice(from, next);
        };
      };
      const [nextFast, nextAdded, nextRight, nextDropped] = [taking(fast), taking(out), taking(right), taking(dropped)];
      const own = await finishing(
        spans.map(({ start, end }) => ({
          text: text.slice(start, end).trimEnd(),
          fast: moved(nextFast(end), -start),
          own: {
            ...NOTHING,
            added: moved(nextAdded(end), -start),
            switched: moved(nextRight(end), -start),
            dropped: moved(nextDropped(end), -start),
          },
        })),
        stale,
      );
      if (own === undefined) return undefined;
      const answers = new Map<string, Outcome>();
      spans.forEach(({ start, end }, i) => {
        const key = text.slice(start, end).trimEnd();
        const other = answers.get(key);
        // Copies of a sentence can get different answers from their neighbours: then none is remembered.
        answers.set(key, other === undefined || sameOutcome(other, own[i]!) ? own[i]! : NOTHING);
      });
      for (const [key, outcome] of answers) bySentence.set(key, outcome);
      return settled(fast, { added: out, switched: right, dropped, finished: own.flatMap(({ finished }, i) => moved(finished, spans[i]!.start)) });
    },
  };
}
