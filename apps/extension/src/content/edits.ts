// How shown suggestions follow typing (design, Fields and text maps, While typing; AgDR-0024): one edit found by
// comparing the old and new text, then every span after it shifted and every span it touches dropped.

/** One edit: `removed` code units at `start` of the old text replaced by `inserted` code units. */
export interface Edit {
  readonly start: number;
  readonly removed: number;
  readonly inserted: number;
}

/** Anything with a span in the text, in UTF-16 code units. */
export interface Spanned {
  readonly start: number;
  readonly end: number;
}

/** A letter, a combining mark (Arabic diacritics) or a digit: what a word is made of. */
const WORD = /[\p{L}\p{M}\p{N}]/u;
const isWordChar = (char: string | undefined): boolean => char !== undefined && WORD.test(char);

/**
 * The one edit between two texts, from their common start and common end; undefined when they are equal. Text can
 * read as more than one edit ("ذهبت المدرسه" to "ذهبت الى المدرسه" is an insertion before "المدرسه" or inside it,
 * since both begin "ال"), so `caret`, where the caret is after the edit, picks the one the writer made: the common end
 * is matched first and stops at the caret, then the common start. Without it, the common start is matched first.
 */
export function diff(before: string, after: string, caret?: number): Edit | undefined {
  if (before === after) return undefined;
  const shorter = Math.min(before.length, after.length);
  const sameAt = (fromStart: number): boolean => before.charCodeAt(fromStart) === after.charCodeAt(fromStart);
  const sameFromEnd = (fromEnd: number): boolean => before.charCodeAt(before.length - 1 - fromEnd) === after.charCodeAt(after.length - 1 - fromEnd);
  let prefix = 0;
  let suffix = 0;
  if (caret !== undefined && caret >= 0 && caret <= after.length) {
    while (suffix < Math.min(shorter, after.length - caret) && sameFromEnd(suffix)) suffix += 1;
    while (prefix < shorter - suffix && sameAt(prefix)) prefix += 1;
  } else {
    while (prefix < shorter && sameAt(prefix)) prefix += 1;
    while (suffix < shorter - prefix && sameFromEnd(suffix)) suffix += 1;
  }
  return { start: prefix, removed: before.length - prefix - suffix, inserted: after.length - prefix - suffix };
}

/**
 * Moves each item through an edit: those before it stay, those after it move by the change in length, those it
 * overlaps go. An edit that only touches an item's edge keeps it when the item's word is still whole: the character
 * now beside it, in `text` (the text after the edit), isn't part of a word. So typing a space after a word keeps the
 * word's suggestion; typing a letter onto it drops it.
 */
export function shift<T extends Spanned>(items: readonly T[], edit: Edit, text: string): T[] {
  const end = edit.start + edit.removed;
  const delta = edit.inserted - edit.removed;
  const kept: T[] = [];
  for (const item of items) {
    if (item.end < edit.start) {
      kept.push(item);
    } else if (item.start > end) {
      kept.push({ ...item, start: item.start + delta, end: item.end + delta });
    } else if (item.end === edit.start && item.start < edit.start) {
      if (!isWordChar(text[item.end])) kept.push(item);
    } else if (item.start === end && item.end > end) {
      if (!isWordChar(text[item.start + delta - 1])) kept.push({ ...item, start: item.start + delta, end: item.end + delta });
    }
  }
  return kept;
}

/**
 * Where a checked range is after an edit: moved by an edit before it, unchanged by one after it, and stretched or
 * shrunk by one inside or across it, so it still covers the same stretch of writing.
 */
export function follow(range: Spanned, edit: Edit): Spanned {
  const end = edit.start + edit.removed;
  const delta = edit.inserted - edit.removed;
  if (end <= range.start && edit.start < range.start) return { start: range.start + delta, end: range.end + delta };
  if (edit.start >= range.end && !(edit.start === range.start && range.start === range.end)) return range;
  return { start: Math.min(range.start, edit.start), end: Math.max(range.end, end) + delta };
}
