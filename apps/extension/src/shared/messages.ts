// Messages between the extension's parts over runtime / tabs messaging and the "check" ports
// (AgDR-0018, AgDR-0023).
import type { DeepResultMessage, ResultMessage, StatusMessage } from "@arabiccheck/worker";

/** Popup → a tab's content script: are you there? No answer means a page extensions can't run on (design, Popup). */
export interface PingMessage {
  readonly type: "ping";
}

/** Content script → popup: the answer to a ping, with the frame's host name (empty for a page without one). */
export interface PongMessage {
  readonly type: "pong";
  readonly host: string;
}

/**
 * Content script → background, before connecting: make sure the checker host exists (AgDR-0018). Chrome / Edge's
 * service worker creates the offscreen document if there is none; Firefox's event page is the host.
 */
export interface EnsureHostMessage {
  readonly type: "ensure-host";
}

/** Background → content script: the answer to `ensure-host`. */
export type EnsureHostReply = { readonly type: "host-ready" } | { readonly type: "host-error"; readonly message: string };

/** Content script or options page → background: always ignore this word, everywhere (spec FR-009, AgDR-0025). */
export interface AddWordMessage {
  readonly type: "add-word";
  readonly word: string;
}

/** Options page → background: take this word off the word list, so it is flagged again (AgDR-0027). */
export interface RemoveWordMessage {
  readonly type: "remove-word";
  readonly word: string;
}

/** Popup → background: checking on or off everywhere (spec Story 5 scenario 2). */
export interface SetEnabledMessage {
  readonly type: "set-enabled";
  readonly enabled: boolean;
}

/** Popup → background: checking on or off for one host name (spec Story 5 scenario 1). */
export interface SetSiteMessage {
  readonly type: "set-site";
  readonly host: string;
  readonly enabled: boolean;
}

/** Options page → background: strict MSA or relaxed (spec Story 6, AgDR-0028). */
export interface SetModeMessage {
  readonly type: "set-mode";
  readonly mode: "strict" | "relaxed";
}

/** A change to the settings, applied by the background in one queue (AgDR-0027). */
export type SettingsWrite = AddWordMessage | RemoveWordMessage | SetEnabledMessage | SetSiteMessage | SetModeMessage;

/** Background → writer: whether the write changed the stored settings. */
export interface SettingsWriteReply {
  readonly changed: boolean;
}

/**
 * Background → every frame of a tab: the writer pressed the `open-card` shortcut. The frame whose document has focus
 * opens the card for the suggestion at the caret (AgDR-0025).
 */
export interface OpenCardMessage {
  readonly type: "open-card";
}

/** Popup → checker host: each language's status. Before the host exists nothing answers. */
export interface StatusRequest {
  readonly type: "status";
}

/** Checker host → popup: the answer to `status`. */
export interface StatusReply {
  readonly type: "status";
  /** False until the first check started the checkers. */
  readonly started: boolean;
  /** Each language's last status, and its deep check's when its files failed. */
  readonly statuses: readonly StatusMessage[];
  /** How many checks the host has received since it started: a count only, never their text (AgDR-0024). */
  readonly checks: number;
}

/** The name of the port a content script opens to the checker host. */
export const CHECK_PORT = "check";

/** Content script → host on the port: check this field's text. `version` increases per field. */
export interface PortCheck {
  readonly type: "check";
  /** The field's id within its content script. */
  readonly field: string;
  readonly version: number;
  readonly text: string;
  readonly ignored?: readonly string[];
  /** The long-text sweep (Part D): served after every field's foreground work. */
  readonly background?: boolean;
  /** The relaxed setting (AgDR-0028); left out for strict MSA. */
  readonly mode?: "relaxed";
}

/** Content script → host on the port, every 20 s while a supported field in a visible tab has focus (AgDR-0018). */
export interface KeepAlive {
  readonly type: "keep-alive";
}

export type ToHost = PortCheck | KeepAlive;

/** Host → content script on the port: a check's answer, for `field` instead of the worker's session. */
export type PortResult =
  | (Omit<ResultMessage, "session"> & { readonly field: string; readonly background?: boolean })
  | (Omit<DeepResultMessage, "session"> & { readonly field: string; readonly background?: boolean });

