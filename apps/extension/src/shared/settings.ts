// The settings in storage.local, validated on every read (design, "Settings, popup and options").
// Part B has the on/off switches, Part E the word list (AgDR-0025), Part G their writes (AgDR-0027), Part H `mode`
// (AgDR-0028).

/** Strict MSA suggests every correction; relaxed leaves alone the forms on the owner's list (spec Story 6). */
export type Mode = "strict" | "relaxed";

export interface Settings {
  /** Checking on everywhere (spec Story 5 scenario 2). */
  readonly enabled: boolean;
  /** Host names where checking is off, normalized, such as "mail.example.com" (Story 5 scenario 1). */
  readonly disabledHosts: readonly string[];
  /** Words the writer chose to always ignore, exactly as typed, oldest first (spec FR-009, AgDR-0025). */
  readonly words: readonly string[];
  /** Strict MSA (the default) or relaxed (spec Story 6, FR-011; AgDR-0028). */
  readonly mode: Mode;
}

export const DEFAULT_SETTINGS: Settings = { enabled: true, disabledHosts: [], words: [], mode: "strict" };

export const isMode = (value: unknown): value is Mode => value === "strict" || value === "relaxed";

/** The longest word the list takes, in UTF-16 code units. */
export const MAX_WORD_LENGTH = 64;
/** The most words the list holds; once full, no more are added. */
export const MAX_WORDS = 5000;

/** Whether a string can go on the word list: 1 to 64 code units, no line break or other control character. */
export function isListWord(word: unknown): word is string {
  return typeof word === "string" && word.length > 0 && word.length <= MAX_WORD_LENGTH && !/\p{Cc}/u.test(word);
}

/** The list with `word` added, or undefined when it is already there, isn't a word, or the list is full. */
export function addWord(words: readonly string[], word: string): readonly string[] | undefined {
  if (!isListWord(word) || words.includes(word) || words.length >= MAX_WORDS) return undefined;
  return [...words, word];
}

/** The list without `word`, or undefined when it isn't there. */
export function removeWord(words: readonly string[], word: string): readonly string[] | undefined {
  return words.includes(word) ? words.filter((listed) => listed !== word) : undefined;
}

/**
 * The off-list with `host` switched on (removed) or off (added), or undefined when it is already so or `host` can't
 * be a host name.
 */
export function withSite(disabledHosts: readonly string[], host: string, on: boolean): readonly string[] | undefined {
  const name = normalizeHost(host);
  if (name === undefined || disabledHosts.includes(name) !== on) return undefined;
  return on ? disabledHosts.filter((listed) => listed !== name) : [...disabledHosts, name];
}

// Letters, digits and hyphens, plus `_`, which DNS allows and some sites' host names use.
const LABEL = /^[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?$/;
const IPV6 = /^\[[0-9a-f:.]+\]$/;

/** A page's host name lowercased without a trailing dot, or undefined if it can't be one. */
export function normalizeHost(host: string): string | undefined {
  const lower = host.toLowerCase();
  const name = lower.endsWith(".") ? lower.slice(0, -1) : lower;
  if (IPV6.test(name)) return name;
  if (name.length === 0 || name.length > 253) return undefined;
  return name.split(".").every((label) => LABEL.test(label)) ? name : undefined;
}

/**
 * The settings from storage.local's contents. Each value that is missing or invalid gets
 * its default, so one bad value never resets the others; unknown keys are ignored.
 */
export function parseSettings(stored: unknown): Settings {
  const raw = typeof stored === "object" && stored !== null && !Array.isArray(stored) ? (stored as Record<string, unknown>) : {};
  const enabled = typeof raw["enabled"] === "boolean" ? raw["enabled"] : DEFAULT_SETTINGS.enabled;
  const hosts = Array.isArray(raw["disabledHosts"]) ? raw["disabledHosts"] : DEFAULT_SETTINGS.disabledHosts;
  const disabledHosts = [
    ...new Set(hosts.flatMap((host) => (typeof host === "string" ? (normalizeHost(host) ?? []) : []))),
  ];
  const listed = Array.isArray(raw["words"]) ? raw["words"] : DEFAULT_SETTINGS.words;
  const words = [...new Set(listed.filter(isListWord))].slice(0, MAX_WORDS);
  const mode = isMode(raw["mode"]) ? raw["mode"] : DEFAULT_SETTINGS.mode;
  return { enabled, disabledHosts, words, mode };
}

/** Whether boxes on a page with this host name are checked. A page without one (a local file) is off only when everything is. */
export function isCheckedOn(settings: Settings, host: string): boolean {
  if (!settings.enabled) return false;
  const name = normalizeHost(host);
  return name === undefined || !settings.disabledHosts.includes(name);
}
