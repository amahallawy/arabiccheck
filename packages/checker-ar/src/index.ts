import type { Checker, Suggestion } from "@arabiccheck/core";
import {
  loadTinyfixAr,
  tokenize,
  type Change,
  type LoadOptions,
  type OnnxRuntime,
  type TinyfixAr,
  type WordJudgement,
} from "tinyfix-ar";
import { addressLead } from "./address.js";
import { batching, type Batching, type Session } from "./batch.js";
import {
  chooseInContext,
  contextInputs,
  readKinds,
  readScores,
  readShape,
  type Ask,
  type ContextChoice,
  type KindIds,
  type ModelShape,
} from "./context.js";
import { iVerbFix } from "./i-verbs.js";
import { INNA_CONTEXT, innaFix, THAT } from "./inna.js";
import { readMoreWords } from "./more-words.js";
import { sentences } from "./sentences.js";
import { createSlips, isSpellingVariant, type SlipsLevels, type SlipsModel } from "./slips.js";
import { contextCandidates, readWordList, spell, type WordList } from "./spell.js";
import { switchedWord } from "./switched.js";
import { theyVerbCandidates, theyVerbFix } from "./they-verbs.js";
import { chooseVariant, isVariantAsk, OTHER_WORD_LEAD, variantCandidates, variantFix } from "./variants.js";
import { readWordPiece } from "./wordpiece.js";

export type { SlipsLevels } from "./slips.js";

/** The checker and version behind every Arabic suggestion. Must match the installed tinyfix-ar. */
export const CHECKER_ID = "tinyfix-ar@1.0.0";
/**
 * The spelling pass for words the model doesn't know (AgDR-0010), with the model choosing among its candidates
 * in the sentence when it can't (AgDR-0014), the spelling variants both let through (AgDR-0041), "I" verbs without their
 * hamza (AgDR-0042), and the word list and model it reads.
 */
export const SPELLER_ID = `arabiccheck-spell@10+${CHECKER_ID}`;
/** The deep check (AgDR-0032): the typing-slips model, by the release that holds it, and the rules around it. */
export const DEEP_ID = "arabiccheck-slips@10+model-arabiccheck-slips-3";
/** The deep check's model, in its own folder. */
export const SLIPS_FILE = "slips-int8.onnx";
/** The word pieces the model reads, bert-mini-arabic's, in their own folder: another source and licence. */
export const PIECES_FILE = "vocab.txt";
/**
 * The words the vocabulary is missing (AgDR-0034), in their own folder: another source and licence. Not ".gz": a
 * web server sends such a file with `Content-Encoding: gzip`, and the browser would unpack it before the checker does.
 */
export const MORE_WORDS_FILE = "words.gzip";
/** The leads the typing-slips model suggests at, and drops a fast-check change at (chosen in AgDR-0036). */
export const SLIPS_LEVELS: SlipsLevels = { realWord: 3.5, nonWord: 1.25, person: 4, block: 2 };

/** Reads one file of the model's folder, such as "vocab.txt". */
export type ReadFile = (file: string) => Promise<Uint8Array>;

export interface ArabicCheckerOptions {
  /** Folder holding the exported bundle: model.onnx, vocab.txt, the lexicon tables, kinds.json, manifest.json. */
  readonly baseUrl: string | URL;
  /** Folder holding onnxruntime-web's .wasm files. */
  readonly wasmPaths?: string;
  /** Folder holding the deep check's model (SLIPS_FILE). Without it the checker has no deep check. */
  readonly deepBaseUrl?: string | URL;
  /** Folder holding the word pieces (PIECES_FILE). The deep check needs it. */
  readonly piecesBaseUrl?: string | URL;
  /** Folder holding the words the vocabulary is missing (MORE_WORDS_FILE). Without it the checker knows fewer words. */
  readonly moreWordsBaseUrl?: string | URL;
  /** Overrides SLIPS_LEVELS, for calibration. */
  readonly slipsLevels?: SlipsLevels;
}

export interface ArabicChecker extends Checker {
  /** Frees the model. The checker can't be used afterwards. */
  dispose(): Promise<void>;
}

/**
 * Turns tinyfix-ar's changes into suggestions. `fix()` decides what changes, since its
 * thresholds are calibrated for that; `judge()`'s entry for the same span adds:
 * - `kind`: "spelling" when the typed word is a known misspelling, else "real-word";
 * - `detail`: the edit kind ("hamza", "taa_marbuta", …), only when the judged best word
 *   is the replacement itself, so the label always describes the change shown.
 */
