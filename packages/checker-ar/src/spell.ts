/**
 * Arabic spelling for words outside tinyfix-ar's vocabulary (AgDR-0010, #18). A word that is a known
 * word with clitics or an inflection is left alone; otherwise one-letter edits within the confusion
 * classes are tried, ranked by cost and then by frequency, and the best is suggested only when it
 * clearly wins. An unknown word is never flagged just because it is unknown.
 *
 * Words are in tinyfix-ar's normalized form (no diacritics or tatweel), as `tokenize` gives them.
 * The letter classes mirror eval/src/kinds.ts (AgDR-0009), which scores them.
 */

/** The class of a one-letter edit, named as tinyfix-ar names its edit kinds where it has one. */
export type SpellDetail = "hamza" | "taa_marbuta" | "alif_maqsura" | "alif_fariqa" | "sound_alike" | "dots" | "keyboard";

export interface SpellFix {
  readonly replacement: string;
  readonly detail: SpellDetail;
  /** log2 of the runner-up's rank over the suggestion's, at the same cost; MAX_SCORE when there is none. */
  readonly score: number;
}

export interface WordList {
  /** The word's line number in vocab.txt (1 is the most frequent), or undefined if it isn't a valid Arabic word. */
  rank(word: string): number | undefined;
  /** Whether the word is in the vocabulary at all, valid or a known misspelling: the model's to judge. */
  inVocabulary(word: string): boolean;
  /** Whether the word is a correct one the vocabulary is missing (AgDR-0034). It has no rank, and the model can't read it. */
  isMore(word: string): boolean;
  /** The model's id for a vocabulary entry (its 0-based line in vocab.txt), or undefined if it has none. */
  id(word: string): number | undefined;
}

/**
 * A candidate is suggested over a runner-up at the same cost only when it is at least this many times
 * more frequent (by rank: frequency roughly follows 1 / rank). Set beforehand, not tuned on the evaluation sets.
 */
export const MIN_RANK_RATIO = 4;
/**
 * A suggestion must be among this many most frequent words (a fifth of the vocabulary): an unknown word
 * near only a rare word is likelier the user's own rare word (يحرث, بمحراثه) than a typo. Tuned on the
 * evaluation sets; it trades about a tenth of the fixes for the false alarms SC-001 allows.
 */
export const MAX_RANK = 20_000;
/**
 * A rarer word may still be suggested, up to this rank, when it is the only candidate at all, a whole
 * word one dot mistake away, and the typed word has at least RARE_MIN_LENGTH letters: a long word with
 * a single dot-close neighbour is likelier that word mistyped (يتباذلون, طمأنيية) than the user's own
 * rare word (AgDR-0013).
 */
export const MAX_RARE_RANK = 55_000;
export const RARE_MIN_LENGTH = 6;
/**
 * A word known only as clitics around a two-letter stem (وهت as و + هت) is still corrected to a whole
 * word one dot away when that word is at least this many times more frequent than the stem (وهي, AgDR-0013).
 */
export const WEAK_READING_RATIO = 8;
/**
 * Two dot mistakes in one word are tried only for words of this many letters (AgDR-0013): shorter ones
 * match too much by chance, and the search grows with the square of the length, so a long pasted run
 * of letters would hold up the check.
 */
export const TWO_EDIT_MIN_LENGTH = 4;
export const TWO_EDIT_MAX_LENGTH = 15;
/** The score of a suggestion with no runner-up at its cost. */
export const MAX_SCORE = 16;
/**
 * A word the speller leaves alone is handed to the model only from this many letters (AgDR-0014): two-letter
 * words have too many neighbours for the sentence to pick from (قت could be قط, في, …).
 */
export const CONTEXT_MIN_LENGTH = 3;

/** Arabic letters only: hamza to ghain and faa to yaa, with no tatweel, diacritics or extended letters. */
const ARABIC_WORD = /^[ء-غف-ي]+$/;

/**
 * Reads the vocabulary, one word per line. The words stay in the one string they came in, found through a hash
 * table of line numbers (AgDR-0038): two Maps of 100,000 strings take 10 MB, this takes under 3.
 */
