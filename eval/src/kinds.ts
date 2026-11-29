// What kind of mistake an error word is, from its typed and expected letters alone (AgDR-0009).
// A description of the letters, not a linguistic analysis.

export const ERROR_KINDS = [
  "hamza",
  "taa-marbuta",
  "alef-maqsura",
  "sound-alike",
  "dots",
  "keyboard",
  "letter",
  "swap",
  "extra-letter",
  "missing-letter",
  "mixed",
  "other",
  /** Declared on a case, never computed: a common written form such as لاكن for لكن. */
  "written-form",
] as const;

export type ErrorKind = (typeof ERROR_KINDS)[number];

export const isErrorKind = (value: unknown): value is ErrorKind =>
  typeof value === "string" && (ERROR_KINDS as readonly string[]).includes(value);

const HAMZA = new Set([..."أإآءؤئ"]);
/** Hamza forms and the letters that carry or stand in for them. */
const HAMZA_SEATS = new Set([..."اأإآءؤئويى"]);

/** Letters that share one shape and differ only in dots. */
const SHAPE = new Map<string, string>();
for (const group of ["بتثنيى", "جحخ", "دذ", "رز", "سش", "صض", "طظ", "عغ", "فق"]) {
  for (const letter of group) SHAPE.set(letter, group);
}

const pairSet = (pairs: readonly string[]): Set<string> => {
  const set = new Set<string>();
  for (const [a, b] of pairs.map((p) => [...p])) {
    set.add(`${a}${b}`);
    set.add(`${b}${a}`);
  }
  return set;
};

/** Letters often confused because they sound alike in MSA or in dialects. */
const SOUND_ALIKE = pairSet(["سص", "تط", "دض", "ذز", "ذظ", "زظ", "ثس", "ضظ", "قك", "حه"]);

/**
 * Neighbouring keys: the standard Arabic PC layout and QWERTY. Each lower row is
 * shifted right by half a key, so its key i touches keys i and i + 1 above it.
 * The ل-ا key on the Arabic bottom row is a placeholder (".") that matches nothing.
 */
function keyNeighbours(rows: readonly string[]): Set<string> {
  const pairs: string[] = [];
  const keys = rows.map((row) => [...row]);
  keys.forEach((row, r) => {
    row.forEach((key, i) => {
      const right = row[i + 1];
      if (right !== undefined) pairs.push(`${key}${right}`);
      const above = keys[r - 1];
      for (const up of [above?.[i], above?.[i + 1]]) if (up !== undefined) pairs.push(`${key}${up}`);
    });
  });
  return pairSet(pairs.filter((pair) => !pair.includes(".")));
}

const KEYBOARD = new Set([
  ...keyNeighbours(["ضصثقفغعهخحجد", "شسيبلاتنمكط", "ئءؤر.ىةوزظ"]),
  ...keyNeighbours(["qwertyuiop", "asdfghjkl", "zxcvbnm"]),
]);

/** The kind of one swapped letter. */
function letterKind(typed: string, expected: string): ErrorKind {
  const a = typed.toLowerCase();
  const b = expected.toLowerCase();
  const pair = `${a}${b}`;
  if (HAMZA_SEATS.has(a) && HAMZA_SEATS.has(b) && (HAMZA.has(a) || HAMZA.has(b))) return "hamza";
  if (pair === "هة" || pair === "ةه") return "taa-marbuta";
  if (pair === "يى" || pair === "ىي") return "alef-maqsura";
  if (SOUND_ALIKE.has(pair)) return "sound-alike";
  if (SHAPE.has(a) && SHAPE.get(a) === SHAPE.get(b)) return "dots";
  if (KEYBOARD.has(pair)) return "keyboard";
  return "letter";
}

/** True when removing one letter from `longer` gives `shorter`. */
function oneLetterMore(longer: readonly string[], shorter: readonly string[]): boolean {
  if (longer.length !== shorter.length + 1) return false;
  return longer.some((_, i) => [...longer.slice(0, i), ...longer.slice(i + 1)].join("") === shorter.join(""));
}

/** The kind of mistake that turns `expected` into `typed`. Both are whole tokens. */
export function errorKind(typed: string, expected: string): ErrorKind {
  if (typed === expected) throw new Error(`"${typed}" is not a mistake: typed and expected are the same`);
  const a = [...typed];
  const b = [...expected];
  if (a.length === b.length) {
    const diffs = a.flatMap((letter, i) => (letter === b[i] ? [] : [i]));
    const [first, second] = diffs;
    if (diffs.length === 2 && first !== undefined && second === first + 1 && a[first] === b[second] && a[second] === b[first]) {
      return "swap";
    }
    const kinds = new Set(diffs.map((i) => letterKind(a[i] ?? "", b[i] ?? "")));
    const [only] = kinds;
    return kinds.size === 1 && only !== undefined ? only : "mixed";
  }
  if (oneLetterMore(a, b)) return "extra-letter";
  if (oneLetterMore(b, a)) return "missing-letter";
  return "other";
}

/** A token as a word list would hold it: no surrounding punctuation, diacritics or tatweel. */
export const bareWord = (token: string): string =>
  token
    .replace(/[ً-ْٰـ]/g, "")
    .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
