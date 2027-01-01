/**
 * "I" verbs typed without their hamza (AgDR-0042). اشغل alone is a correct command, so the other parts leave it. After
 * words such as أن, لم or أنا a command can hardly stand, and it is أشغل.
 */
import type { SpellFix, WordList } from "./spell.js";
import { MAX_SCORE } from "./spell.js";

const set = (words: string): ReadonlySet<string> => new Set(words.split(" "));
/** After these a verb in the present follows, never a command or a past verb of someone else. */
const PRESENT_FOLLOWS = set(
  "لم ولم فلم لن ولن فلن سوف وسوف فسوف كي لكي انا أنا وانا وأنا فانا فأنا زلت " +
    "بدأت وبدأت فبدأت خرجت وخرجت جلست وجلست وقفت ووقفت ظللت وظللت رحت ورحت صرت وصرت",
);
/** After these a past verb may follow too: لا انقطع خيرك, لا باع ولا اشترى. */
const NOT = set("لا ولا فلا");
/** And after these: بعد أن انتقل. */
const THAT = set("ان أن وان وأن بأن بان حتى حتي");
/** أن after these may open a command: أوحى إليه أن اصنع, أشرت له أن اسكت. After إلى and a name too. */
const TO_SOMEONE = /^(?:[اإ]لي(?:|ه|ها|هم|هن|هما|ك|كم|كن|كما|نا)|ل(?:ه|ها|هم|هن|هما))$/;
const TO = set("إلى الى");
/** After these and أن only "I" can follow: أريد أن انتظر, طلب مني أن اتصل, قبل أن اتصل. */
const I_WANT_THAT = set(
  "اريد أريد واريد وأريد اردت أردت واردت وأردت احب أحب اود أود احاول أحاول حاولت وحاولت قررت وقررت استطيع أستطيع استطعت " +
    "اتمنى أتمنى تمنيت نسيت مني منى يمكنني يمكننى علي قبل وقبل",
);
/** After these and أن comes what has happened: بعد أن اشترى, often typed اشتري. */
const AFTER_THAT = set("بعد وبعد منذ ومنذ");
/** A form no past verb has: استطيع (he could is استطاع), and اشتري (he bought is اشترى). */
const PRESENT_ONLY = /^(?:ست.ي.(?:هما|ها|هم|هن|ك|ه)?|.ت.ي|ست..ي|ن..ي)$/;
/** After لا these are hardly ever the past. */
const I_DO_NOT: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ["اعتقد", NOT],
  ["احتاج", set("لا")],
]);
const WAS = set("كنت وكنت فكنت");
/** كنت after these, or after one of them and ما, says where someone was, and anyone's verb may follow: حيث كنت انتظرني. */
const WHEREVER = set("حيث حيثما اين أين اينما أينما كيفما متى");

/** Endings only "you" and "they" have: اذهبوا, اتفقا, اتفقتم. And a foreign name: ايفان. */
const NOT_I = /(?:[^هن]ا|.{4}ت[من])$|^اي/;
/** Nouns that start with a bare alef, by what follows it: ابن, اسم, امرأة, اثنان. */
const NOUN = /^(?:بن|سم|مر[أؤئ]|ثن|ست$)/;
/** What follows the alef when the word starts with ال: a noun (الحق), unless a pronoun shows it is a verb (المسها). */
const ARTICLE = /^ل/;
const PRONOUN = /^(.{3,}?)(?:هما|ها|هم|هن|ني|نا|ك|ه)$/;
/** What follows the alef in most past verbs that have one: انتقل, استخدم, اجتمع and اهتز, اصطدم, ازدهر. */
const PAST = /^(?:ن...|ست..|.ت.|[صض]ط.|زد.)/;
/** Plain verbs whose second letter is ت look the same but have no such past verb: اكتب, افتحها. */
const PLAIN = /^(?:كتب|كتم|قتل|فتح|ختم|ستر|بتر|هتف|عتب)(?:هما|ها|هم|هن|ني|نا|ك|ه)?$/;
/**
 * Past verbs the vocabulary may lack with ت: those with a doubled letter at the end (انجر), colours (احمر) or a doubled
 * second letter (اتبع, اطلع).
 */
