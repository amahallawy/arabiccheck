// What the toolbar popup shows (AgDR-0027), from what it found out: the page's answer to a ping, the settings, site
// access and the checker host's status. Pure: popup.ts gathers the facts, draws the view and sends the writes. Text is
// given as message names from _locales, with their substitutions.
import type { StatusMessage } from "@arabiccheck/worker";
import type { StatusReply } from "../shared/messages.ts";
import type { Settings } from "../shared/settings.ts";

export interface PopupFacts {
  /** The active tab's top frame answered the ping, with its host name ("" for a page without one); else undefined. */
  readonly page: { readonly host: string } | undefined;
  readonly settings: Settings;
  /** The browser lets the extension run on every site. */
  readonly access: boolean;
  /** The checker host's answer; undefined when nothing answered, before any check started it. */
  readonly status: StatusReply | undefined;
}

/** A message from _locales and its substitutions: plain text, or another message by name (a language's name). */
export interface Text {
  readonly name: string;
  readonly substitutions?: readonly (string | { readonly message: string })[];
}

export interface PopupView {
  /** One line about this page. */
  readonly state: Text;
  /** The button that asks for access to every site, when the browser withholds it (it may still grant this one). */
  readonly askAccess: boolean;
  /** The switch for this page's site, on a page with a host name whose content script answered. */
  readonly site: { readonly host: string; readonly label: Text; readonly on: boolean; readonly enabled: boolean } | undefined;
  /** The switch for everywhere. */
  readonly everywhere: boolean;
  /** The checkers' state: one line before they start, else one per language and one per failed deep check. */
  readonly checkers: readonly Text[];
}

const LANGS = [
  { lang: "ar", name: { message: "popupArabic" } },
  { lang: "en", name: { message: "popupEnglish" } },
] as const;

/** A host name kept apart from the sentence around it, so an Arabic line doesn't reorder it (FR-013). */
const isolate = (text: string): string => `⁨${text}⁩`;

function checkersOf(status: StatusReply | undefined): readonly Text[] {
  if (status === undefined || !status.started) return [{ name: "popupNotStarted" }];
  const find = (lang: string, deep: boolean): StatusMessage | undefined =>
    status.statuses.find((s) => s.lang === lang && (s.type === "load-error" && s.part === "deep") === deep);
  const lines: Text[] = [];
  for (const { lang, name } of LANGS) {
    const fast = find(lang, false);
    if (fast?.type === "ready") lines.push({ name: "popupReady", substitutions: [name] });
    else if (fast?.type === "load-error") lines.push({ name: "popupFailed", substitutions: [name, fast.message] });
    else lines.push({ name: "popupLoading", substitutions: [name] });
    const deep = find(lang, true);
    if (deep?.type === "load-error") lines.push({ name: "popupDeepFailed", substitutions: [name, deep.message] });
  }
  return lines;
}

/** The popup's view of the facts. */
export function popupView(facts: PopupFacts): PopupView {
  const { page, settings, access } = facts;
  const host = page?.host ?? "";
  const siteOff = host !== "" && settings.disabledHosts.includes(host);
  // A page that answered is one the extension runs on, even when the browser grants only some sites; one that didn't
  // is said to have no access when the browser withholds it, else to be one extensions can't run on.
  const state: Text =
    page === undefined
      ? { name: access ? "popupCantRun" : "popupNoAccess" }
      : !settings.enabled
        ? { name: "popupOffEverywhere" }
        : siteOff
          ? { name: "popupOffHere", substitutions: [isolate(host)] }
          : host === ""
            ? { name: "popupOn" }
            : { name: "popupOnHere", substitutions: [isolate(host)] };
  const site =
    page !== undefined && host !== ""
      ? { host, label: { name: "popupSiteSwitch", substitutions: [isolate(host)] }, on: !siteOff, enabled: settings.enabled }
      : undefined;
  return { state, askAccess: !access, site, everywhere: settings.enabled, checkers: checkersOf(facts.status) };
}
