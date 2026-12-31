import { CLITICS, isSpellingVariant } from "./slips.js";
import { reading, type WordList } from "./spell.js";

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
const PLURAL_PAST = new RegExp(`^([أآ].{2,})ن${PRONOUN}$`);
/** احملا and لا تحملا, said to two people: the verb is يحمل. */
const DUAL_VERB = /^[اأإيت](.{2,})ا$/;

/** The shortest verb that makes a `sure` form: with two letters, الدن and كانن look like forms of rare verbs. */
const SURE_STEM = 3;

/**
 * Whether `word` can speak to or about women, or to two people: a known verb or noun with such an ending. These are
 * correct, but few are in the word list, and many are one slip away from a common word (تقرري, تقرير). With `sure`,
 * only a verb of three letters or more that the vocabulary has makes one, and no form for two people counts: enough
 * to overrule a check that already wants another word (AgDR-0040).
 */
export function isAddressForm(word: string, words: WordList, sure = false): boolean {
  const known = (stem: string, ...forms: string[]): boolean =>
    (!sure || stem.length >= SURE_STEM) && forms.some((form) => words.rank(form) !== undefined || (!sure && words.isMore(form)));
  const men = PLURAL_ENDING.exec(word)?.[1];
  if (men !== undefined && (sure ? words.rank(`${men}م`) !== undefined : reading(`${men}م`, words).kind === "strong")) return true;
  // فزتن: few forms in تم are in the vocabulary, but فزت is.
  if (men?.endsWith("ت") && men.length > 2 && words.rank(men) !== undefined) return true;
  // أ asks a question: أتكتبين.
  const starts = [...CLITICS].flatMap((clitic) => [clitic, `أ${clitic}`]);
  return starts.some((start) => {
    if (!word.startsWith(start)) return false;
    const rest = word.slice(start.length);
    const forms = [FEMININE_PRESENT, FEMININE_IMPERATIVE, PLURAL_PRESENT, PLURAL_VERB, ...(sure ? [] : [DUAL_VERB])];
    const verb = forms.map((form) => form.exec(rest)?.[1]);
    if (verb.some((stem) => stem !== undefined && known(stem, `ي${stem}`, `ت${stem}`))) return true;
    // أكلن: the verb is أكلت, and يأكل has no أ of its own to match.
    const women = PLURAL_PAST.exec(rest)?.[1];
    if (women !== undefined && known(women, `${women}ت`)) return true;
    const past = FEMININE_PAST.exec(rest)?.[1];
    if (past !== undefined && known(past, past, `${past}ت`)) return true;
    const pronoun = FEMININE_PRONOUN.exec(rest)?.[1];
    return pronoun !== undefined && reading(pronoun, words).kind === "strong";
  });
}

/** The letters that may be typed for a hamza, ة or ى: changing one of these is a spelling fix, not another word. */
const BARE_LETTERS = new Set("اوهي");

/**
 * Whether changing `typed` to `replacement` turns a `sure` form into another word (كتبن, كتبت). A hamza, ة or ى that was
 * left out may still be added (ابلغي, أبلغي).
 */
export function losesAddressForm(typed: string, replacement: string, words: WordList): boolean {
  const spelling = isSpellingVariant(typed, replacement) && [...typed].every((letter, i) => letter === replacement[i] || BARE_LETTERS.has(letter));
  return !spelling && isAddressForm(typed, words, true);
}