export function toSuggestions(changes: readonly Change[], judgements: readonly WordJudgement[]): Suggestion[] {
  const bySpan = new Map(judgements.map((j) => [`${j.start}:${j.end}`, j]));
  return changes.map((change): Suggestion => {
    const judged = bySpan.get(`${change.start}:${change.end}`);
    return {
      start: change.start,
      end: change.end,
      typed: change.typed,
      replacement: change.replacement,
      lang: "ar",
      kind: judged?.misspelled ? "spelling" : "real-word",
      ...(judged && judged.best === change.replacement ? { detail: judged.kind } : {}),
      score: change.margin,
      scoreKind: "margin",
      checker: CHECKER_ID,
    };
  });
}

/**
 * Spelling suggestions for the Arabic words in `text` that are outside the model's vocabulary and that the
 * model hasn't changed (`taken`), for a few it knows that hardly anyone means (AgDR-0041), and for "I" verbs without
 * their hamza (AgDR-0042). A word typed with diacritics, tatweel or presentation forms gets none: the replacement is
 * in normalized form and would drop the user's own marks.
 */
export function spellSuggestions(
  text: string,
  words: WordList,
  taken: readonly { readonly start: number; readonly end: number }[],
): Suggestion[] {
  const out: Suggestion[] = [];
  const { tokens } = tokenize(text);
  /** Up to `most` words before token `i`, the nearest first, as far as only spaces stand between them. */
  const wordsBefore = (i: number, most: number): string[] => {
    const before: string[] = [];
    for (let at = i; at > 0 && before.length < most; at--) {
      const [last, token] = [tokens[at - 1], tokens[at]];
      if (!last || !token || !/^[^\S\r\n]+$/.test(text.slice(last.end, token.start))) break;
      before.push(last.value);
    }
    return before;
  };
  /** The word after token `i`, if only spaces stand between them. */
  const wordAfter = (i: number): string | undefined => {
    const [token, next] = [tokens[i], tokens[i + 1]];
    return token && next && /^[^\S\r\n]+$/.test(text.slice(token.end, next.start)) ? next.value : undefined;
  };
  for (const [i, token] of tokens.entries()) {
    const typed = text.slice(token.start, token.end);
    if (typed !== token.value) continue;
    if (taken.some((t) => t.start < token.end && token.start < t.end)) continue;
    const fix =
      (THAT.test(token.value) ? innaFix(token.value, wordsBefore(i, INNA_CONTEXT), wordAfter(i), words) : undefined) ??
      iVerbFix(token.value, wordsBefore(i, 3), words) ??
      theyVerbFix(token.value, words) ??
      spell(token.value, words) ??
      variantFix(token.value, words);
    if (!fix || addressLead(token.value, fix.replacement, words) > 0) continue;
    out.push({
      start: token.start,
      end: token.end,
      typed,
      replacement: fix.replacement,
      lang: "ar",
      kind: "spelling",
      detail: fix.detail,
      score: fix.score,
      scoreKind: "rank",
      checker: SPELLER_ID,
    });
  }
  return out;
}

/** A word for the model to choose a correction for, and where it is in its sentence. */
export interface ContextAsk {
  readonly ask: Ask;
  readonly start: number;
  readonly end: number;
  readonly typed: string;
}

/**
 * The words of a sentence that the speller left alone but the model may correct in context (AgDR-0014). `found`
 * holds every suggestion already made for the sentence, the speller's included: those words are skipped, and the
 * words around each asked word are read with those fixes made. A word typed with diacritics or tatweel is skipped,
 * as the speller skips it. `seen` says how often the whole text uses a word (`documentWords`, AgDR-0015).
 */
