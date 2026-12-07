// The settings in storage.local, validated on every read (design, "Settings, popup and options").
// Part B has the on/off switches; Parts G and H add `words` and `mode`.

export interface Settings {
  /** Checking on everywhere (spec Story 5 scenario 2). */
  readonly enabled: boolean;
  /** Host names where checking is off, normalized, such as "mail.example.com" (Story 5 scenario 1). */
  readonly disabledHosts: readonly string[];
}

export const DEFAULT_SETTINGS: Settings = { enabled: true, disabledHosts: [] };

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
  return { enabled, disabledHosts };
}

/** Whether boxes on a page with this host name are checked. A page without one (a local file) is off only when everything is. */
export function isCheckedOn(settings: Settings, host: string): boolean {
  if (!settings.enabled) return false;
  const name = normalizeHost(host);
  return name === undefined || !settings.disabledHosts.includes(name);
}
