/**
 * أن for إن after a verb of saying: قال إن الأمر بسيط (AgDR-0045). Both are words, so the words around decide. أن stays
 * before a verb (قال له أن يذهب) and when it may belong to another word (قال المهم أن الجميع بخير).
 */
import { MAX_SCORE, type SpellFix, type WordList } from "./spell.js";

const set = (words: string): ReadonlySet<string> => new Set(words.split(" "));

/** أن and ان, alone or with a pronoun. */
export const THAT = /^[اأ]ن(|ه|ها|هم|هن|هما|ي|ني|نا|ك|كم|كن|كما)$/;
/** قال, قالت, يقول, سيقولون, قيل, يقال, قائلا. Not قل, which may be "rarely" (قل أن تجد), nor قول. */
const SAY = /^[وف]?(?:قال(?:|ت|وا|ا|تا)|قل(?:ت|نا|تم)|قيل|يقال|س?(?:[يتنأ]قول|[يت]قول(?:ون|ين|وا|ي|ان))|قائل(?:|ا|ة|ين))$/;
/**
 * One of these shortly before the verb of saying makes it part of a longer sentence, whose subject أن belongs to:
 * السبب كما قال الوزير أن, أقل ما يمكن أن يقال أن.
 */
const WITHIN = /^[وف]?(?:[كب]?ما|مما|فيما|عما|حسبما|مثلما|الذي|التي|الذين|حسب|وفق)$/;
/** How many words before the verb of saying are read for one. */
const WITHIN_WORDS = 5;
/** The words before أن that the rule needs: a speaker, a listener, the verb and those. */
export const INNA_CONTEXT = 3 + WITHIN_WORDS;
/** كل and من are also commands: قال له أن كل طعامك. */
const COMMAND = set("كل من");
const TO_THEM = /^ل(?:ه|ها|هم|هن|هما)$/;
const TO_SOMEONE = /^ل(?:ي|ك|ه|ها|هم|هن|هما|نا|كم|كن)$/;
/** Who may speak. Other nouns may open the speech itself: قال الحقيقة أن, قال المهم أن. */
const PEOPLE = set(
  "المدير المديرة الطبيب الطبيبة المعلم المعلمة المدرس المدرسة الأستاذ الأستاذة الاستاذ الاستاذة الدكتور الدكتورة الوزير الوزيرة الرئيس الملك " +
    "الأمير المحامي القاضي الضابط الشرطي السائق البائع التاجر الجار الجارة الرجل المرأة الولد البنت الطفل الطفلة الشاب الفتاة الشيخ الإمام " +
    "الناس الأطباء العلماء الخبراء المعلمون الطلاب الجيران الأولاد الأطفال البعض الكاتب الصحفي المذيع المتحدث المسؤول المهندس الموظف الموظفة " +
    "المدرب اللاعب الحارس الطالب الطالبة الأب الأم الجد الجدة الأخ الأخت الزوج الزوجة العم الخال الممرض الممرضة العامل صاحبي زميلي زميلتي " +
    "أبي ابي أمي امي أخي اخي أختي اختي والدي والدتي جدي جدتي عمي خالي عمتي خالتي ابني ابنتي زوجي زوجتي صديقي صديقتي أبوه أبوها والده والدها أمه أمها " +
    "والدته والدتها أخوه أخوها صديقه صديقته زوجها زوجته محمد أحمد احمد محمود خالد عمر عثمان حسين إبراهيم ابراهيم يوسف عبدالله فهد " +
    "سلمان ناصر فاطمة عائشة مريم خديجة زينب سارة ليلى نورة منى هدى سلمى",
);
/** Words that open a statement after a bare أن. So does a noun with ال. */
const STATEMENT = set(
  "هذا هذه ذلك تلك هؤلاء هناك هنالك كل جميع بعض معظم أغلب لكل لدي لديه لديها لديهم لدينا في على من " +
    "أبي أمي أخي أختي والدي والدتي ابني ابنتي زوجي زوجتي صديقي صديقتي محمد محمود خالد إبراهيم يوسف فاطمة مريم",
);

/** Whether a noun starts here. Not in أن التزم, أن العب: يلتزم and يلعب are words. */
function opensStatement(word: string, words: WordList): boolean {
  if (STATEMENT.has(word)) return true;
  const verb = `ي${word.slice(1)}`;
  return /^ال.../.test(word) && words.rank(word) !== undefined && words.rank(verb) === undefined && !words.isMore(verb);
}

const isPerson = (word: string): boolean => PEOPLE.has(word) || (word.startsWith("لل") && PEOPLE.has(`ا${word.slice(1)}`));

/** `word` as إن, when the words before it (`context`, the nearest first) say who said so and `after` opens a statement. */
export function innaFix(word: string, context: readonly string[], after: string | undefined, words: WordList): SpellFix | undefined {
  const pronoun = THAT.exec(word)?.[1];
  if (pronoun === undefined) return undefined;
  let at = 0;
  if (context[at] !== undefined && isPerson(context[at]!)) at++;
  if (context[at] !== undefined && TO_SOMEONE.test(context[at]!)) at++;
  if (!SAY.test(context[at] ?? "") || context.slice(at + 1, at + 1 + WITHIN_WORDS).some((w) => WITHIN.test(w))) return undefined;
  if (pronoun === "" && COMMAND.has(after ?? "") && context.slice(0, at).some((w) => TO_THEM.test(w))) return undefined;
  if (pronoun === "" && (after === undefined || !opensStatement(after, words))) return undefined;
  return { replacement: `إن${pronoun}`, detail: "hamza", score: MAX_SCORE };
}