/**
 * Host → content script on the port, first thing after it connects: the tab's top-level host name, from the port's
 * sender, so a frame on another origin knows which site it is on (design, Frames; AgDR-0024). Empty for a page with
 * no host name, such as a file.
 */
export interface SiteMessage {
  readonly type: "site";
  readonly host: string;
}

/**
 * Host → content script on the port: the checker stopped, so checks in flight won't be answered (AgDR-0024). The
 * next check starts a new one; until then nothing waits for a lost answer.
 */
export interface ChecksLostMessage {
  readonly type: "checks-lost";
}

/** Host → content script on the port: an answer, a status (sent as it changes and replayed on connect), the site, or lost checks. */
export type FromHost = PortResult | StatusMessage | SiteMessage | ChecksLostMessage;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;
const typeOf = (value: unknown): unknown => (isObject(value) ? value["type"] : undefined);

export function isPing(value: unknown): value is PingMessage {
  return typeOf(value) === "ping";
}

export function isEnsureHost(value: unknown): value is EnsureHostMessage {
  return typeOf(value) === "ensure-host";
}

export function isPong(value: unknown): value is PongMessage {
  return typeOf(value) === "pong" && typeof (value as Record<string, unknown>)["host"] === "string";
}

/** True for a well-formed settings write; anything else is ignored. */
export function isSettingsWrite(value: unknown): value is SettingsWrite {
  if (!isObject(value)) return false;
  switch (value["type"]) {
    case "add-word":
    case "remove-word":
      return typeof value["word"] === "string";
    case "set-enabled":
      return typeof value["enabled"] === "boolean";
    case "set-site":
      return typeof value["host"] === "string" && typeof value["enabled"] === "boolean";
    case "set-mode":
      return value["mode"] === "strict" || value["mode"] === "relaxed";
    default:
      return false;
  }
}

/** True for the background's answer to a settings write. */
export function isSettingsWriteReply(value: unknown): value is SettingsWriteReply {
  return isObject(value) && typeof value["changed"] === "boolean";
}

/** True for the checker host's answer to `status`. */
export function isStatusReply(value: unknown): value is StatusReply {
  return (
    typeOf(value) === "status" &&
    typeof (value as Record<string, unknown>)["started"] === "boolean" &&
    Array.isArray((value as Record<string, unknown>)["statuses"])
  );
}

export function isOpenCard(value: unknown): value is OpenCardMessage {
  return typeOf(value) === "open-card";
}

export function isStatusRequest(value: unknown): value is StatusRequest {
  return typeOf(value) === "status";
}

/** True for a well-formed message from a content script on the port; anything else is ignored. */
export function isToHost(value: unknown): value is ToHost {
  if (!isObject(value)) return false;
  if (value["type"] === "keep-alive") return true;
  return (
    value["type"] === "check" &&
    typeof value["field"] === "string" &&
    Number.isFinite(value["version"]) &&
    typeof value["text"] === "string" &&
    (value["ignored"] === undefined || (Array.isArray(value["ignored"]) && value["ignored"].every((w) => typeof w === "string"))) &&
    (value["background"] === undefined || typeof value["background"] === "boolean") &&
    (value["mode"] === undefined || value["mode"] === "relaxed")
  );
}

/** True for a message the host sends on the port: a status, an answer for a field, the site, or lost checks. */
export function isFromHost(value: unknown): value is FromHost {
  if (!isObject(value)) return false;
  switch (value["type"]) {
    case "ready":
    case "load-error":
      return (value["lang"] === "ar" || value["lang"] === "en") && (value["type"] === "ready" || typeof value["message"] === "string");
    case "result":
    case "deep-result":
      return typeof value["field"] === "string" && Number.isFinite(value["version"]) && Array.isArray(value["suggestions"]);
    case "site":
      return typeof value["host"] === "string";
    case "checks-lost":
      return true;
    default:
      return false;
  }
}

/** True for `ensure-host`'s reply. */
export function isEnsureHostReply(value: unknown): value is EnsureHostReply {
  if (!isObject(value)) return false;
  return value["type"] === "host-ready" || (value["type"] === "host-error" && typeof value["message"] === "string");
}
