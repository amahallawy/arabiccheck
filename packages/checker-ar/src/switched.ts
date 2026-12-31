import { FINAL_LETTER_INSIDE, MIN_RANK_RATIO, reading, type WordList } from "./spell.js";
import { CLITICS, isSpellingVariant } from "./slips.js";

/**
 * Two typing slips the typing-slips model wasn't trained on: two neighbouring letters switched, and م for ن or ن
 * for م (AgDR-0039). This finds the word that was meant. The deep check then reads the sentence with that word in
 * it, and suggests the word if the model finds it likelier there than the typed one by `level`.
 */
export interface Switched {
  readonly other: string;
  /** The lead over the typed word that this suggestion needs. */
  readonly level: number;
}

/** The leads needed. Chosen on made sentences and on news and UN text (AgDR-0039). */
export const SWITCH_LEVELS = {
  /** For a common word. */
  common: 0.1,
  /** For a common word, when the typed one can be a word too: with a clitic, or one the vocabulary is missing. */
  known: 0.5,
  /** For a common word, when the typed one is long: that is seldom one switch away from another word by chance. */
  longCommon: 0.05,
  /** For a word that isn't common, when the typed one is long. A short one is left alone. */
  longRare: 0.25,
} as const;
/** The last line of the word list that counts as common. */
export const COMMON_RANK = 20_000;
/** The letters a long word has at least. */
export const LONG_WORD = 6;
const HAMZA_FORMS: Readonly<Record<string, string>> = { ا: "أإآ", و: "ؤ", ي: "ئ" };
const MIN_SWITCH_LENGTH = 4;
const MIN_MEEM_NOON_LENGTH = 3;

/** The words that typing `word` with one of the two slips could have been meant as, dictionary words or not. */
function unswitched(word: string, known: boolean): Set<string> {
  const out = new Set<string>();
  const letters = [...word];
  if (letters.length >= MIN_SWITCH_LENGTH) {
    for (let i = 0; i + 1 < letters.length; i++) {
      out.add([...letters.slice(0, i), letters[i + 1], letters[i], ...letters.slice(i + 2)].join(""));
    }
  }
  if (letters.length >= MIN_MEEM_NOON_LENGTH) {
    letters.forEach((letter, i) => {
      if (letter !== "م" && letter !== "ن") return;
      // نعامل (we treat) is a verb, not a slip for معامل.
      if (known && letter === "ن" && CLITICS.has(word.slice(0, i))) return;
      out.add([...letters.slice(0, i), letter === "م" ? "ن" : "م", ...letters.slice(i + 1)].join(""));
    });
  }
  out.delete(word);
  return out;
}

const PRONOUN = "(?:ه|ها|هم|هن|هما|ني|نا)?";
/** تكتبي, تكتبيه and تكتبين: the verb without its ending is تكتب. */
const FEMININE_PRESENT = new RegExp(`^ت(.{2,})ي(?:ن|${PRONOUN})$`);
/** اكتبي, اكتبيها and حددي: the verb is يكتب, يحدد. */
const FEMININE_IMPERATIVE = new RegExp(`^[اأإ]?(.{2,})ي${PRONOUN}$`);
/** كتبتي and كتبتيه, the spelling of كتبتِ that many people use. */
const FEMININE_PAST = new RegExp(`^(.{2,})تي${PRONOUN}$`);
/** كتابكي and عليكي, for كتابكِ and عليكِ. */
const FEMININE_PRONOUN = /^(.{2,}ك)ي$/;
/** معكن, بيوتهن and كتبتن: the same word to or about men ends in م. */
const PLURAL_ENDING = /^(.+[كهت])ن$/;
/** يكتبن and تكتبن, اكتبن and كتبن: the verb is يكتب. */
const PLURAL_PRESENT = new RegExp(`^[يت](.{2,})ن${PRONOUN}$`);
const PLURAL_VERB = new RegExp(`^[اأإ]?(.{2,})ن${PRONOUN}$`);
/** احملا and لا تحملا, said to two people: the verb is يحمل. */
const DUAL_VERB = /^[اأإيت](.{2,})ا$/;

/**
 * Whether `word` can speak to or about women, or to two people: a known verb or noun with such an ending. These are correct, but few are in
 * the word list, and many are one switch away from a common noun (تقرري, تقرير).
 */
