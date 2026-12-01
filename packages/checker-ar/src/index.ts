import type { Checker, Suggestion } from "@arabiccheck/core";
import {
  loadTinyfixAr,
  tokenize,
  type Change,
  type LoadOptions,
  type TinyfixAr,
  type WordJudgement,
} from "tinyfix-ar";
import { readWordList, spell, type WordList } from "./spell.js";

/** The checker and version behind every Arabic suggestion. Must match the installed tinyfix-ar. */
export const CHECKER_ID = "tinyfix-ar@1.0.0";
/** The spelling pass for words the model doesn't know (AgDR-0010), and the word list it reads. */
export const SPELLER_ID = `arabiccheck-spell@1+${CHECKER_ID}`;

/** Reads one file of the model's folder, such as "vocab.txt". */
export type ReadFile = (file: string) => Promise<Uint8Array>;

export interface ArabicCheckerOptions {
  /** Folder holding the exported bundle: model.onnx, vocab.txt, the lexicon tables, kinds.json, manifest.json. */
  readonly baseUrl: string | URL;
  /** Folder holding onnxruntime-web's .wasm files. */
  readonly wasmPaths?: string;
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

/** Reads a file of the model's folder over HTTP, naming the file when it can't. */
function fetchFrom(baseUrl: string | URL): ReadFile {
  return async (file) => {
    const url = new URL(file, baseUrl);
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${file}: HTTP ${response.status} from ${url.href}`);
    return new Uint8Array(await response.arrayBuffer());
  };
}

/** Reads the word list from the model's own vocab.txt and valid.u8 (AgDR-0010). */
async function loadWordList(read: ReadFile): Promise<WordList> {
  const file = async (name: string) => {
    try {
      return await read(name);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(message.includes(name) ? message : `${name}: ${message}`, { cause: error });
    }
  };
  const [vocab, valid] = await Promise.all([file("vocab.txt"), file("valid.u8")]);
  return readWordList(new TextDecoder().decode(vocab), valid);
}

/**
 * Loads the Arabic checker: the model, and the spelling pass over the words it doesn't know.
 * `fix()` and `judge()` run one after the other, never at once, on the one ONNX session.
 * `load` and `read` are replaceable for tests.
 */
export async function loadArabicChecker(
  options: ArabicCheckerOptions,
  load: (options: LoadOptions) => Promise<TinyfixAr> = loadTinyfixAr,
  read: ReadFile = fetchFrom(options.baseUrl),
): Promise<ArabicChecker> {
  const words = await loadWordList(read);
  const model = await load({
    baseUrl: options.baseUrl,
    ...(options.wasmPaths === undefined ? {} : { wasmPaths: options.wasmPaths }),
  });
  return {
    id: CHECKER_ID,
    lang: "ar",
    check: async (text) => {
      const { changes } = await model.fix(text);
      const fixes = changes.length === 0 ? [] : toSuggestions(changes, await model.judge(text));
      return [...fixes, ...spellSuggestions(text, words, changes)].sort((a, b) => a.start - b.start);
    },
    dispose: () => model.dispose(),
  };
}
