// The least of the slips model's browser code that an honest measurement needs (the design's step 2
// writes the real one). text.py and rules.py are the reference.
//
// In the time: reading the text once (tokens, letter ids, word pieces), one model run with every part
// batched, the beam search over the dictionary for each word the fast check left alone, and the adding
// level. Left out, as each costs next to nothing beside those: blocking fast-check changes (step 3,
// from the same run), the person and ة/ه rules, and the memory of recent sentences.
// In the memory, over the real thing: the dictionary is a second copy of the fast check's valid words.
import type { Suggestion } from "@arabiccheck/core";
import { env, InferenceSession, Tensor } from "onnxruntime-web/wasm";
import { readWordPiece } from "../../../packages/checker-ar/src/wordpiece.ts";

const MAX_LETTERS = 16;
const MAX_PIECES = 5;
const LETTERS = Array.from({ length: 0x64a - 0x621 + 1 }, (_, i) => String.fromCharCode(0x621 + i)).filter(
  (c) => c < "\u063b" || c > "\u0640",
);
const LETTER_ID = new Map(LETTERS.map((letter, i) => [letter, i + 1]));
const COLUMNS = LETTERS.length + 1;
const DIGIT_ID = 37;
const LATIN_ID = 38;
const OTHER_ID = 39;

const IN_WORD = String.raw`(?:(?=\p{Script=Arabic})\p{L}|\p{M}|ـ)`;
const TOKEN = new RegExp(
  String.raw`${IN_WORD}+(?:\p{Cf}+${IN_WORD}+)*|[0-9٠-٩]+|[A-Za-z\u00c0-\u024f][A-Za-z\u00c0-\u024f\p{M}ـ]*|[^\s\p{Cf}]`,
  "gu",
);
const REMOVED = /[\p{M}\p{Cf}ـ]/gu;
const PART_ENDS = new Set([".", "!", "?", "؟", "؛"]);
const PART_MIN_TOKENS = 12;
const PART_MAX_TOKENS = 60;
const BEAM_WIDTH = 60;
const LETTERS_PER_POSITION = 6;
/** The chosen adding level (AgDR-0031). It changes only how many suggestions are counted, not the time. */
const ADD_LEVEL = 4.5;

interface Token {
  readonly start: number;
  readonly end: number;
  readonly typed: string;
  readonly word: string;
}

/** What the model and the search make of one token. */
export interface Reading extends Token {
  readonly letters: number[];
  readonly pieces: number[];
  /** The likeliest other dictionary word of the same length, when the model prefers one to the typed word. */
  readonly other?: string;
  readonly lead?: number;
}

function tokens(text: string): Token[] {
  const out: Token[] = [];
  for (const match of text.matchAll(TOKEN)) {
    const typed = match[0];
    const word = typed.normalize("NFC").replace(REMOVED, "");
    if (word) out.push({ start: match.index, end: match.index + typed.length, typed, word });
  }
  return out;
}

const isArabic = (word: string): boolean => [...word].every((c) => LETTER_ID.has(c));

function letterIds(word: string): number[] {
  if (isArabic(word)) return [...word].slice(0, MAX_LETTERS).map((c) => LETTER_ID.get(c)!);
  const first = String.fromCodePoint(word.codePointAt(0)!);
  if (/\p{Nd}/u.test(first)) return [DIGIT_ID];
  return [/\p{L}/u.test(first) && /\p{Script=Latin}/u.test(first) ? LATIN_ID : OTHER_ID];
}

const isCheckable = (token: Token): boolean =>
  token.typed.normalize("NFC") === token.word && token.word.length >= 2 && token.word.length <= MAX_LETTERS && isArabic(token.word);

