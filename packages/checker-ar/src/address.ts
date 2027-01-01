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
/** احملا and لا تحملا, said to two people: the verb is يحمل. */
const DUAL_VERB = /^[اأإيت](.{2,})ا$/;

/** أ asks a question, but only of a verb in the present: أتكتبين. Before ل it is a slip for ا (ألعربي). */
const QUESTION = /^أ(?=[تي])/;

/**
 * Whether `word` can speak to or about women, or to two people: a known verb or noun with such an ending. These are
 * correct, but few are in the word list, and many are one switch away from a common word (تقرري, تقرير). This is a
 * wide net: use it only to leave a word alone that nothing else has found fault with.
 */
export function isAddressForm(word: string, words: WordList): boolean {
  const known = (...forms: string[]): boolean => forms.some((form) => words.rank(form) !== undefined || words.isMore(form));
  const men = PLURAL_ENDING.exec(word)?.[1];
  if (men !== undefined && reading(`${men}م`, words).kind === "strong") return true;
  return [...CLITICS, "أ"].some((start) => {
    if (!word.startsWith(start) || (start === "أ" && !QUESTION.test(word))) return false;
    const rest = word.slice(start.length);
    const verb = [FEMININE_PRESENT, FEMININE_IMPERATIVE, PLURAL_PRESENT, PLURAL_VERB, DUAL_VERB].map((form) => form.exec(rest)?.[1]);
    if (verb.some((stem) => stem !== undefined && known(`ي${stem}`, `ت${stem}`))) return true;
    const past = FEMININE_PAST.exec(rest)?.[1];
    if (past !== undefined && known(past, `${past}ت`)) return true;
    const pronoun = FEMININE_PRONOUN.exec(rest)?.[1];
    return pronoun !== undefined && reading(pronoun, words).kind === "strong";
  });
}

/**
 * Common verbs that are left with two letters: قلن, يقلن, قلتن and قلتي from the first list, خذي and خذيها from the
 * second. A rule for every such verb would take الدن and كانن for forms of rare ones.
 */
const SHORT_PAST = "قل|قم|كن|عد|زر|نم|صم|فز|بع|عش|سر|طر|خف|شئ|جئ|رح|ذق|مت|تب|صن|غب|دم|طف|رد|جب";
const SHORT_COMMAND = "خذ|كل|مر|سل|ثق|قف|ضع|دع|صف|عد|رد|مد|شد|هز|لف|جر|ضم|سد|قص|حل|حط|كف|فك|صب|شم|عض|سم|صل|زن|هب";
/** جدن alone is how some write جدا. */
const SHORT_FORM = new RegExp(`^(?:[لس]?[يت](?:${SHORT_PAST}|جد)ن|أجدن|أ?(?:${SHORT_PAST})(?:ن|ت[ني])|(?:${SHORT_COMMAND})ي)${PRONOUN}$`);

const SURE_PRESENT = [/^[لس]?ت(.{3,})ين$/, new RegExp(`^[لس]?ت(.{3,})ي${PRONOUN}$`), new RegExp(`^[لس]?[يت](.{3,})ن${PRONOUN}$`)];
/** Not قالن, though يقال is a verb: that is قلن. Nor حيان: after ا, this ن takes ي (يحيين). */
const SURE_VERB = new RegExp(`^[اأ]?(.{3,})(?:ي|(?<!^.ا.|ا)ن)${PRONOUN}$`);
/** The shortest verb that fits: كتبتن is كتب + تن, not كتبت + ن. */
const SURE_PAST = new RegExp(`^(.{3,}?)(?:ن|ت[ين])${PRONOUN}$`);
/** اطوي: the verb is يطوي. */
const WEAK_COMMAND = new RegExp(`^ا(.{2,})ي${PRONOUN}$`);

/** `word`, and what is left of it without a first و or ف: وكتبن is و + كتبن, but وافقن is a form of وافق. */
const readings = (word: string): string[] => (/^[وف]/.test(word) ? [word, word.slice(1)] : [word]);
const isShortForm = (word: string): boolean => readings(word).some((form) => SHORT_FORM.test(form));

/**
 * Whether `word` is surely such a form: sure enough to overrule a check that already wants another word (AgDR-0040).
 * Its verb has three letters or more and is in the vocabulary, or is one of the common short ones.
 */
export function isSureForm(word: string, words: WordList): boolean {
  const ranked = (...forms: string[]): boolean => forms.some((form) => words.rank(form) !== undefined);
  if (isShortForm(word)) return true;
  const men = PLURAL_ENDING.exec(word)?.[1];
  if (men !== undefined && ranked(`${men}م`)) return true;
  const pronoun = FEMININE_PRONOUN.exec(word)?.[1];
  if (pronoun !== undefined && ranked(pronoun)) return true;
  /** اقرئي: the verb is يقرأ. */
  const verb = (stem: string | undefined): boolean =>
    stem !== undefined && ranked(`ي${stem}`, `ت${stem}`, ...(stem.endsWith("ئ") ? [`ي${stem.slice(0, -1)}أ`] : []));
  return readings(word).some((form) => {
    const present = form.replace(QUESTION, "");
    if (SURE_PRESENT.some((pattern) => verb(pattern.exec(present)?.[1])) || verb(SURE_VERB.exec(form)?.[1])) return true;
    // أكلن: the verb is أكلت, and يأكل has no أ of its own to match. كانن isn't a form of كانت: that is كن.
    // Nor is الولايان one of الولايات, a noun.
    const past = SURE_PAST.exec(form)?.[1];
    if (past !== undefined && !/^ال|ا.?$/.test(past) && ranked(`${past}ت`)) return true;
    const weak = WEAK_COMMAND.exec(form)?.[1];
    return weak !== undefined && ranked(`ي${weak}ي`, `ي${weak}ى`, `ي${weak}و`);
  });
}

/** The letters that may be typed for a hamza, ة or ى: changing one of these is a spelling fix, not another word. */
const BARE_LETTERS = new Set("اوهي");
/** The lead the deep check needs to change a sure form into another word: its wrong changes mostly had less than 7. */
export const ADDRESS_LEAD = 8;

const ENDING = new RegExp(`^[ني]${PRONOUN}$`);
/** Whether only the ending differs: كتبن and كتبت, ونشرنها and ونشرتها. */
function changesEnding(typed: string, other: string): boolean {
  const at = [...typed].findIndex((letter, i) => letter !== other[i]);
  return ENDING.test(typed.slice(at)) && /[تنيى]/.test(other[at] ?? "") && typed.slice(at + 1) === other.slice(at + 1);
}

/**
 * The lead needed to change `typed` into `other`: 0 unless `typed` is a sure form. A hamza, ة or ى that was left out may
 * still be added (ابلغي, أبلغي). Another ending of the same verb (كتبن, كتبت) and a change of a common short form need more than
 * any lead: both words are right.
 */
export function addressLead(typed: string, other: string, words: WordList): number {
  if (isSpellingVariant(typed, other) && [...typed].every((letter, i) => letter === other[i] || BARE_LETTERS.has(letter))) return 0;
  if (!isSureForm(typed, words)) return 0;
  return isShortForm(typed) || changesEnding(typed, other) ? Infinity : ADDRESS_LEAD;
}
