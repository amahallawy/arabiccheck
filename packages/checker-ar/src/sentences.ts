/** A piece of a text, by UTF-16 offsets. */
export interface Span {
  readonly start: number;
  readonly end: number;
}

/**
 * Where a sentence ends: `.` `!` `?` `؟` or `…`, with any closing quotes or brackets, then
 * space; or a line break. Decimals (3.5) and dotted abbreviations without a space (A.B) don't end one.
 */
const BOUNDARY = /[.!?؟…]+[)\]}"'»”’]*\s+|\n+/gu;

/**
 * The sentences of a text, in order, together covering all of it: each keeps the space
 * after it. The Arabic model reads each one on its own, as `npm run eval` does (AgDR-0011).
 */
export function sentences(text: string): Span[] {
  const out: Span[] = [];
  let start = 0;
  for (const match of text.matchAll(BOUNDARY)) {
    const end = match.index + match[0].length;
    if (end > start) out.push({ start, end });
    start = end;
  }
  if (start < text.length) out.push({ start, end: text.length });
  return out;
}