function isAddressForm(word: string, words: WordList): boolean {
  const known = (...forms: string[]): boolean => forms.some((form) => words.rank(form) !== undefined || words.isMore(form));
  const men = PLURAL_ENDING.exec(word)?.[1];
  if (men !== undefined && reading(`${men}م`, words).kind === "strong") return true;
  // أ asks a question: أتكتبين.
  const starts = [...CLITICS].flatMap((clitic) => [clitic, `أ${clitic}`]);
  return starts.some((start) => {
    if (!word.startsWith(start)) return false;
    const rest = word.slice(start.length);
    const verb = [FEMININE_PRESENT, FEMININE_IMPERATIVE, PLURAL_PRESENT, PLURAL_VERB, DUAL_VERB].map((form) => form.exec(rest)?.[1]);
    if (verb.some((stem) => stem !== undefined && known(`ي${stem}`, `ت${stem}`))) return true;
    const past = FEMININE_PAST.exec(rest)?.[1];
    if (past !== undefined && known(past, `${past}ت`)) return true;
    const pronoun = FEMININE_PRONOUN.exec(rest)?.[1];
    return pronoun !== undefined && reading(pronoun, words).kind === "strong";
  });
}

/** `word`, then with ة for a last ه, then each of these with one bare alef given a hamza or a madda. */
function spelledFully(word: string): string[] {
  const endings = word.endsWith("ه") ? [word, `${word.slice(0, -1)}ة`] : [word];
  const hamzas = endings.flatMap((ending) =>
    [...ending].flatMap((letter, i) => (letter === "ا" ? [..."أإآ"].map((hamza) => ending.slice(0, i) + hamza + ending.slice(i + 1)) : [])),
  );
  return [...endings, ...hamzas];
}

/** Whether `word` is a dictionary word with only a hamza, ة or ى left out of it: likelier than a switch (الكبري is الكبرى). */
function onlyLacksHamza(word: string, words: WordList): boolean {
  const last = word.at(-1);
  const ending = last === "ه" ? "ة" : last === "ي" ? "ى" : undefined;
  const one = [...word].flatMap((letter, i) => [...(HAMZA_FORMS[letter] ?? "")].map((form) => word.slice(0, i) + form + word.slice(i + 1)));
  const all = ending === undefined ? one : [word, ...one].map((w) => w.slice(0, -1) + ending).concat(one);
  return all.some((w) => words.rank(w) !== undefined || words.isMore(w));
}

/**
 * The word to weigh against `typed`, or undefined. `typed` is Arabic, without marks. A word of the vocabulary is
 * left alone: in news text the model took too many of them for slips. `current` is the replacement already
 * suggested, if there is one. Often either could be meant (الدخمة: الخدمة or الضخمة), and the model can't tell, so the
 * suggestion stays unless the other word is far more common.
 */
export function switchedWord(typed: string, words: WordList, current?: string): Switched | undefined {
  if (words.rank(typed) !== undefined) return undefined;
  if (current !== undefined && isSpellingVariant(typed, current)) return undefined;
  if (onlyLacksHamza(typed, words) || isAddressForm(typed, words)) return undefined;
  const known = reading(typed, words).kind === "strong";
  let best: { other: string; changes: number; rank: number } | undefined;
  for (const word of unswitched(typed, known)) {
    // A known word is likelier what was meant than one that needs a second mistake to explain it.
    for (const other of known ? [word] : spelledFully(word)) {
      if (other === typed || FINAL_LETTER_INSIDE.test(other)) continue;
      const rank = words.rank(other) ?? (words.isMore(other) ? Infinity : undefined);
      if (rank === undefined) continue;
      const changes = other === word ? 0 : other.endsWith("ة") && other.slice(0, -1) === word.slice(0, -1) ? 1 : 2;
      if (best === undefined || changes < best.changes || (changes === best.changes && rank < best.rank)) best = { other, changes, rank };
    }
  }
  if (best === undefined || best.other === current) return undefined;
  const { other, rank } = best;
  const long = typed.length >= LONG_WORD;
  if (rank > COMMON_RANK && (known || !long)) return undefined;
  if (current !== undefined) {
    // Two words (في الطريق) have no rank to compare with. A single word that has none counts as very rare, also when
    // only its stem is common: counting the stem kept more wrong suggestions than right ones (AgDR-0039).
    if (rank === Infinity || current.includes(" ")) return undefined;
    if (rank * MIN_RANK_RATIO > (words.rank(current) ?? Infinity)) return undefined;
  }
  if (known) return { other, level: SWITCH_LEVELS.known };
  const { common, longCommon, longRare } = SWITCH_LEVELS;
  return { other, level: !long ? common : rank <= COMMON_RANK ? longCommon : longRare };
}
