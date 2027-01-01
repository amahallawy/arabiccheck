/**
 * "I" verbs typed without their hamza (AgDR-0042). اشغل alone is a correct command, so the other parts leave it. After
 * words such as أن, لم or أنا there can be no command, and it is أشغل.
 */
import type { SpellFix, WordList } from "./spell.js";
import { MAX_SCORE } from "./spell.js";

const set = (words: string): ReadonlySet<string> => new Set(words.split(" "));
/** After these a verb in the present follows, never a command or a past verb of someone else. */
const PRESENT_FOLLOWS = set(
  "لم ولم فلم لن ولن فلن لا فلا سوف وسوف فسوف كي لكي انا أنا وانا وأنا فانا فأنا كنت وكنت فكنت زلت " +
    "بدأت وبدأت فبدأت خرجت وخرجت جلست وجلست وقفت ووقفت ظللت وظللت رحت ورحت صرت وصرت",
);
/** After these a past verb may follow too: بعد أن انتقل, لا باع ولا اشترى. */
const PRESENT_OR_PAST = set("ان أن وان وأن بأن بان حتى حتي ولا");

const PRONOUN = "(?:ها|هم|هن|هما|ني|نا)";
/** Nouns that start with a bare alef, by what follows it: ابن, اسم, امرأة, اثنان. */
const NOUN = /^(?:بن|سم|مر[أؤئ]|ثن|ست$)/;
/** What follows the alef in a past verb that has one: انتقل, استخدم, اجتمع, اصطدم, ازدهر. */
const PAST = /^(?:ن...|ست..|.ت..|[صض]ط.|زد.)/;
/** The same with a doubled letter, listed since اترك, اطلب, افتح and انقل look like them: اتخذ, اطلع, اهتم, انضم. */
const DOUBLED_PAST =
  /^(?:ت(?:خذ|فق|هم|جه|سع|صل|حد|ضح|كل|زن|سم|صف|قى)|طلع|طم|دعى|دخر|(?:هتم|حتل|متد|رتد|شتد|حتج|عتد|غتر|ختل|لتف|بتل|قتص|نضم|نشق|نحل|نصب|نفض|نقض|نكب|نسد)(?:ت|وا|ا|ه|ها|هم)?$)/;
/** What follows the alef when the word starts with ال: a noun (الحق), unless a pronoun shows it is a verb (المسها). */
const ARTICLE = /^ل/;
const WITH_PRONOUN = new RegExp(`^.{3,}${PRONOUN}$`);

/** `word` with its hamza, when the word before it (`before`) shows it is an "I" verb. */
export function iVerbFix(word: string, before: string | undefined, words: WordList): SpellFix | undefined {
  if (before === undefined || !word.startsWith("ا") || word.length < 3) return undefined;
  const rest = word.slice(1);
  const present = PRESENT_FOLLOWS.has(before);
  if (!present && !(PRESENT_OR_PAST.has(before) && !PAST.test(rest) && !DOUBLED_PAST.test(rest))) return undefined;
  if (NOUN.test(rest) || (ARTICLE.test(rest) && !WITH_PRONOUN.test(rest))) return undefined;
  const ranked = (form: string): boolean => words.rank(form) !== undefined;
  const known = (form: string): boolean => ranked(form) || words.isMore(form);
  /** Two letters are too few to trust the larger list, or a word that may be a noun. */
  const isVerb = (form: string): boolean => (form.length > 2 ? known(`ي${form}`) : present && ranked(`ي${form}`));
  const commoner = (a: string, b: string): boolean => (words.rank(`ي${a}`) ?? Infinity) < (words.rank(`ي${b}`) ?? Infinity);
  // اشترى for أشتري: both يشتري and يشترى are words, and the commoner one is meant. ابقى stays with يبقى.
  const withYaa = rest.endsWith("ى") ? `${rest.slice(0, -1)}ي` : undefined;
  const yaaMeant = present && withYaa !== undefined && isVerb(withYaa) && (!isVerb(rest) || commoner(withYaa, rest));
  const verb = yaaMeant ? withYaa : isVerb(rest) ? rest : undefined;
  return verb === undefined ? undefined : { replacement: `أ${verb}`, detail: "hamza", score: MAX_SCORE };
}
