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
import { deepRows, deepSuggestion, deepWords, leftAlone, propose, pseudoLogLikelihoods, type DeepThresholds, type DeepWord } from "./deep.js";
import { scoreRows } from "./mlm.js";
import { sentences } from "./sentences.js";
import { contextCandidates, readWordList, spell, type WordList } from "./spell.js";
import { readWordPiece, type WordPiece } from "./wordpiece.js";

// For the known-words list builder (training/known-words, AgDR-0017): the same rule the deep check asks by.
export { onKnownList, unknownCandidates } from "./deep.js";
export { readWordList, type WordList } from "./spell.js";

/** The checker and version behind every Arabic suggestion. Must match the installed tinyfix-ar. */
export const CHECKER_ID = "tinyfix-ar@1.0.0";
/**
 * The spelling pass for words the model doesn't know (AgDR-0010), with the model choosing among its candidates
 * in the sentence when it can't (AgDR-0014), and the word list and model it reads.
 */
export const SPELLER_ID = `arabiccheck-spell@2+${CHECKER_ID}`;
/**
 * The deep check (AgDR-0016): its rules, the masked LM they read at its pinned revision, and the known-words list
 * from the Arabic Wikipedia dump it was built from (AgDR-0017).
 */
export const DEEP_ID = "arabiccheck-deep@2+bert-mini-arabic@aa66a0d+arwiki-20261201";
/** The deep check's model files, in its own folder. */
export const DEEP_FILES = { model: "mlm-int8.onnx", vocab: "vocab.txt" } as const;
/** The known-words list (AgDR-0017), in its own folder: sorted UTF-8, one word per line. */
export const KNOWN_WORDS_FILE = "known-words.txt";
/**
 * The lowest score each deep rule suggests at (AgDR-0017), with the known-words list: 0 false alarms on every
 * Arabic set, on 195,000 words of Wikipedia text and on 40,000 held-out words. Every `dots` value from 10 to 12
 * gives 0 false alarms there. At `dots` 11.8 `npm run eval` adds only the one wrong fix the owner accepted
 * (والمفاهث → والمقاهي); at 11.5 it also made ثحب → يجب.
 */
export const DEEP_THRESHOLDS: DeepThresholds = { known: 9.7, dots: 11.8, clitic: 12 };

/** Reads one file of the model's folder, such as "vocab.txt". */
export type ReadFile = (file: string) => Promise<Uint8Array>;

