// The relaxed list (spec Story 6, FR-011; docs/relaxed-list.md, approved by the owner on 2026-12-13, with a hamza after
// a prefix and a final hamza added the same day; AgDR-0028):
// forms the relaxed setting leaves alone. A suggestion is relaxed when, letter by letter, it changes nothing but these
// forms, each in its own direction: what the writer typed against what the checker suggests.

/** Diacritics (harakat, tanwin, shadda, sukun, the superscript alef) and tatweel: ignored when comparing. */
const MARKS = /[ً-ٰٟـ]/g;
/** An Arabic letter: runs of them are the words the list's "start", "inside" and "end" refer to. */
const LETTER = /[ء-غف-يٱ-ۓۺ-ۿ]/;
const INITIAL_HAMZA = new Set(["أ", "إ", "آ"]);
const SEATS = new Set(["أ", "ؤ", "ئ", "ء"]);

/**
 * What may come before a hamza that starts a stem: a conjunction (و ف), a preposition (ب ك ل), the article (ال), in
 * that order, any of them left out (ل with ال is written لل); or the future prefix س after an optional conjunction.
 */
const PREFIXES = new Set<string>(["س", "وس", "فس"]);
for (const conjunction of ["", "و", "ف"]) {
  for (const preposition of ["", "ب", "ك", "ل"]) {
    for (const article of ["", "ال"]) {
      const prefix = preposition === "ل" && article === "ال" ? `${conjunction}لل` : conjunction + preposition + article;
      if (prefix !== "") PREFIXES.add(prefix);
    }
  }
}

type Place = "start" | "inside" | "end" | "alone";

/**
 * Whether typing `typed` where `suggested` was meant is on the relaxed list, at this place in a word and after the
 * word's letters before it (`before`).
 */
function listed(typed: string, suggested: string, place: Place, before: string): boolean {
  // A bare alef for a hamza at the start of a word, or of its stem after a prefix (never one hamza form for another).
  if (typed === "ا" && INITIAL_HAMZA.has(suggested) && (place === "start" || place === "alone" || PREFIXES.has(before))) return true;
  if (place === "start" || place === "alone") return false;
  // Final ي / ى, either way; final ه for ة (not ة for ه); a final hamza in another form.
  if (place === "end") {
    return (
      (typed === "ي" && suggested === "ى") ||
      (typed === "ى" && suggested === "ي") ||
      (typed === "ه" && suggested === "ة") ||
      (SEATS.has(typed) && SEATS.has(suggested))
    );
  }
  // Another hamza seat inside a word (a bare letter for a hamza isn't a seat).
  return SEATS.has(typed) && SEATS.has(suggested);
}

/** A final hamza on the line written seated, as the writer may type it: يء as ئ, وء as ؤ (شيء as شئ). */
const SEATED_END = /(?:يء|وء)(?![\u0621-\u063A\u0641-\u064A\u0671-\u06D3\u06FA-\u06FF])/g;

/**
 * Whether replacing `typed` by `replacement` changes nothing but forms on the relaxed list: with diacritics and tatweel
 * ignored, the two have the same letters except where each difference is a listed form at its place in the word.
 */
export function isRelaxed(typed: string, replacement: string): boolean {
  const plainTyped = typed.replace(MARKS, "");
  const plainReplacement = replacement.replace(MARKS, "");
  if (plainTyped === plainReplacement) return false;
  const a = [...plainTyped];
  // The suggestion's final hamza on the line, written seated as one letter, so شئ lines up with شيء. A seated letter
  // made this way lines up only with that same letter typed (شء for شيء is a missing ي, not a listed form). All or
  // none of a suggestion's final يء and وء are seated; a suggestion is normally one word.
  let b = [...plainReplacement];
  const seated = new Set<number>();
  if (b.length !== a.length) {
    b = [];
    let last = 0;
    for (const match of plainReplacement.matchAll(SEATED_END)) {
      b.push(...plainReplacement.slice(last, match.index));
      seated.add(b.length);
      b.push(match[0] === "يء" ? "ئ" : "ؤ");
      last = match.index + match[0].length;
    }
    b.push(...plainReplacement.slice(last));
  }
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const [x, y] = [a[i] ?? "", b[i] ?? ""];
    if (seated.has(i) && x !== y) return false;
    if (x === y) continue;
    if (!LETTER.test(x) || !LETTER.test(y)) return false;
    // Every other character is the same in both, so the word's edges are too.
    const first = i === 0 || !LETTER.test(a[i - 1] ?? "");
    const last = i === a.length - 1 || !LETTER.test(a[i + 1] ?? "");
    const place: Place = first && last ? "alone" : first ? "start" : last ? "end" : "inside";
    let start = i;
    while (start > 0 && LETTER.test(a[start - 1] ?? "")) start -= 1;
    if (!listed(x, y, place, a.slice(start, i).join(""))) return false;
  }
  return true;
}
