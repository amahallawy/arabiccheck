// The relaxed list (spec Story 6, FR-011; docs/relaxed-list.md, approved by the owner on 2026-12-13; AgDR-0028):
// forms the relaxed setting leaves alone. A suggestion is relaxed when, letter by letter, it changes nothing but these
// forms, each in its own direction: what the writer typed against what the checker suggests.

/** Diacritics (harakat, tanwin, shadda, sukun, the superscript alef) and tatweel: ignored when comparing. */
const MARKS = /[ً-ٰٟـ]/g;
/** An Arabic letter: runs of them are the words the list's "start", "inside" and "end" refer to. */
const LETTER = /[ء-غف-يٱ-ۓۺ-ۿ]/;
const INITIAL_HAMZA = new Set(["أ", "إ", "آ"]);
const SEATS = new Set(["أ", "ؤ", "ئ", "ء"]);

type Place = "start" | "inside" | "end" | "alone";

/** Whether typing `typed` where `suggested` was meant, at this place in a word, is on the relaxed list. */
function listed(typed: string, suggested: string, place: Place): boolean {
  // A bare alef for a hamza at the start of a word (never one hamza form for another).
  if (place === "start" || place === "alone") return typed === "ا" && INITIAL_HAMZA.has(suggested);
  // Final ي / ى, either way; final ه for ة (not ة for ه).
  if (place === "end") return (typed === "ي" && suggested === "ى") || (typed === "ى" && suggested === "ي") || (typed === "ه" && suggested === "ة");
  // Another hamza seat inside a word (a bare letter for a hamza isn't a seat).
  return SEATS.has(typed) && SEATS.has(suggested);
}

/**
 * Whether replacing `typed` by `replacement` changes nothing but forms on the relaxed list: with diacritics and tatweel
 * ignored, the two have the same letters except where each difference is a listed form at its place in the word.
 */
export function isRelaxed(typed: string, replacement: string): boolean {
  const a = [...typed.replace(MARKS, "")];
  const b = [...replacement.replace(MARKS, "")];
  if (a.length !== b.length) return false;
  let differs = false;
  for (let i = 0; i < a.length; i++) {
    const [x, y] = [a[i] ?? "", b[i] ?? ""];
    if (x === y) continue;
    if (!LETTER.test(x) || !LETTER.test(y)) return false;
    // Every other character is the same in both, so the word's edges are too.
    const first = i === 0 || !LETTER.test(a[i - 1] ?? "");
    const last = i === a.length - 1 || !LETTER.test(a[i + 1] ?? "");
    const place: Place = first && last ? "alone" : first ? "start" : last ? "end" : "inside";
    if (!listed(x, y, place)) return false;
    differs = true;
  }
  return differs;
}
