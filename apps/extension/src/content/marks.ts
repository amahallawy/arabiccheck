// What the underlines draw and where (AgDR-0019, AgDR-0026), without the DOM: the runs of a text box's mirror, the
// part of a field the page shows, the mirror's box, and which mark a click is on. underlines.ts draws from these.
import type { Box } from "./card-model.ts";
import type { Suggestion } from "./field-checks.ts";

/** A stretch of a mirror's text, marked when it is a suggestion's typed text. */
export interface Run {
  readonly text: string;
  readonly mark?: Suggestion;
}

/**
 * The suggestions to draw: those whose typed text is still at their span in `text`, in order, none overlapping an
 * earlier one. A suggestion the text no longer holds is never drawn on other characters.
 */
export function drawable(text: string, shown: readonly Suggestion[]): Suggestion[] {
  const sorted = [...shown].sort((a, b) => a.start - b.start || a.end - b.end);
  const kept: Suggestion[] = [];
  let reached = 0;
  for (const s of sorted) {
    if (s.start < reached || s.end <= s.start || text.slice(s.start, s.end) !== s.typed) continue;
    kept.push(s);
    reached = s.end;
  }
  return kept;
}

/** A text box's text cut into runs: plain text, and each drawable suggestion's span on its own. */
export function runs(text: string, shown: readonly Suggestion[]): Run[] {
  const out: Run[] = [];
  let at = 0;
  for (const s of drawable(text, shown)) {
    if (s.start > at) out.push({ text: text.slice(at, s.start) });
    out.push({ text: text.slice(s.start, s.end), mark: s });
    at = s.end;
  }
  if (at < text.length || out.length === 0) out.push({ text: text.slice(at) });
  return out;
}

/** The overlap of boxes, or undefined when they share no area. */
export function intersect(boxes: readonly Box[]): Box | undefined {
  if (boxes.length === 0) return undefined;
  const box = {
    left: Math.max(...boxes.map((b) => b.left)),
    top: Math.max(...boxes.map((b) => b.top)),
    right: Math.min(...boxes.map((b) => b.right)),
    bottom: Math.min(...boxes.map((b) => b.bottom)),
  };
  return box.right > box.left && box.bottom > box.top ? box : undefined;
}

/** A field's border box and the client metrics that give its padding box (scrollbars left out, on either side). */
export interface FieldMetrics {
  readonly rect: Box;
  readonly clientLeft: number;
  readonly clientTop: number;
  readonly clientWidth: number;
  readonly clientHeight: number;
}

/** The field's padding box in the viewport: where a mirror goes. */
export function paddingBox(field: FieldMetrics): Box {
  const left = field.rect.left + field.clientLeft;
  const top = field.rect.top + field.clientTop;
  return { left, top, right: left + field.clientWidth, bottom: top + field.clientHeight };
}

/**
 * `clip-path: inset()` for a mirror at `box`, so it draws only inside `visible`; undefined when nothing of it shows.
 * Values are rounded out by a pixel at most, never in, so a mark at the edge isn't cut by rounding.
 */
export function insetFor(box: Box, visible: Box | undefined): string | undefined {
  const shown = visible === undefined ? undefined : intersect([box, visible]);
  if (shown === undefined) return undefined;
  const px = (value: number): string => `${Math.max(0, Math.floor(value))}px`;
  return `inset(${px(shown.top - box.top)} ${px(box.right - shown.right)} ${px(box.bottom - shown.bottom)} ${px(shown.left - box.left)})`;
}

/** The suggestion whose boxes hold the point, the first drawn when marks overlap. */
export function hit(point: { readonly x: number; readonly y: number }, marks: readonly { readonly suggestion: Suggestion; readonly boxes: readonly Box[] }[]): { readonly suggestion: Suggestion; readonly box: Box } | undefined {
  for (const { suggestion, boxes } of marks) {
    const box = boxes.find((b) => point.x >= b.left && point.x <= b.right && point.y >= b.top && point.y <= b.bottom);
    if (box !== undefined) return { suggestion, box };
  }
  return undefined;
}

/** The computed properties a mirror copies from its field: everything that places text (AgDR-0026). */
export const MIRROR_PROPERTIES = [
  "font-family",
  "font-size",
  "font-weight",
  "font-style",
  "font-stretch",
  "font-variant",
  "font-feature-settings",
  "font-variation-settings",
  "font-kerning",
  "font-optical-sizing",
  "font-size-adjust",
  "letter-spacing",
  "word-spacing",
  "text-transform",
  "text-indent",
  "text-align",
  "text-rendering",
  "line-height",
  "tab-size",
  "direction",
  "unicode-bidi",
  "writing-mode",
  "white-space",
  "word-break",
  "overflow-wrap",
  "hyphens",
  "hyphenate-character",
  // Inherited, so a page's `body { text-wrap: pretty }` reaches its text boxes, and the mirror must break lines alike.
  "text-wrap-mode",
  "text-wrap-style",
  "line-break",
  "text-align-last",
  "text-justify",
  "text-overflow",
  "text-autospace",
  "text-spacing-trim",
  "font-synthesis",
  "font-language-override",
  "padding-top",
  "padding-right",
  "padding-bottom",
  "padding-left",
] as const;

/**
 * The line height that centres a single-line input's text as the input does: its content box's height. Text boxes
 * with more than one line keep their own.
 */
export function inputLineHeight(clientHeight: number, paddingTop: number, paddingBottom: number): string {
  return `${Math.max(0, clientHeight - paddingTop - paddingBottom)}px`;
}

/** Two placements are the same: nothing to redraw. */
export function samePlace(a: readonly number[] | undefined, b: readonly number[]): boolean {
  return a !== undefined && a.length === b.length && a.every((value, i) => value === b[i]);
}