export interface ArabicCheckerOptions {
  /** Folder holding the exported bundle: model.onnx, vocab.txt, the lexicon tables, kinds.json, manifest.json. */
  readonly baseUrl: string | URL;
  /** Folder holding onnxruntime-web's .wasm files. */
  readonly wasmPaths?: string;
  /** Folder holding the deep check's masked LM (DEEP_FILES). Without it the checker has no deep check. */
  readonly deepBaseUrl?: string | URL;
  /** Folder holding the known-words list (KNOWN_WORDS_FILE). The deep check needs it (AgDR-0017). */
  readonly knownWordsBaseUrl?: string | URL;
  /** Overrides DEEP_THRESHOLDS, for calibration. */
  readonly deepThresholds?: DeepThresholds;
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
 * model hasn't changed (`taken`). A word typed with diacritics, tatweel or presentation forms gets none:
 * the replacement is in normalized form and would drop the user's own marks.
 */
export function spellSuggestions(
  text: string,
  words: WordList,
  taken: readonly { readonly start: number; readonly end: number }[],
): Suggestion[] {
  const out: Suggestion[] = [];
  for (const token of tokenize(text).tokens) {
    const typed = text.slice(token.start, token.end);
    if (typed !== token.value) continue;
    if (taken.some((t) => t.start < token.end && token.start < t.end)) continue;
    const fix = spell(token.value, words);
    if (!fix) continue;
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
    const candidates = contextCandidates(token.value, words, seen);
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
function named(read: ReadFile): ReadFile {
  return async (name) => {
    try {
      return await read(name);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(message.includes(name) ? message : `${name}: ${message}`, { cause: error });
    }
  };
}

/** Reads the word list from the model's own vocab.txt and valid.u8 (AgDR-0010). */
async function loadWordList(read: ReadFile): Promise<WordList> {
  const file = named(read);
  const [vocab, valid] = await Promise.all([file("vocab.txt"), file("valid.u8")]);
  return readWordList(new TextDecoder().decode(vocab), valid);
}

/** Reads the model's input shape and edit kinds from the bundle's manifest.json and kinds.json (AgDR-0014). */
async function loadModelInputs(read: ReadFile): Promise<{ shape: ModelShape; kinds: KindIds }> {
  const file = named(read);
  const [manifest, kinds] = await Promise.all([file("manifest.json"), file("kinds.json")]);
  const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
  return { shape: readShape(decode(manifest)), kinds: readKinds(decode(kinds)) };
}

/** onnxruntime-web, set up for this checker's sessions. */
interface WebRuntime {
  /** The runtime, for tensors. */
  readonly ort: OnnxRuntime;
  /** The runtime handed to tinyfix-ar, merging the model calls of a check's sentences (AgDR-0011). */
  readonly batch: Batching;
  /** Creates a session outside the merging, for the deep check's masked LM (AgDR-0016). */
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
      return ort.InferenceSession.create(model);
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

/** The deep check's masked LM and its tokenizer (AgDR-0016), and the words it leaves alone (AgDR-0017). */
interface DeepModel {
  readonly session: Session;
  readonly wordPiece: WordPiece;
  readonly knownWords: ReadonlySet<string>;
}

/** Reads the known-words list: one word per line. */
export function readKnownWords(text: string): Set<string> {
  return new Set(text.split(/\r?\n/).filter((line) => line !== ""));
}

async function loadDeepModel(runtime: WebRuntime, read: ReadFile, readKnown: ReadFile | undefined): Promise<DeepModel> {
  // Without the list the deep check's thresholds would make false alarms on names (AgDR-0017), so it fails instead.
  if (readKnown === undefined) throw new Error("The deep check needs the known-words list: set knownWordsBaseUrl (AgDR-0017).");
  const file = named(read);
  const [model, vocab, known] = await Promise.all([file(DEEP_FILES.model), file(DEEP_FILES.vocab), named(readKnown)(KNOWN_WORDS_FILE)]);
  const decoder = new TextDecoder();
  const wordPiece = readWordPiece(decoder.decode(vocab));
  return { session: await runtime.createSession(model), wordPiece, knownWords: readKnownWords(decoder.decode(known)) };
}

/**
 * Loads the Arabic checker: the model, and the spelling pass over the words it doesn't know.
 *
 * A check reads each sentence on its own, the way `npm run eval` does. All sentences are
 * checked at once, and their model calls are merged into one batch per round; checks run
 * one at a time (AgDR-0011). With `deepBaseUrl` it also loads the deep check's model (AgDR-0016), and with
 * `knownWordsBaseUrl` its known-words list (AgDR-0017). `load`, `read`, `readDeep` and `readKnown` are replaceable
 * for tests.
 */
export async function loadArabicChecker(
  options: ArabicCheckerOptions,
  load: (options: LoadOptions) => Promise<TinyfixAr> = loadTinyfixAr,
  read: ReadFile = fetchFrom(options.baseUrl),
  readDeep: ReadFile | undefined = options.deepBaseUrl === undefined ? undefined : fetchFrom(options.deepBaseUrl),
  readKnown: ReadFile | undefined = options.knownWordsBaseUrl === undefined ? undefined : fetchFrom(options.knownWordsBaseUrl),
): Promise<ArabicChecker> {
  const words = await loadWordList(read);
  const { shape, kinds } = await loadModelInputs(read);
  const runtime = await webRuntime(options.wasmPaths);
  const { ort, batch } = runtime;
  const model = await load({ baseUrl: options.baseUrl, ort: batch.runtime });
  // Loads alongside the fast check; a failure shows only when a deep check asks for it.
  const deepModel = readDeep === undefined ? undefined : loadDeepModel(runtime, readDeep, readKnown);
  deepModel?.catch(() => undefined);
  const deepReady = deepModel?.then(() => undefined);
  deepReady?.catch(() => undefined);
  const thresholds = options.deepThresholds ?? DEEP_THRESHOLDS;

  const checkSentence = async (sentence: string): Promise<Suggestion[]> => {
    const { changes } = await model.fix(sentence);
    const fixes = changes.length === 0 ? [] : toSuggestions(changes, await model.judge(sentence));
    return [...fixes, ...spellSuggestions(sentence, words, changes)];
  };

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
      const choice = chooseInContext(a.ask.candidates, scored);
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
      return found
        .flatMap((list, i) => {
          const offset = parts[i]?.start ?? 0;
          return [...list, ...(chosen[i] ?? [])].map((s) => ({ ...s, start: s.start + offset, end: s.end + offset }));
        })
        .sort((a, b) => a.start - b.start);
    },
    ...(deepModel === undefined || deepReady === undefined
      ? {}
      : {
          deepReady,
          /**
           * The deep check (AgDR-0016): each sentence as the fast check reads it, its words the fast check left
           * alone (`found`), scored by the masked LM. tinyfix-ar judges every sentence first, for the known words.
           */
          deepCheck: async (text: string, found: readonly Suggestion[], stale: () => boolean = () => false) => {
            const loaded = await unlessStale(deepModel, stale);
            if (loaded === undefined) return undefined;
            const { session, wordPiece, knownWords } = loaded;
            const knownList = (word: string): boolean => knownWords.has(word);
            const parts = sentences(text);
            const texts = parts.map(({ start, end }) => text.slice(start, end));
            // One group, as in the fast check: the model scales its activations per batch, and the deep
            // thresholds were calibrated on whole-check batches. It costs about one fast check.
            const judged = await batch.together(texts.map((sentence) => () => model.judge(sentence)));
            if (stale()) return undefined;
            const asked: { readonly word: DeepWord; readonly offset: number }[] = [];
            const rows = texts.flatMap((sentence, p) => {
              const { start: offset, end } = parts[p]!;
              const taken = found
                .filter((s) => s.start < end && offset < s.end)
                .map((s) => ({ start: s.start - offset, end: s.end - offset }));
              const here = deepWords(sentence, words, judged[p] ?? [], taken);
              const base = asked.length;
              for (const word of here) asked.push({ word, offset });
              return deepRows(sentence, here, wordPiece).map((row) => ({ ...row, word: row.word + base }));
            });
            if (rows.length === 0) return [];
            const logprobs = await scoreRows(ort, session, rows, stale);
            if (logprobs === undefined) return undefined;
            const scores = pseudoLogLikelihoods(asked.map((a) => a.word), rows, logprobs);
            const out: Suggestion[] = [];
            asked.forEach(({ word, offset }, i) => {
              if (leftAlone(word, knownList)) return;
              const proposal = propose(word, scores[i]!);
              if (!proposal || !(proposal.score >= thresholds[word.rule])) return;
              const s = deepSuggestion(word, proposal, DEEP_ID);
              out.push({ ...s, start: s.start + offset, end: s.end + offset });
            });
            return out.sort((a, b) => a.start - b.start);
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