export function readWordList(vocab: string, valid: Uint8Array, isMore: (word: string) => boolean = () => false): WordList {
  const text = vocab.replaceAll("\r\n", "\n");
  let count = 0;
  for (let at = 0; at < text.length; count++) at = lineEnd(text, at) + 1;
  if (valid.length !== count) throw new Error(`valid.u8 has ${valid.length} entries but vocab.txt has ${count} words`);

  /** Where each line starts, and where one after the last would. */
  const starts = new Uint32Array(count + 1);
  for (let line = 0; line < count; line++) starts[line + 1] = lineEnd(text, starts[line]!) + 1;

  // At least twice as many slots as words, so a free one is never far. A slot holds a line number plus 1; 0 is free.
  const slots = new Uint32Array(2 ** Math.ceil(Math.log2(2 * count + 1)));
  const last = slots.length - 1;
  for (let line = 0; line < count; line++) {
    if (starts[line + 1]! - 1 === starts[line]) continue; // an empty line is no word
    let slot = hash(text, starts[line]!, starts[line + 1]! - 1) & last;
    while (slots[slot] !== 0) slot = (slot + 1) & last;
    slots[slot] = line + 1;
  }

  const isAt = (word: string, line: number): boolean => {
    const start = starts[line]!;
    return starts[line + 1]! - 1 - start === word.length && text.startsWith(word, start);
  };
  /** The word's last line, as tinyfix-ar's Lexicon keeps it for a repeated entry; or its first valid one. */
  const find = (word: string, validOnly: boolean): number | undefined => {
    let found: number | undefined;
    for (let slot = hash(word, 0, word.length) & last; slots[slot] !== 0; slot = (slot + 1) & last) {
      const line = slots[slot]! - 1;
      if (!isAt(word, line)) continue;
      if (!validOnly) found = line;
      else if (valid[line] === 1) return line;
    }
    return found;
  };

  return {
    rank: (word) => {
      const line = find(word, true);
      return line === undefined || !ARABIC_WORD.test(word) ? undefined : line + 1;
    },
    inVocabulary: (word) => find(word, false) !== undefined,
    isMore,
    id: (word) => find(word, false),
  };
}

function lineEnd(text: string, from: number): number {
  const end = text.indexOf("\n", from);
  return end === -1 ? text.length : end;
}

