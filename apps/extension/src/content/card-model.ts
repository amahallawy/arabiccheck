// What the suggestion card shows and where (design, The card; AgDR-0025), without the DOM: which suggestion the
// shortcut opens, the card's words, labels and direction, where it sits, and what a failed accept says. `card.ts`
// builds the elements from this.
import type { Messages } from "../shared/localize.ts";
import type { Outcome } from "./apply.ts";
import type { Suggestion } from "./field-checks.ts";

/** The suggestion at the caret, else the next one after it, else the first (the `open-card` shortcut). */
export function pick(shown: readonly Suggestion[], caret: number | undefined): Suggestion | undefined {
  if (caret === undefined) return shown[0];
  return shown.find((s) => s.start <= caret && caret <= s.end) ?? shown.find((s) => s.start > caret) ?? shown[0];
}

/**
 * The same suggestion among the ones shown now, after edits moved it or a newer check replaced it: same words, kind
 * and language, the nearest one to where it was. Undefined once it is gone.
 */
export function follow(shown: readonly Suggestion[], previous: Suggestion): Suggestion | undefined {
  let best: Suggestion | undefined;
  for (const s of shown) {
    if (s.typed !== previous.typed || s.replacement !== previous.replacement || s.lang !== previous.lang || s.kind !== previous.kind) continue;
    if (best === undefined || Math.abs(s.start - previous.start) < Math.abs(best.start - previous.start)) best = s;
  }
  return best;
}

/** The message names for the Arabic edit kinds the checkers give (`detail`); others get no label. */
const DETAIL_MESSAGES: Readonly<Record<string, string>> = {
  hamza: "cardDetailHamza",
  taa_marbuta: "cardDetailTaaMarbuta",
  alif_maqsura: "cardDetailAlifMaqsura",
  sound_alike: "cardDetailSoundAlike",
  typo: "cardDetailTypo",
  dots: "cardDetailTypo",
  keyboard: "cardDetailTypo",
};

/** The UI language's own tag and direction, for each label (AgDR-0025). */
export interface UiLanguage {
  readonly lang: string;
  readonly dir: "rtl" | "ltr";
}

export function uiLanguage(messages: Messages): UiLanguage {
  return { lang: messages.getMessage("lang") || "en", dir: messages.getMessage("dir") === "rtl" ? "rtl" : "ltr" };
}

/** Everything the card says about one suggestion. */
export interface CardContent {
  /** The suggestion's own language and direction: the card's. */
  readonly lang: "ar" | "en";
  readonly dir: "rtl" | "ltr";
  readonly typed: string;
  readonly replacement: string;
  /** Points from the typed word to the replacement, in the card's reading direction. */
  readonly arrow: string;
  /** The labels' language and direction. */
  readonly ui: UiLanguage;
  readonly title: string;
  /** "Spelling", or a real word that may not fit, then the edit kind when the checker gave one it names. */
  readonly kind: readonly string[];
  readonly accept: string;
  readonly ignore: string;
  readonly always: string;
  readonly close: string;
}

export function cardContent(s: Suggestion, messages: Messages): CardContent {
  const dir = s.lang === "ar" ? "rtl" : "ltr";
  const detail = s.detail === undefined ? undefined : DETAIL_MESSAGES[s.detail];
  const kind = [messages.getMessage(s.kind === "spelling" ? "cardSpelling" : "cardRealWord")];
  if (detail !== undefined) kind.push(messages.getMessage(detail));
  return {
    lang: s.lang,
    dir,
    typed: s.typed,
    replacement: s.replacement,
    arrow: dir === "rtl" ? "←" : "→",
    ui: uiLanguage(messages),
    title: messages.getMessage("cardTitle"),
    kind: kind.filter((label) => label !== ""),
    accept: messages.getMessage("cardAccept"),
    ignore: messages.getMessage("cardIgnore"),
    always: messages.getMessage("cardAlwaysIgnore"),
    close: messages.getMessage("cardClose"),
  };
}

/** What the card says after an accept that failed; nothing for the others. */
export function failureText(outcome: Outcome, messages: Messages): string | undefined {
  if (outcome === "reverted") return messages.getMessage("cardReverted");
  if (outcome === "changed") return messages.getMessage("cardChanged");
  return undefined;
}

export interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/** Pixels kept between the card and the window's edges, and between the card and what it is about. */
export const MARGIN = 8;
export const GAP = 4;

/**
 * Where a box of `size` goes for `anchor`, in the window's coordinates: under it, lined up with its start edge (its
 * right edge when right to left), above it when there's no room below but there is above, and inside the window.
 */
export function place(
  anchor: Box,
  size: { readonly width: number; readonly height: number },
  viewport: { readonly width: number; readonly height: number },
  dir: "rtl" | "ltr",
): { readonly left: number; readonly top: number } {
  const clamp = (value: number, max: number): number => Math.max(MARGIN, Math.min(value, max));
  const left = clamp(dir === "rtl" ? anchor.right - size.width : anchor.left, viewport.width - size.width - MARGIN);
  const below = anchor.bottom + GAP;
  const above = anchor.top - GAP - size.height;
  const top = below + size.height > viewport.height - MARGIN && above >= MARGIN ? above : below;
  return { left, top: clamp(top, viewport.height - size.height - MARGIN) };
}
