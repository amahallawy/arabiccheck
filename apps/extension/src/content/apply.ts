// Accepting a suggestion (AgDR-0020, AgDR-0025): select the part of the span that differs, type its replacement with the browser's own
// `insertText`, wait for the editor, then read the whole field back. Over a small interface, so each step can be
// tested without a browser; `content.ts` passes the field.
import type { Spanned } from "./edits.ts";

const NBSP = String.fromCharCode(0xa0);
const isSpace = (char: string | undefined): boolean => char === " " || char === NBSP;

/** One field, as the accept flow sees it. */
export interface ApplyTarget {
  /** The field's whole text now, in the offsets its suggestions use. */
  read(): string;
  /**
   * Whether the character at `end` continues the same run of text as the one before it: the same text node or the
   * next one, with no element ending in between. Always true in a text box.
   */
  joined(end: number): boolean;
  /** Focuses the field and selects this stretch of its text; false when it can't. */
  select(start: number, end: number): boolean;
  /** Puts a collapsed caret at this offset, in the text before it. */
  caret(at: number): void;
  /** Replaces the selection as typing would (`execCommand("insertText")`). */
  insert(text: string): void;
  /** Starts counting the writer's own input in the field; the function returned stops and gives the count. */
  watch(): () => number;
  /** Resolves once the editor has had time to re-render (two animation frames, then a task). */
  settle(): Promise<void>;
}

/** The fix to apply: where, what the writer typed there, and what goes in its place. */
export interface Fix extends Spanned {
  readonly typed: string;
  readonly replacement: string;
}

/**
 * - `done`: the field holds the fix and nothing else changed.
 * - `stale`: the span no longer holds the typed text, or can't be selected; nothing was changed.
 * - `typed`: the writer typed while the editor settled; the next check sees the field as it is.
 * - `reverted`: the field is back as it was: the editor ignored or undid the edit.
 * - `changed`: the editor changed more than the span. The writer is asked to check and undo; nothing is undone here.
 */
export type Outcome = "done" | "stale" | "typed" | "reverted" | "changed";

/** Equal, counting a space and a no-break space as one character (editors swap them to keep spaces visible). */
export function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i] && !(isSpace(a[i]) && isSpace(b[i]))) return false;
  return true;
}

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** The offsets in `text` where a grapheme cluster starts, and its end. */
function clusterEdges(text: string): Set<number> {
  const edges = new Set([text.length]);
  for (const { index } of graphemes.segment(text)) edges.add(index);
  return edges;
}

/**
 * The part of the fix that differs: what typed and replacement share at the start and the end is left out, so the
 * edit stays inside the word's own text. Replacing the whole text of a bold word or a link makes Firefox delete the
 * space after it (AgDR-0025, Part E results). Each end is moved out to a grapheme cluster edge in both strings, as a
 * selection between a letter and its diacritic corrupts the text in both browsers.
 */
export function narrow(fix: Fix): Fix {
  const { typed, replacement } = fix;
  if (typed === replacement) return fix;
  const typedEdges = clusterEdges(typed);
  const replacementEdges = clusterEdges(replacement);
  const most = Math.min(typed.length, replacement.length);
  let head = 0;
  while (head < most && typed[head] === replacement[head]) head += 1;
  while (head > 0 && !(typedEdges.has(head) && replacementEdges.has(head))) head -= 1;
  let tail = 0;
  while (tail < most - head && typed[typed.length - 1 - tail] === replacement[replacement.length - 1 - tail]) tail += 1;
  while (tail > 0 && !(typedEdges.has(typed.length - tail) && replacementEdges.has(replacement.length - tail))) tail -= 1;
  return {
    start: fix.start + head,
    end: fix.end - tail,
    typed: typed.slice(head, typed.length - tail),
    replacement: replacement.slice(head, replacement.length - tail),
  };
}

/**
 * The stretch to select and the text to type. A space or no-break space right after the span is taken too and typed
 * again, since Firefox can delete a space that starts the next text node (AgDR-0020, Part A results); but only when
 * `joined`, as across the end of an element (a link, bold) Chrome would carry the element's formatting onto the space
 * or drop a link the span fills (AgDR-0025, Part E results).
 */
export function plan(text: string, fix: Fix, joined = true): { readonly start: number; readonly end: number; readonly insert: string } {
  const next = text[fix.end];
  return joined && isSpace(next) && next !== undefined
    ? { start: fix.start, end: fix.end + 1, insert: fix.replacement + next }
    : { start: fix.start, end: fix.end, insert: fix.replacement };
}

/** Applies the fix and says how it went. It never undoes anything: an undo could take the writer's own text with it. */
export async function applyFix(target: ApplyTarget, fix: Fix): Promise<Outcome> {
  const before = target.read();
  if (before.slice(fix.start, fix.end) !== fix.typed) return "stale";
  const part = narrow(fix);
  const step = plan(before, part, isSpace(before[part.end]) && target.joined(part.end));
  if (!target.select(step.start, step.end)) return "stale";
  target.insert(step.insert);
  // Counting starts after the insert: its own input event fires while insertText runs.
  const stop = target.watch();
  await target.settle();
  if (stop() > 0) return "typed";
  const after = target.read();
  if (sameText(after, before.slice(0, step.start) + step.insert + before.slice(step.end))) {
    // The caret ends after the whole replacement, as typing it would leave it, not inside the word.
    if (step.end < fix.end) target.caret(fix.start + fix.replacement.length);
    return "done";
  }
  return sameText(after, before) ? "reverted" : "changed";
}
