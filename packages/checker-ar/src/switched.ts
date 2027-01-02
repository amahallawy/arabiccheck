import { isAddressForm } from "./address.js";
import { FINAL_LETTER_INSIDE, hasSeatedHamza, MIN_RANK_RATIO, reading, type WordList } from "./spell.js";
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
/** For a switched word the lists only know without its ending (ضحنكا). */
const MIN_FORM_LENGTH = 5;
/** How a present-tense verb starts, where نا is "us": يعقنا (he disobeys us) is right, and not يقعنا. */
const MAY_BE_PRESENT = /^[وف]?[سل]?[أنيت]/;

/** `word` with each two neighbouring letters switched. */
function switches(word: string): Set<string> {
  const out = new Set<string>();
  const letters = [...word];
  if (letters.length < MIN_SWITCH_LENGTH) return out;
  for (let i = 0; i + 1 < letters.length; i++) {
    out.add([...letters.slice(0, i), letters[i + 1], letters[i], ...letters.slice(i + 2)].join(""));
  }
  out.delete(word);
  return out;
}

/**
 * A common word with the نا of "we" that the lists lack, for a typed word that can't be read as correct: ضحنكا for ضحكنا
 * (AgDR-0046). Not for a word that may be a present-tense verb. With other endings more correct words were changed than wrong ones: خارطات became خاطرات.
 */
function switchedWeForm(typed: string, words: WordList): string | undefined {
  if (typed.length < MIN_FORM_LENGTH || MAY_BE_PRESENT.test(typed) || reading(typed, words).kind !== "unknown") return undefined;
  let best: { word: string; rank: number } | undefined;
  for (const word of switches(typed)) {
    const stem = /^[وف]?(.{3,})نا$/.exec(word)?.[1];
    const rank = stem === undefined || FINAL_LETTER_INSIDE.test(word) ? undefined : words.rank(stem);
    if (rank !== undefined && rank <= COMMON_RANK && (best === undefined || rank < best.rank)) best = { word, rank };
  }
  return best?.word;
}

/** The words that typing `word` with one of the two slips could have been meant as, dictionary words or not. */
function unswitched(word: string, known: boolean): Set<string> {
  const out = switches(word);
  const letters = [...word];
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
  // أنبائهم (their news) is right, and not أبنائهم.
  if (hasSeatedHamza(typed, words)) return undefined;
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
  if (best === undefined) {
    const form = current === undefined ? switchedWeForm(typed, words) : undefined;
    return form === undefined ? undefined : { other: form, level: SWITCH_LEVELS.longRare };
  }
  if (best.other === current) return undefined;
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