function parts(all: readonly Token[]): Token[][] {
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

/**
 * The likeliest dictionary word other than `word`, and how much likelier it is (rules.best_word).
 * `scores` holds the word's rows of log-probabilities, from `at`.
 */
function bestWord(word: string, scores: Float32Array, at: number, dictionary: ReadonlySet<string>) {
  const score = (position: number, id: number): number => scores[at + position * COLUMNS + id]!;
  const likeliest = [...word].map((_, i) =>
    LETTERS.map((_, c) => c + 1)
      .sort((a, b) => score(i, b) - score(i, a))
      .slice(0, LETTERS_PER_POSITION),
  );
  // No other word can then lead, so the search is skipped (as simulate.py does).
  if (likeliest.every((ids, i) => ids[0] === LETTER_ID.get(word[i]!))) return undefined;
  let beam = [{ total: 0, text: "" }];
  likeliest.forEach((ids, i) => {
    beam = beam
      .flatMap(({ total, text }) => ids.map((id) => ({ total: total + score(i, id), text: text + LETTERS[id - 1]! })))
      .sort((a, b) => b.total - a.total)
      .slice(0, BEAM_WIDTH);
  });
  const other = beam.find(({ text }) => text !== word && dictionary.has(text))?.text;
  if (other === undefined) return undefined;
  const lead = [...word].reduce((sum, c, i) => sum + score(i, LETTER_ID.get(other[i]!)!) - score(i, LETTER_ID.get(c)!), 0);
  return lead > 0 ? { other, lead } : undefined;
}

async function fetched(url: URL): Promise<Uint8Array> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status} from ${url.href}`);
  return new Uint8Array(await response.arrayBuffer());
}

export interface SlipsUrls {
  readonly model: URL;
  /** bert-mini-arabic's vocab.txt. The deep model's folder holds the same file the training read. */
  readonly pieces: URL;
  /** The fast check's model folder, whose valid words are the dictionary. */
  readonly ar: URL;
  /** onnxruntime-web's .wasm folder. */
  readonly wasm: URL;
}

export async function loadSlips(urls: SlipsUrls) {
  const [model, pieceVocab, vocab, valid] = await Promise.all(
    [urls.model, urls.pieces, new URL("vocab.txt", urls.ar), new URL("valid.u8", urls.ar)].map(fetched),
  );
  const decoder = new TextDecoder();
  const wordPiece = readWordPiece(decoder.decode(pieceVocab));
  const unknown = wordPiece.id("[UNK]")!;
  const dictionary = new Set(decoder.decode(vocab).split(/\r?\n/).filter((_, i) => valid![i] === 1));
  env.wasm.wasmPaths = urls.wasm.href;
  const session = await InferenceSession.create(model!);

  const pieceIds = (word: string): number[] => {
    const found = wordPiece.pieces(word).slice(0, MAX_PIECES);
    return found.length > 0 ? found : [unknown];
  };

  /** Reads the text once. Words for which `skip` is true are only context. */
  async function read(text: string, skip: (token: Token) => boolean = () => false): Promise<Reading[]> {
    const found = parts(tokens(text));
    if (found.length === 0) return [];
    const width = Math.max(...found.map((part) => part.length));
    const letters = new BigInt64Array(found.length * width * MAX_LETTERS);
    const pieces = new BigInt64Array(found.length * width * MAX_PIECES);
    const inputs = found.map((part, row) =>
      part.map((token, j) => {
        const ids = { letters: letterIds(token.word), pieces: pieceIds(token.word) };
        ids.letters.forEach((id, k) => (letters[(row * width + j) * MAX_LETTERS + k] = BigInt(id)));
        ids.pieces.forEach((id, k) => (pieces[(row * width + j) * MAX_PIECES + k] = BigInt(id)));
        return { ...token, ...ids };
      }),
    );
    const outputs = await session.run({
      letters: new Tensor("int64", letters, [found.length, width, MAX_LETTERS]),
      pieces: new Tensor("int64", pieces, [found.length, width, MAX_PIECES]),
    });
    const output = outputs["logprobs"];
    const expected = [found.length, width, MAX_LETTERS, COLUMNS];
    if (!(output?.data instanceof Float32Array) || output.dims.join() !== expected.join()) {
      throw new Error(`the slips model didn't return float logprobs of [${expected.join(", ")}], but [${output?.dims.join(", ") ?? "nothing"}]`);
    }
    const logprobs = output.data;
    return inputs.flatMap((part, row) =>
      part.map((token, j) => {
        if (!isCheckable(token) || skip(token)) return token;
        return { ...token, ...bestWord(token.word, logprobs, (row * width + j) * MAX_LETTERS * COLUMNS, dictionary) };
      }),
    );
  }

  /** The deep check the worker's handler calls, in the place of checker-ar's. */
  async function deepCheck(text: string, found: readonly Suggestion[], stale: () => boolean = () => false) {
    if (stale()) return undefined;
    const readings = await read(text, (token) => found.some((s) => s.start < token.end && token.start < s.end));
    return readings.flatMap(({ start, end, typed, other, lead }): Suggestion[] =>
      other === undefined || lead === undefined || lead < ADD_LEVEL
        ? []
        : [{ start, end, typed, replacement: other, lang: "ar", kind: "spelling", detail: "typo", score: lead, scoreKind: "margin", checker: "slips-bench" }],
    );
  }

  return { read, deepCheck };
}
