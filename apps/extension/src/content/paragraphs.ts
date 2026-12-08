// Long text (design, Fields and text maps, Long text; AgDR-0024): over 2,000 characters, a field is checked a
// paragraph at a time.
import type { Spanned } from "./edits.ts";

/** Up to this many UTF-16 code units, a field is checked whole, as in the playground. */
export const LONG_TEXT = 2000;

/** The text's paragraphs: the runs between line breaks, blank ones left out. */
export function paragraphs(text: string): Spanned[] {
  const found: Spanned[] = [];
  let start = 0;
  for (;;) {
    const end = text.indexOf("\n", start);
    const stop = end === -1 ? text.length : end;
    if (/\S/u.test(text.slice(start, stop))) found.push({ start, end: stop });
    if (end === -1) return found;
    start = end + 1;
  }
}

/** The paragraph holding `offset` (its end counts), or the first one after it, or the last one. */
export function paragraphAt(list: readonly Spanned[], offset: number): Spanned | undefined {
  return list.find((p) => p.start <= offset && offset <= p.end) ?? list.find((p) => p.start > offset) ?? list.at(-1);
}