const SHORT_PAST = /^(?:ت(?:بع|خذ|صل|هم|جه|فق|ضح|سع|سم|صف|حد|كل|زن|كأ|قى)|طلع|طرد|طمأن|دعى|دخر|ن(?:ضم|شق|حل|صب|فض|قض|كب|سد|فك|جر|حط|دس|هد|هل|صد|كف|سل|شد|زج)|حمر|صفر|خضر|سود|بيض|زرق|سمر|شقر|حول|عوج|غبر)$/;

/**
 * Whether the word, ا and `rest`, may be a past verb: one of those shapes, or a word that also exists with the ت of
 * "she" (اهتزت, احمرت, اتبعت), which no command or "I" verb takes. Only in the vocabulary: the larger list has slips
 * such as اشغلت.
 */
function maybePast(rest: string, ranked: (form: string) => boolean): boolean {
  if (PLAIN.test(rest)) return false;
  const bare = PRONOUN.exec(rest)?.[1];
  const withTaa = (stem: string): boolean => ranked(`ا${stem.endsWith("ى") ? stem.slice(0, -1) : stem}ت`);
  return PAST.test(rest) || [rest, bare].some((stem) => stem !== undefined && (SHORT_PAST.test(stem) || withTaa(stem)));
}

/** Whether only the present can follow, never a past verb of someone else. `earlier` and `first` stand before `before`. */
function onlyPresent(rest: string, before: string, earlier = "", first = ""): boolean {
  if (WAS.has(before)) return !WHEREVER.has(earlier === "ما" ? first : earlier);
  if (PRESENT_FOLLOWS.has(before) || I_DO_NOT.get(`ا${rest}`)?.has(before)) return true;
  if (THAT.has(before) && before !== "حتى" && before !== "حتي" && I_WANT_THAT.has(earlier)) return true;
  return PRESENT_ONLY.test(rest) && before !== "حتى" && before !== "حتي" && !AFTER_THAT.has(earlier);
}

/** `word` with its hamza, when the words before it (`context`, the nearest first) show it is an "I" verb. */
export function iVerbFix(word: string, context: readonly string[], words: WordList): SpellFix | undefined {
  const [before, earlier = "", first = ""] = context;
  if (before === undefined || !word.startsWith("ا") || word.length < 3 || NOT_I.test(word)) return undefined;
  const that = THAT.has(before);
  if (!that && !NOT.has(before) && !WAS.has(before) && !PRESENT_FOLLOWS.has(before)) return undefined;
  if (that && (TO_SOMEONE.test(earlier) || TO.has(first))) return undefined;
  const ranked = (form: string): boolean => words.rank(form) !== undefined;
  const known = (form: string): boolean => ranked(form) || words.isMore(form);
  const rest = word.slice(1);
  const present = onlyPresent(rest, before, earlier, first);
  // اخرجن, a command to women: both يخرجن and يخرج are words.
  if (that && /^.{3,}ن$/.test(rest) && known(`ي${rest.slice(0, -1)}`)) return undefined;
  if (NOUN.test(rest) || (ARTICLE.test(rest) && !PRONOUN.test(rest))) return undefined;
  if (!present && maybePast(rest, ranked)) return undefined;
  /** Two letters are too few to trust the larger list, or a word that may be a noun. */
  const isVerb = (form: string): boolean => (form.length > 2 ? known(`ي${form}`) : !that && ranked(`ي${form}`));
  const commoner = (a: string, b: string): boolean => (words.rank(`ي${a}`) ?? Infinity) < (words.rank(`ي${b}`) ?? Infinity);
  // اشترى for أشتري: both يشتري and يشترى are words, and the commoner one is meant. ابقى stays with يبقى, and اتقى is
  // also "more pious".
  const withYaa = rest.endsWith("ى") && rest !== "تقى" ? `${rest.slice(0, -1)}ي` : undefined;
  const yaaMeant = present && withYaa !== undefined && isVerb(withYaa) && (!isVerb(rest) || commoner(withYaa, rest));
  const verb = yaaMeant ? withYaa : isVerb(rest) ? rest : undefined;
  return verb === undefined ? undefined : { replacement: `أ${verb}`, detail: "hamza", score: MAX_SCORE };
}