export function contextAsks(
  text: string,
  words: WordList,
  found: readonly Suggestion[],
  seen: (word: string) => number = () => 0,
): ContextAsk[] {
  const { tokens } = tokenize(text);
  const values = tokens.map((token) => token.value);
  for (const s of found) {
    const i = tokens.findIndex((token) => token.start === s.start && token.end === s.end);
    const fixed = tokenize(s.replacement).tokens;
    if (i >= 0 && fixed.length === 1) values[i] = fixed[0]!.value;
  }
  const out: ContextAsk[] = [];
  tokens.forEach((token, position) => {
    const typed = text.slice(token.start, token.end);
    if (typed !== token.value) return;
    if (found.some((s) => s.start < token.end && token.start < s.end)) return;
    const candidates = [...variantCandidates(token.value, words), ...theyVerbCandidates(token.value, values[position - 1], values[position + 1], words), ...contextCandidates(token.value, words, seen)].filter(
      (c) => addressLead(token.value, c.word, words) === 0,
    );
    if (candidates.length === 0) return;
    out.push({ ask: { tokens: values, position, candidates }, start: token.start, end: token.end, typed });
  });
  return out;
}

/**
 * The words a text uses, written correctly, and how often (AgDR-0015): its listed words, leaving out any word the
 * check changes (`found[i]` holds the suggestions for `texts[i]`). Kept only for the check that asks for it.
 */
export function documentWords(
  texts: readonly string[],
  words: WordList,
  found: readonly (readonly Suggestion[])[],
): Map<string, number> {
  const used = new Map<string, number>();
  texts.forEach((text, part) => {
    for (const token of tokenize(text).tokens) {
      if (words.rank(token.value) === undefined) continue;
      if ((found[part] ?? []).some((s) => s.start < token.end && token.start < s.end)) continue;
      used.set(token.value, (used.get(token.value) ?? 0) + 1);
    }
  });
  return used;
}

/** The model's pick for an asked word, as a suggestion; its score is the pick's lead (AgDR-0014). */
export function contextSuggestion(asked: ContextAsk, choice: ContextChoice): Suggestion {
  return {
    start: asked.start,
    end: asked.end,
    typed: asked.typed,
    replacement: choice.replacement,
    lang: "ar",
    kind: "spelling",
    detail: choice.detail,
    score: choice.margin,
    scoreKind: "margin",
    checker: SPELLER_ID,
  };
}

