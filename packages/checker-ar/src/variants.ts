/**
 * Spelling variants of words the other parts let through (AgDR-0041): a left-out hamza, ه for ة, and ي or ى for the
 * other. tinyfix-ar doesn't judge a word it doesn't know, or one it knows no other spelling of (الي, مره), and the
 * speller reads متداخله as متداخل with "his".
 */
import { isSureForm } from "./address.js";
import type { AskScores, ContextChoice } from "./context.js";
import { MAX_RANK, MAX_SCORE, MIN_RANK_RATIO, type ContextCandidate, type SpellDetail, type SpellFix, type WordList } from "./spell.js";

/**
 * A listed word is taken for a misspelling only when its variant is this many times more frequent (by rank). مجموعه
 * (its total) is 28 times rarer than مجموعة, and right; الي, مره and غرفه are over 60 times rarer.
 */
export const RARE_WORD_RATIO = 50;
/** From this ratio the sentence isn't asked: no one means "his one" by واحده, which is 187 times rarer than واحدة. */
export const CERTAIN_RATIO = 150;
const MIN_LENGTH = 3;

/** و or ف, then ب, ل or ك, then ال: where a hamza that was left out may follow. */
const BEFORE_ALEF = /^[وف]?(?:[بك]?ال|لل|[بلك])?$/;
/** After ال a noun takes no pronoun, so a final ه can only be ة. */
const ARTICLE = /^[وف]?(?:[بك]?ال|لل)./;

/**
 * The lead at which another word from the deep check takes a variant's place: منضمه is منظمة far more often than منضمة.
 * Its wrong words had leads under 5, and its right ones over 6.
 */
export const OTHER_WORD_LEAD = 5;

interface Variant {
  readonly word: string;
  readonly detail: SpellDetail;
}

/** Each way to write `word` with its left-out hamzas and its ending put right. */
function variants(word: string): Variant[] {
  let out: Variant[] = [{ word, detail: "hamza" }];
  const last = word.at(-1)!;
  const start = word.slice(0, -1);
  if (last === "ه") out.push({ word: `${start}ة`, detail: "taa_marbuta" });
  if (last === "ى") out.push({ word: `${start}ي`, detail: "alif_maqsura" });
  if (last === "ي") out.push({ word: `${start}ى`, detail: "alif_maqsura" });
  /** The same words, and each with the letter at `i` written as each of `letters`. */
  const also = (i: number, letters: string): Variant[] =>
    out.flatMap((v) => [v, ...[...letters].map((letter) => ({ word: v.word.slice(0, i) + letter + v.word.slice(i + 1), detail: "hamza" as const }))]);
  [...word].forEach((letter, i) => {
    if (letter === "ا" && word.length - i >= MIN_LENGTH && BEFORE_ALEF.test(word.slice(0, i))) out = also(i, "أإآ");
  });
  const spelled = out;
  for (let i = 1; i < word.length - 1; i++) {
    const seat = word[i] === "ي" ? "ئ" : word[i] === "و" ? "ؤ" : undefined;
    if (seat !== undefined) out = [...out, ...spelled.map((v) => ({ word: v.word.slice(0, i) + seat + v.word.slice(i + 1), detail: "hamza" as const }))];
  }
  return out.filter((v) => v.word !== word);
}

/** الي, typed for إلى (to) or for إلي (to me): the sentence has to say which. */
const TO = "الي";
const TO_WORDS: readonly Variant[] = [
  { word: "إلى", detail: "alif_maqsura" },
  { word: "إلي", detail: "hamza" },
];
/**
 * How far under إلى the model may score إلي and still mean it. In 555 places where إلى was right, إلي was at least 2.9
 * under it.
 */
export const TO_ME_TOLERANCE = 2.5;

function toCandidates(words: WordList): ContextCandidate[] {
  const listed = TO_WORDS.flatMap((v) => {
    const rank = words.rank(v.word);
    return rank === undefined ? [] : [{ ...v, rank, seen: 0 }];
  });
  return listed.length === TO_WORDS.length ? listed : [];
}

/** إلي when the model finds it likely enough, else إلى. Undefined when `candidates` aren't these two. */
export function chooseTo(candidates: readonly ContextCandidate[], { scores }: AskScores): ContextChoice | undefined {
  if (candidates.length !== TO_WORDS.length || candidates.some((c, i) => c.word !== TO_WORDS[i]!.word)) return undefined;
  const lead = scores[1]! - scores[0]! + TO_ME_TOLERANCE;
  const { word, detail } = candidates[lead > 0 ? 1 : 0]!;
  return { replacement: word, detail, margin: Math.min(Math.abs(lead), MAX_SCORE) };
}

/**
 * The variant of `word` that is a listed word, when there is one or one is clearly the most frequent. A command to a
 * woman has none: امشي is no أمشي without its hamza.
 */
function clearVariant(word: string, words: WordList): { readonly variant: Variant & { readonly rank: number }; readonly ratio: number } | undefined {
  if (word.endsWith("ي") && isSureForm(word, words)) return undefined;
  const [first, second] = variants(word)
    .flatMap((v) => {
      const rank = words.rank(v.word);
      return rank === undefined ? [] : [{ ...v, rank }];
    })
    .sort((a, b) => a.rank - b.rank);
  if (first === undefined) return undefined;
  const ratio = second === undefined ? Infinity : second.rank / first.rank;
  return ratio < MIN_RANK_RATIO ? undefined : { variant: first, ratio };
}

/**
 * The words the sentence has to choose for `word`, if any: إلى or إلي for الي, and for a rare listed word its variant
 * that is RARE_WORD_RATIO times more frequent. Such a word can be right (منطقه, his logic), so the model must prefer
 * the variant.
 */
export function variantCandidates(word: string, words: WordList): ContextCandidate[] {
  if (word === TO) return toCandidates(words);
  const own = word.length < MIN_LENGTH ? undefined : words.rank(word);
  const found = own === undefined ? undefined : clearVariant(word, words);
  if (own === undefined || found === undefined || own / found.variant.rank < RARE_WORD_RATIO) return [];
  return [{ ...found.variant, seen: 0 }];
}

/**
 * The listed word that `word` is a misspelling of, when that is far likelier than `word` itself:
 * - `word` is listed: the variant is CERTAIN_RATIO times more frequent;
 * - `word` is unknown, and ه would be ة: the same word without the ending isn't listed, or is rarer than the variant
 *   (so مقرره, "his rapporteur", is left alone);
 * - `word` is unknown, and ي or ى would be the other: the variant is a common word (MAX_RANK), since تدنى is a word
 *   the list is missing;
 * - `word` is unknown and only a hamza was left out: always.
 * A known misspelling is tinyfix-ar's to judge, and الي is chosen in context.
 */
export function variantFix(word: string, words: WordList): SpellFix | undefined {
  if (word.length < MIN_LENGTH || word === TO || words.isMore(word)) return undefined;
  const own = words.rank(word);
  if (own === undefined && words.inVocabulary(word)) return undefined;
  const last = word.at(-1)!;
  const stem = words.rank(word.slice(0, -1));
  const likely = (variant: string, rank: number): boolean => {
    if (own !== undefined) return own / rank >= CERTAIN_RATIO;
    if (variant.endsWith(last)) return true;
    return last === "ه" ? ARTICLE.test(word) || stem === undefined || stem > rank : rank <= MAX_RANK;
  };
  const found = clearVariant(word, words);
  if (found === undefined || !likely(found.variant.word, found.variant.rank)) return undefined;
  return { replacement: found.variant.word, detail: found.variant.detail, score: Math.min(MAX_SCORE, Math.log2(found.ratio)) };
}