/** FNV-1a over UTF-16 code units, with the high bits folded in, since only the low ones pick a slot. */
function hash(text: string, start: number, end: number): number {
  let h = 0x811c9dc5;
  for (let i = start; i < end; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return h ^ (h >>> 15);
}

// --- Clitics and inflections -------------------------------------------------------------------

/** و / ف, then ب ل ك س, then ال; ل + ال is written لل. س goes only before a verb, so never before ال. */
const PROCLITICS: readonly string[] = (() => {
  const out = new Set<string>();
  for (const conj of ["", "و", "ف"]) {
    for (const prep of ["", "ب", "ل", "ك", "س"]) {
      for (const article of ["", "ال"]) {
        if (prep === "س" && article) continue;
        out.add(prep === "ل" && article ? `${conj}لل` : `${conj}${prep}${article}`);
      }
    }
  }
  return [...out];
})();

const PRONOUNS = ["", "ه", "ها", "هم", "هما", "هن", "ك", "كم", "كن", "كما", "ي", "ني", "نا"];
const INFLECTIONS = ["", "ت", "تم", "تن", "تما", "نا", "وا", "ون", "ين", "ان", "ات"];
/** An inflection, then a pronoun; وا drops its alef before a pronoun (كتبوه). */
const SUFFIXES: readonly string[] = (() => {
  const out = new Set<string>();
  for (const inflection of INFLECTIONS) for (const pronoun of PRONOUNS) out.add(inflection + pronoun);
  for (const pronoun of PRONOUNS.slice(1)) out.add(`و${pronoun}`);
  return [...out];
})();
const IMPERFECT = ["أ", "ن", "ي", "ت"];
/** The only clitics before the indefinite accusative alef: a noun after ال or a preposition can't take it. */
const ACCUSATIVE_PROCLITICS = ["", "و", "ف"];
/**
 * Stems whose accusative isn't stem + ا: written without the alef (مدرسةً, مستشفىً, عصاً, سماءً), or
 * with the final ء seated on ئ after a letter that joins (شيء → شيئًا; but جزء → جزءًا). A final أ stays
 * allowed although خطأً takes no alef: قرأا and أنشأا are correct dual verbs.
 */
const NO_ACCUSATIVE_ALEF = /(?:ة|ى|ا|[^أإآدذرزوؤ]ء)$/;

/**
 * Whether a word is a listed noun or adjective with the indefinite accusative alef (AgDR-0012, #23):
 * حقولا is حقولًا. Stricter than the other suffixes: the stem itself must be in the list, with three
 * letters or more, and no ال, preposition or pronoun around it.
 */
function isAccusative(word: string, words: WordList): boolean {
  if (!word.endsWith("ا")) return false;
  return ACCUSATIVE_PROCLITICS.some((prefix) => {
    if (!word.startsWith(prefix)) return false;
    const stem = word.slice(prefix.length, -1);
    return stem.length >= 3 && !NO_ACCUSATIVE_ALEF.test(stem) && words.rank(stem) !== undefined;
  });
}

/** Every (proclitics, stem, suffix) split of a word, where the future س is followed by an imperfect verb. */
function* splits(word: string, suffixes: readonly string[], minStem: number): Generator<string> {
  for (const prefix of PROCLITICS) {
    if (!word.startsWith(prefix)) continue;
    for (const suffix of suffixes) {
      if (!prefix && !suffix) continue;
      if (!word.endsWith(suffix) || word.length - prefix.length - suffix.length < minStem) continue;
      const stem = word.slice(prefix.length, word.length - suffix.length);
      if (prefix.endsWith("س") && !IMPERFECT.includes(stem[0]!)) continue;
      yield stem;
    }
  }
}

/**
 * Whether a word is a listed one in اء with a pronoun, its ء on a seat as the case asks: أسمائنا and أبناؤه, from أسماء and
 * أبناء (AgDR-0046). The lists hold few of these forms.
 */
export function hasSeatedHamza(word: string, words: WordList): boolean {
  for (const stem of splits(word, PRONOUNS.slice(1), 4)) {
    if (/ا[ئؤ]$/.test(stem) && words.rank(`${stem.slice(0, -1)}ء`) !== undefined) return true;
  }
  return false;
}

/**
 * How a word is known to be correct:
 * - "strong": in the list, or a word in the list of three letters or more with clitics, an inflection
 *   and a pronoun, or with another imperfect prefix (ننسى is known if ينسى is), or with the accusative alef; or one
 *   of the words the list is missing, as it stands (AgDR-0034: with clitics too, fewer mistakes were fixed); or a
 *   listed word in اء with a pronoun (أسمائنا);
 * - "weak": only as clitics and endings around a two-letter stem in the list (وهت as و + هت), with the
 *   best such stem's rank;
 * - "unknown": neither.
 * Generous on purpose: a word known strongly is never flagged, and a weak reading only gives way to a
 * far more frequent word one dot away.
 */
export type Reading = { readonly kind: "strong" | "unknown" } | { readonly kind: "weak"; readonly rank: number };

export function reading(word: string, words: WordList): Reading {
  let weak: number | undefined;
  const strong = (stem: string) => {
    const rank = words.rank(stem);
    if (rank !== undefined && stem.length === 2) weak = Math.min(weak ?? rank, rank);
    if (rank !== undefined && stem.length >= 3) return true;
    if (stem.length < 3 || !IMPERFECT.includes(stem[0]!)) return false;
    return IMPERFECT.some((other) => other !== stem[0] && words.rank(other + stem.slice(1)) !== undefined);
  };
  if (words.isMore(word) || strong(word)) return { kind: "strong" };
  for (const stem of splits(word, SUFFIXES, 2)) if (strong(stem)) return { kind: "strong" };
  if (isAccusative(word, words) || hasSeatedHamza(word, words)) return { kind: "strong" };
  return weak === undefined ? { kind: "unknown" } : { kind: "weak", rank: weak };
}

/**
 * A ة or ى before another letter. Both only end a word: before a pronoun Arabic writes ت for ة (أولوية + ها is
 * أولويتها) and ا or ي for ى (مستشفاه, عليه), so a string with one inside is never suggested (#73). It still
 * ranks as a rival: it usually means the typed word is that stem written correctly, and without it a worse
 * candidate would win (ذروتهم → ذروتهك).
 */
export const FINAL_LETTER_INSIDE = /[ةى]./;

/**
 * How a candidate correction stands in the list: as a whole word, or, more strictly than `isKnown`, as
 * proclitics + a stem of three letters or more + a pronoun. Its rank is the best of its own and its stem's:
 * clitics spread a word over many forms, so والحديقة (line 57,149) is as common as حديقة (line 2,922).
 */
function candidateRank(word: string, words: WordList): { rank: number; whole: boolean } | undefined {
  const own = words.rank(word);
  let best = own;
  for (const stem of splits(word, PRONOUNS, 3)) {
    const rank = words.rank(stem);
    if (rank !== undefined && (best === undefined || rank < best)) best = rank;
  }
  return best === undefined ? undefined : { rank: best, whole: own !== undefined };
}

// --- Letter classes ----------------------------------------------------------------------------

const HAMZA = new Set("أإآءؤئ");
const HAMZA_SEATS = new Set("اأإآءؤئويى");
const SHAPES = ["بتثنيى", "جحخ", "دذ", "رز", "سش", "صض", "طظ", "عغ", "فق"];
const SOUND_ALIKE = ["سص", "تط", "دض", "ذز", "ذظ", "زظ", "ثس", "ضظ", "قك", "حه"];
/** The standard Arabic PC layout, row by row; "." stands for the لا key. */
const KEY_ROWS = ["ضصثقفغعهخحجد", "شسيبلاتنمكط", "ئءؤر.ىةوزظ"];

const pair = (a: string, b: string) => (a < b ? a + b : b + a);
const SOUND_ALIKE_PAIRS = new Set(SOUND_ALIKE.map((p) => pair(p[0]!, p[1]!)));
const SHAPE_OF = new Map<string, number>();
SHAPES.forEach((group, i) => {
  for (const letter of group) SHAPE_OF.set(letter, i);
});
const KEY_PAIRS = (() => {
  const out = new Set<string>();
  const add = (a: string | undefined, b: string | undefined) => {
    if (a && b && a !== "." && b !== ".") out.add(pair(a, b));
  };
  KEY_ROWS.forEach((row, r) => {
    for (let i = 0; i < row.length; i++) {
      add(row[i], row[i + 1]);
      // Each key sits half a key right of the one above: it touches the keys above at i and i + 1.
      if (r > 0) {
        add(row[i], KEY_ROWS[r - 1]![i]);
        add(row[i], KEY_ROWS[r - 1]![i + 1]);
      }
    }
  });
  return out;
})();

/** Dots before neighbouring keys: a letter of the right shape with the wrong dots is the likelier slip. */
const COST: Readonly<Record<SpellDetail, number>> = {
  hamza: 1,
  alif_fariqa: 1,
  taa_marbuta: 1,
  alif_maqsura: 1,
  sound_alike: 2,
  dots: 2,
  keyboard: 3,
};

/** Below every other: nobody writes هدؤ for هدأ. */
const FINAL_HAMZA_COST = 0;
/**
 * A word with ال takes no pronoun, so its last ه can only be ة (الاسئله): then that mistake costs nothing. Tested on the
 * corrected word: in والهه the alef isn't the article's, it lacks a hamza (وإلهه).
 */
const WITH_ARTICLE = /^[وف]?(?:[بك]?ال|لل)/;

/** The bare letters a hamza form may be typed as: its own seat, never another (أ is never و or ي). */
const SEAT_OF: Readonly<Record<string, string>> = { أ: "ا", إ: "ا", آ: "ا", ؤ: "و", ئ: "يى", ء: "اويى" };

function isHamzaSlip(typed: string, right: string): boolean {
  if (!HAMZA_SEATS.has(typed) || !HAMZA_SEATS.has(right)) return false;
  if (HAMZA.has(typed) && HAMZA.has(right)) return true; // the wrong seat: مسئول for مسؤول
  const [hamza, bare] = HAMZA.has(typed) ? [typed, right] : [right, typed];
  return HAMZA.has(hamza) && (SEAT_OF[hamza] ?? "").includes(bare);
}

/** Whether `fixed` is `word` with one bare alef given its hamza or madda. */
function addsAlefHamza(word: string, fixed: string): boolean {
  if (word.length !== fixed.length) return false;
  const at = [...word].findIndex((letter, i) => letter !== fixed[i]);
  return word[at] === "ا" && "أإآ".includes(fixed[at]!) && word.slice(at + 1) === fixed.slice(at + 1);
}

/** The class of typing `typed` where `right` was meant, in AgDR-0009's order; undefined if none applies. */
function letterClass(typed: string, right: string, final: boolean): SpellDetail | undefined {
  if (isHamzaSlip(typed, right)) return "hamza";
  const p = pair(typed, right);
  // ه typed for a final ة; and a ة inside a word, which is always a mistake, for ه or ت. Never ة → ه at
  // the end: people write ه for ة, not the reverse.
  if (final ? typed === "ه" && right === "ة" : typed === "ة" && (right === "ه" || right === "ت")) return "taa_marbuta";
  if (final && p === pair("ي", "ى")) return "alif_maqsura";
  if (SOUND_ALIKE_PAIRS.has(p)) return "sound_alike";
  if (SHAPE_OF.has(typed) && SHAPE_OF.get(typed) === SHAPE_OF.get(right)) return "dots";
  if (KEY_PAIRS.has(p)) return "keyboard";
  return undefined;
}

/** Every letter a typed letter could stand for. */
const LETTERS = [
  ...new Set([...HAMZA_SEATS, ..."ةه", ...SHAPES.join(""), ...SOUND_ALIKE.join(""), ...KEY_ROWS.join("")]),
].filter((c) => c !== ".");

interface Candidate {
  readonly word: string;
  readonly detail: SpellDetail;
  readonly cost: number;
  /** A word in the list itself, rather than one built from a stem. */
  readonly whole: boolean;
  readonly rank: number;
}

/** A candidate's tier: cost first, then whole words before ones built from a stem. */
const tier = (c: Candidate) => c.cost * 2 + (c.whole ? 0 : 1);

/** The corrections one classed letter away, best first: by tier, then by frequency. */
function candidates(word: string, words: WordList): Candidate[] {
  const best = new Map<string, Candidate>();
  // هدؤ for هدوء: one letter for two.
  if (/[^اأإآ]ؤ$/.test(word)) {
    const fixed = `${word.slice(0, -1)}وء`;
    const standing = candidateRank(fixed, words);
    if (standing) best.set(fixed, { word: fixed, detail: "hamza", cost: FINAL_HAMZA_COST, ...standing });
  }
  // الاغطيه for الأغطية: two mistakes that often come together.
  if (word.endsWith("ه")) {
    for (let i = 0; i < word.length; i++) {
      if (word[i] !== "ا") continue;
      for (const hamza of "أإآ") {
        const fixed = `${word.slice(0, i)}${hamza}${word.slice(i + 1, -1)}ة`;
        const standing = candidateRank(fixed, words);
        if (standing?.whole) best.set(fixed, { word: fixed, detail: "hamza", cost: COST.hamza + (WITH_ARTICLE.test(fixed) ? 0 : COST.taa_marbuta), ...standing });
      }
    }
  }
  for (let i = 0; i < word.length; i++) {
    const typed = word[i]!;
    for (const right of LETTERS) {
      if (right === typed) continue;
      const detail = letterClass(typed, right, i === word.length - 1);
      if (!detail) continue;
      const fixed = word.slice(0, i) + right + word.slice(i + 1);
      const standing = candidateRank(fixed, words);
      if (!standing) continue;
      const candidate = { word: fixed, detail, cost: COST[detail], ...standing };
      const seen = best.get(fixed);
      if (!seen || tier(candidate) < tier(seen)) best.set(fixed, candidate);
    }
  }
  return [...best.values()].sort((a, b) => tier(a) - tier(b) || a.rank - b.rank);
}

/**
 * The whole words two dot mistakes away (each changed letter for another of its shape), best first. They
 * share one tier, so they are ordered by frequency alone.
 */
function twoDotCandidates(word: string, words: WordList): Candidate[] {
  const best = new Map<string, Candidate>();
  for (let i = 0; i < word.length; i++) {
    const first = SHAPE_OF.get(word[i]!);
    if (first === undefined) continue;
    for (let j = i + 1; j < word.length; j++) {
      const second = SHAPE_OF.get(word[j]!);
      if (second === undefined) continue;
      for (const a of SHAPES[first]!) {
        if (a === word[i]) continue;
        for (const b of SHAPES[second]!) {
          if (b === word[j]) continue;
          const fixed = word.slice(0, i) + a + word.slice(i + 1, j) + b + word.slice(j + 1);
          const standing = candidateRank(fixed, words);
          if (standing?.whole) best.set(fixed, { word: fixed, detail: "dots", cost: 2 * COST.dots, ...standing });
        }
      }
    }
  }
  return [...best.values()].sort((a, b) => a.rank - b.rank);
}

/** The best candidate when it is a possible word and clearly wins over the runner-up in its tier, as a suggestion. */
function clearWinner(first: Candidate, second: Candidate | undefined): SpellFix | undefined {
  if (FINAL_LETTER_INSIDE.test(first.word)) return undefined;
  if (!second || tier(second) > tier(first)) return { replacement: first.word, detail: first.detail, score: MAX_SCORE };
  const ratio = second.rank / first.rank;
  if (ratio < MIN_RANK_RATIO) return undefined;
  return { replacement: first.word, detail: first.detail, score: Math.min(MAX_SCORE, Math.log2(ratio)) };
}

/** A spelling suggestion for one normalized Arabic word, or undefined when there is no clear one. */
export function spell(word: string, words: WordList): SpellFix | undefined {
  if (word.length < 2 || !ARABIC_WORD.test(word) || words.inVocabulary(word)) return undefined;
  const all = candidates(word, words);
  let found = all;
  const known = reading(word, words);
  // A known word with clitics. Only a final ه that may be a misspelt ة is still worth a suggestion:
  // شركه reads as شرك + ه, but شركة is the word far more often meant.
  const taaMarbuta = () => found.filter((c) => c.detail === "taa_marbuta" && c.word.endsWith("ة"));
  if (known.kind === "strong") found = taaMarbuta();
  if (known.kind === "weak") {
    // Known only around a two-letter stem: a far more frequent word one dot away is the likelier word.
    const dots = found.filter((c) => c.detail === "dots");
    found = dots.some((c) => c.whole && c.rank * WEAK_READING_RATIO <= known.rank) ? dots : taaMarbuta();
  }
  const [first, second] = found;
  if (!first) {
    // No one-letter fix: try two dot mistakes, for an unknown word long enough not to match by chance.
    if (known.kind !== "unknown" || word.length < TWO_EDIT_MIN_LENGTH || word.length > TWO_EDIT_MAX_LENGTH) return undefined;
    const [best, runnerUp] = twoDotCandidates(word, words);
    return best && best.rank <= MAX_RANK ? clearWinner(best, runnerUp) : undefined;
  }
  // اغنيه reads as أغنيه (I sing it), which this would correct to أغنية. Only after a hamza on a bare alef: بالغائه is
  // بإلغائه, and reading its ئ as ي would end in بالغاية.
  // And only to a commoner word: والهه is وإلهه (and his God), not وإلهة.
  const finished = known.kind === "unknown" && first.word.endsWith("ه") && addsAlefHamza(word, first.word) ? spell(first.word, words) : undefined;
  if (finished?.detail === "taa_marbuta" && candidateRank(finished.replacement, words)!.rank < first.rank) return finished;
  if (first.rank > MAX_RANK) {
    const onlyNeighbour = all.length === 1 && first.whole && first.detail === "dots";
    const hamzaAndTaa = first.detail === "hamza" && word.endsWith("ه") && first.word.endsWith("ة");
    if ((!onlyNeighbour && !hamzaAndTaa) || first.rank > MAX_RARE_RANK || word.length < RARE_MIN_LENGTH) return undefined;
  }
  return clearWinner(first, second);
}

/** A correction the model may choose for a word, in its sentence. */
export interface ContextCandidate {
  readonly word: string;
  readonly detail: SpellDetail;
  readonly rank: number;
  /** How many times the text being checked uses the word itself, written correctly (AgDR-0015); 0 when it doesn't. */
  readonly seen: number;
}

/**
 * The corrections the model chooses among for a word that `spell` leaves alone (AgDR-0014, #27): whole words
 * one classed letter or two dot mistakes away, up to MAX_RARE_RANK, or rarer when the text itself uses them
 * (`seen`, AgDR-0015): a name or a writer's own term may be rare in general. Empty for a word that reads as a known
 * word, since a correct form with clitics (وبالمدرسة) and a typo look alike to the model; and for a word shorter
 * than CONTEXT_MIN_LENGTH, or one in the vocabulary, which the model judges itself.
 */
export function contextCandidates(word: string, words: WordList, seen: (word: string) => number = () => 0): ContextCandidate[] {
  if (word.length < CONTEXT_MIN_LENGTH || !ARABIC_WORD.test(word) || words.inVocabulary(word)) return [];
  if (reading(word, words).kind !== "unknown") return [];
  const two = word.length >= TWO_EDIT_MIN_LENGTH && word.length <= TWO_EDIT_MAX_LENGTH ? twoDotCandidates(word, words) : [];
  const out = new Map<string, ContextCandidate>();
  for (const c of [...candidates(word, words), ...two]) {
    if (!c.whole || FINAL_LETTER_INSIDE.test(c.word) || out.has(c.word)) continue;
    const used = seen(c.word);
    if (c.rank <= MAX_RARE_RANK || used > 0) out.set(c.word, { word: c.word, detail: c.detail, rank: c.rank, seen: used });
  }
  return [...out.values()];
}