/** Reads a file of the model's folder over HTTP, naming the file when it can't. */
function fetchFrom(baseUrl: string | URL): ReadFile {
  return async (file) => {
    const url = new URL(file, baseUrl);
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${file}: HTTP ${response.status} from ${url.href}`);
    return new Uint8Array(await response.arrayBuffer());
  };
}

/** Reads a file, naming it in any error. */
function named<T>(read: (file: string) => Promise<T>): (file: string) => Promise<T> {
  return async (name) => {
    try {
      return await read(name);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(message.includes(name) ? message : `${name}: ${message}`, { cause: error });
    }
  };
}

/** Reads the word list from the model's own vocab.txt and valid.u8 (AgDR-0010), and the words they lack (AgDR-0034). */
async function loadWordList(read: ReadFile, readMore: ReadFile | undefined): Promise<WordList> {
  const file = named(read);
  const more = readMore === undefined ? undefined : named(async (name) => readMoreWords(await readMore(name)))(MORE_WORDS_FILE);
  const [vocab, valid, isMore] = await Promise.all([file("vocab.txt"), file("valid.u8"), more]);
  return readWordList(new TextDecoder().decode(vocab), valid, isMore);
}

/** Reads the model's input shape and edit kinds from the bundle's manifest.json and kinds.json (AgDR-0014). */
async function loadModelInputs(read: ReadFile): Promise<{ shape: ModelShape; kinds: KindIds }> {
  const file = named(read);
  const [manifest, kinds] = await Promise.all([file("manifest.json"), file("kinds.json")]);
  const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
  return { shape: readShape(decode(manifest)), kinds: readKinds(decode(kinds)) };
}

/**
 * Constant folding would unpack the deep check's int8 weights to floats while the model loads, and a page never gets
 * WebAssembly memory back: 44 MB for a 14 MB model, to run it about 3% faster (AgDR-0038).
 */
const WITHOUT_FOLDING = { extra: { optimization: { disable_specified_optimizers: "ConstantFolding" } } };

/** onnxruntime-web, set up for this checker's sessions. */
interface WebRuntime {
  /** The runtime, for tensors. */
  readonly ort: OnnxRuntime;
  /** The runtime handed to tinyfix-ar, merging the model calls of a check's sentences (AgDR-0011). */
  readonly batch: Batching;
  /** Creates a session outside the merging, for the deep check's model (AgDR-0032). */
  createSession(model: Uint8Array): Promise<Session>;
}

/**
 * onnxruntime-web's WebAssembly build. Before each session is created, it is set up as tinyfix-ar's
 * own default is: one thread, unless the worker has fixed another count for every checker (AgDR-0011).
 */
async function webRuntime(wasmPaths: string | undefined): Promise<WebRuntime> {
  const ort = await import("onnxruntime-web/wasm");
  const setUp = (): void => {
    ort.env.wasm.numThreads = 1;
    if (wasmPaths !== undefined) ort.env.wasm.wasmPaths = wasmPaths;
  };
  return {
    ort,
    batch: batching(ort, setUp),
    createSession: (model) => {
      setUp();
      return ort.InferenceSession.create(model, WITHOUT_FOLDING);
    },
  };
}

/** How often a deep check waiting for its model looks whether a newer check wants the worker. */
export const STALE_POLL_MS = 50;

/**
 * `promise`'s value, or `undefined` as soon as `stale()` turns true while it is pending: a deep check waiting
 * for its model to load must not hold up a newer check (AgDR-0016).
 */
export async function unlessStale<T>(promise: Promise<T>, stale: () => boolean, pollMs = STALE_POLL_MS): Promise<T | undefined> {
  let settled = false;
  const watched = promise.finally(() => {
    settled = true;
  });
  watched.catch(() => undefined);
  while (!settled) {
    if (stale()) return undefined;
    await Promise.race([watched.then(() => undefined, () => undefined), new Promise((resolve) => setTimeout(resolve, pollMs))]);
  }
  if (stale()) return undefined;
  return watched;
}

async function loadDeepModel(runtime: WebRuntime, read: ReadFile, readPieces: ReadFile | undefined): Promise<SlipsModel> {
  if (readPieces === undefined) throw new Error("The deep check needs its word pieces: set piecesBaseUrl (AgDR-0032).");
  const [model, vocab] = await Promise.all([named(read)(SLIPS_FILE), named(readPieces)(PIECES_FILE)]);
  return { ort: runtime.ort, session: await runtime.createSession(model), wordPiece: readWordPiece(new TextDecoder().decode(vocab)) };
}

/**
 * Loads the Arabic checker: the model, and the spelling pass over the words it doesn't know.
 *
 * A check reads each sentence on its own, the way `npm run eval` does. All sentences are
 * checked at once, and their model calls are merged into one batch per round; checks run
 * one at a time (AgDR-0011). With `deepBaseUrl` it also loads the deep check's model (AgDR-0032). `load`, `read`,
 * `readDeep`, `readPieces` and `readMore` are replaceable for tests.
 */
export async function loadArabicChecker(
  options: ArabicCheckerOptions,
  load: (options: LoadOptions) => Promise<TinyfixAr> = loadTinyfixAr,
  read: ReadFile = fetchFrom(options.baseUrl),
  readDeep: ReadFile | undefined = options.deepBaseUrl === undefined ? undefined : fetchFrom(options.deepBaseUrl),
  readPieces: ReadFile | undefined = options.piecesBaseUrl === undefined ? undefined : fetchFrom(options.piecesBaseUrl),
  readMore: ReadFile | undefined = options.moreWordsBaseUrl === undefined ? undefined : fetchFrom(options.moreWordsBaseUrl),
): Promise<ArabicChecker> {
  const words = await loadWordList(read, readMore);
  const { shape, kinds } = await loadModelInputs(read);
  const runtime = await webRuntime(options.wasmPaths);
  const { batch } = runtime;
  const model = await load({ baseUrl: options.baseUrl, ort: batch.runtime });
  // Loads alongside the fast check; a failure shows only when a deep check asks for it.
  const deepModel = readDeep === undefined ? undefined : loadDeepModel(runtime, readDeep, readPieces);
  deepModel?.catch(() => undefined);
  const deepReady = deepModel?.then(() => undefined);
  deepReady?.catch(() => undefined);
  const checkSentence = async (sentence: string): Promise<Suggestion[]> => {
    const { changes } = await model.fix(sentence);
    const fixes = changes.length === 0 ? [] : toSuggestions(changes, await model.judge(sentence));
    return [...fixes, ...spellSuggestions(sentence, words, changes)];
  };

  const slips = createSlips({
    inDictionary: (word) => words.rank(word) !== undefined || words.isMore(word),
    levels: options.slipsLevels ?? SLIPS_LEVELS,
    id: DEEP_ID,
    leastLead: (typed, other) => addressLead(typed, other, words),
    yields: (fast, { replacement, score }) =>
      fast.checker === SPELLER_ID &&
      score >= OTHER_WORD_LEAD &&
      !isSpellingVariant(fast.replacement, replacement) &&
      spell(fast.typed, words) === undefined &&
      variantFix(fast.typed, words)?.replacement === fast.replacement,
    switched: (typed, current) => switchedWord(typed, words, current),
    // Without `inContext`: it picks among whole other words, and this only finishes a word already picked.
    again: (texts) => batch.together(texts.map((sentence) => () => checkSentence(sentence))),
  });
  /** What the fast check itself found, for each list `check` returned: that list may leave some of it out already. */
  const fastOf = new WeakMap<readonly Suggestion[], readonly Suggestion[]>();

  /**
   * The model's picks for the words the speller left alone, every sentence's in one call (AgDR-0014), preferring
   * words the text itself uses (AgDR-0015). The call is a group of its own, so it runs alone and the sentences' own
   * results are unchanged.
   */
  const inContext = async (texts: readonly string[], found: readonly Suggestion[][]): Promise<Suggestion[][]> => {
    const used = documentWords(texts, words, found);
    const seen = (word: string) => used.get(word) ?? 0;
    const asked = texts.flatMap((text, part) => contextAsks(text, words, found[part] ?? [], seen).map((a) => ({ ...a, part })));
    const out = texts.map((): Suggestion[] => []);
    if (asked.length === 0) return out;
    const session = batch.sessions.at(-1);
    if (!session) throw new Error("The Arabic model has no session to choose spelling fixes with.");
    const asks = asked.map((a) => a.ask);
    const inputs = contextInputs(asks, words, kinds, shape);
    const tensor = (data: BigInt64Array) => new batch.runtime.Tensor("int64", data, [inputs.rows, data.length / inputs.rows]);
    const feeds = { left: tensor(inputs.left), right: tensor(inputs.right), candidates: tensor(inputs.candidates), kinds: tensor(inputs.kinds) };
    const [outputs] = await batch.together([() => session.run(feeds)]);
    const scores = outputs?.["scores"]?.data;
    if (!(scores instanceof Float32Array)) throw new Error("The Arabic model didn't return float scores.");
    readScores(asks, scores, shape).forEach((scored, i) => {
      const a = asked[i]!;
      const choice = (isVariantAsk(a.typed, words) ? chooseVariant : chooseInContext)(a.ask.candidates, scored);
      if (choice) out[a.part]!.push(contextSuggestion(a, choice));
    });
    return out;
  };

  return {
    id: CHECKER_ID,
    lang: "ar",
    check: async (text) => {
      const parts = sentences(text);
      const texts = parts.map(({ start, end }) => text.slice(start, end));
      const found = await batch.together(texts.map((sentence) => () => checkSentence(sentence)));
      const chosen = await inContext(texts, found);
      const fast = found.flatMap((list, i) => {
        const offset = parts[i]?.start ?? 0;
        return [...list, ...(chosen[i] ?? [])].map((s) => ({ ...s, start: s.start + offset, end: s.end + offset }));
      });
      // An unchanged sentence keeps what the deep check last said of it, so its underlines don't blink (AgDR-0032).
      const list = slips.remembered(text, fast);
      fastOf.set(list, fast);
      return list;
    },
    ...(deepModel === undefined || deepReady === undefined
      ? {}
      : {
          deepReady,
          /**
           * The deep check (AgDR-0032): the typing-slips model reads the whole text once, adds to what the fast check
           * found and drops the changes it finds wrong (AgDR-0033). Then switched letters are put
           * right (AgDR-0039), and half-fixed words are finished (AgDR-0037).
           * What was remembered from an earlier deep check is decided again, so `found` should be the very list
           * `check` returned.
           */
          deepCheck: async (text: string, found: readonly Suggestion[], stale: () => boolean = () => false) => {
            const loaded = await unlessStale(deepModel, stale);
            if (loaded === undefined) return undefined;
            return slips.check(loaded, text, fastOf.get(found) ?? found.filter((s) => s.checker !== DEEP_ID), stale);
          },
        }),
    dispose: async () => {
      try {
        await model.dispose();
      } finally {
        const deep = await deepModel?.catch(() => undefined);
        await deep?.session.release();
      }
    },
  };
}
