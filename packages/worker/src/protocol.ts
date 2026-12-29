import type { Lang, Suggestion } from "@arabiccheck/core";

/** Page → worker, once, first: where the models and the runtime are. */
export interface InitMessage {
  readonly type: "init";
  /** Folder URL per language, such as "/models/en/". Relative URLs resolve against the worker's location. */
  readonly models: Readonly<Record<Lang, string>>;
  /** Folder holding onnxruntime-web's .wasm files, such as "/ort/". */
  readonly wasmPaths?: string;
  /** Folder per language holding its deep check's model (AgDR-0032), such as "/models/ar-slips/". */
  readonly deepModels?: Readonly<Partial<Record<Lang, string>>>;
  /** Folder per language holding the word pieces its deep check's model reads (AgDR-0032), such as "/models/ar-pieces/". */
  readonly wordPieces?: Readonly<Partial<Record<Lang, string>>>;
  /** Folder per language holding the words its checker's own list is missing (AgDR-0034), such as "/models/ar-words/". */
  readonly moreWords?: Readonly<Partial<Record<Lang, string>>>;
}

/** Page → worker: check this text. `version` increases with every request. */
export interface CheckMessage {
  readonly type: "check";
  readonly version: number;
  readonly text: string;
  /** Typed words the user chose to ignore this session. */
  readonly ignored?: readonly string[];
  /**
   * Whose check this is (AgDR-0018): versions are compared within a session only, so one field's newer
   * check never makes another field's stale. Without one, the check is in the page's single session ("").
   */
  readonly session?: string;
  /** Long-text sweep work, served only while no foreground check waits (AgDR-0018). */
  readonly background?: boolean;
  /**
   * "relaxed" drops suggestions that change nothing but forms on the relaxed list (spec Story 6, AgDR-0028). Left out,
   * or "strict", every suggestion is kept, as in M0.
   */
  readonly mode?: Mode;
}

/** Strict MSA (the default) or relaxed (spec Story 6). */
export type Mode = "strict" | "relaxed";

/** Host → worker: a session ended (its port disconnected). Its queued work and its latest version are dropped. */
export interface CloseMessage {
  readonly type: "close";
  readonly session: string;
}

export type ToWorker = InitMessage | CheckMessage | CloseMessage;

/** Worker → page: a language's checker loaded. */
export interface ReadyMessage {
  readonly type: "ready";
  readonly lang: Lang;
  readonly loadMs: number;
}

/** Worker → page: a language's checker failed to load; that language is not checked. */
export interface LoadErrorMessage {
  readonly type: "load-error";
  readonly lang: Lang;
  /** "deep" when only the deep check's files failed: the fast check of `lang` still works (AgDR-0023, FR-016). */
  readonly part?: "deep";
  /** The file that failed, when the error names one. */
  readonly file?: string;
  readonly message: string;
}

/** Worker → page: the suggestions for one check request. */
export interface ResultMessage {
  readonly type: "result";
  readonly version: number;
  /** The check's session, when it had one. */
  readonly session?: string;
  /** Merged across languages, sorted by start, in the original text's UTF-16 offsets. */
  readonly suggestions: readonly Suggestion[];
  readonly timings: { readonly totalMs: number; readonly byLang: Readonly<Partial<Record<Lang, number>>> };
  /** Languages whose check failed for this text; the other language's suggestions are still included. */
  readonly errors: readonly { readonly lang: Lang; readonly message: string }[];
  /** A deep check of this text runs next, and `deep-result` follows unless a newer check overtakes it. */
  readonly deepPending?: boolean;
}

/**
 * Worker → page, after `result` for the same version (AgDR-0016): every suggestion once the deep check has
 * finished, the fast check's included, merged. Not sent when a newer check overtook it.
 */
export interface DeepResultMessage {
  readonly type: "deep-result";
  readonly version: number;
  /** The check's session, when it had one. */
  readonly session?: string;
  readonly suggestions: readonly Suggestion[];
  readonly timings: { readonly totalMs: number; readonly byLang: Readonly<Partial<Record<Lang, number>>> };
  /** Languages whose deep check failed; their fast suggestions are still included. */
  readonly errors: readonly { readonly lang: Lang; readonly message: string }[];
}

export type FromWorker = ReadyMessage | LoadErrorMessage | ResultMessage | DeepResultMessage;
export type StatusMessage = ReadyMessage | LoadErrorMessage;

/** What both ends need of a Worker, a worker's global scope or a MessagePort. */
export interface MessageTarget {
  postMessage(message: unknown): void;
  /**
   * "message" carries protocol data. A Worker also fires "error" when its script fails or
   * crashes, and "messageerror" when a message can't be deserialised; a MessagePort fires
   * only "message" and "messageerror".
   */
  addEventListener(
    type: "message" | "error" | "messageerror",
    listener: (event: { readonly data?: unknown; readonly message?: unknown }) => void,
  ): void;
}

type JsonObject = Record<string, unknown>;

const isObject = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isLang = (value: unknown): value is Lang => value === "ar" || value === "en";
const isOptionalString = (value: unknown): boolean => value === undefined || typeof value === "string";
const isStringArray = (value: unknown): boolean =>
  Array.isArray(value) && value.every((item) => typeof item === "string");

/** An optional folder URL per language, as in `deepModels`, `wordPieces` and `moreWords`. */
const isLangFolders = (value: unknown): boolean =>
  value === undefined ||
  (isObject(value) && Object.entries(value).every(([lang, url]) => isLang(lang) && typeof url === "string"));

/** True for a well-formed `init`, `check` or `close` message; anything else is ignored by the worker. */
export function isToWorker(value: unknown): value is ToWorker {
  if (!isObject(value)) return false;
  if (value["type"] === "init") {
    const models = value["models"];
    return (
      isObject(models) &&
      typeof models["ar"] === "string" &&
      typeof models["en"] === "string" &&
      isOptionalString(value["wasmPaths"]) &&
      isLangFolders(value["deepModels"]) &&
      isLangFolders(value["wordPieces"]) &&
      isLangFolders(value["moreWords"])
    );
  }
  if (value["type"] === "check") {
    return (
      Number.isFinite(value["version"]) &&
      typeof value["text"] === "string" &&
      (value["ignored"] === undefined || isStringArray(value["ignored"])) &&
      isOptionalString(value["session"]) &&
      (value["background"] === undefined || typeof value["background"] === "boolean") &&
      (value["mode"] === undefined || value["mode"] === "strict" || value["mode"] === "relaxed")
    );
  }
  if (value["type"] === "close") return typeof value["session"] === "string";
  return false;
}

/** True for a well-formed message from the worker; anything else is ignored by the client. */
export function isFromWorker(value: unknown): value is FromWorker {
  if (!isObject(value)) return false;
  switch (value["type"]) {
    case "ready":
      return isLang(value["lang"]) && typeof value["loadMs"] === "number";
    case "load-error":
      return (
        isLang(value["lang"]) &&
        typeof value["message"] === "string" &&
        isOptionalString(value["file"]) &&
        (value["part"] === undefined || value["part"] === "deep")
      );
    case "result":
    case "deep-result":
      return (
        Number.isFinite(value["version"]) &&
        Array.isArray(value["suggestions"]) &&
        isObject(value["timings"]) &&
        Array.isArray(value["errors"]) &&
        isOptionalString(value["session"])
      );
    default:
      return false;
  }
}
