/**
 * Verbs about "they" typed without their silent final ا: كتبو for كتبوا (AgDR-0044). Correct words end in و too: a plural
 * noun before another (لاعبو الفريق), a verb such as يدعو, and names.
 */
import { MAX_RANK, MAX_SCORE, type ContextCandidate, type SpellFix, type WordList } from "./spell.js";

/** A verb in the present: ليشاهدو, ستكتبو. */
const PRESENT = /^[وف]?[لس]?[يت]..+و$/;
/** With two letters before the و it may be a verb of one person: يصحو, تطفو. */
const ONE_PERSON = /^[وف]?[لس]?[يت]..و$/;
/** So may one about "I" or "we", if يصبو is a word: نصبو. The past نشرو has no يشرو. */
const I_OR_WE = /^([وف]?[لس]?)[نأ](?=..و$)/;
/** ادعو is أدعو (I call) or ادعوا (call!), and ارجو likewise. */
const I_VERB = /^[وف]?ا..و$/;
/** Names whose ا makes another (Samoa, Papua, Joshua) or that look like a verb (لكانو, to Kano), and
 * nouns: تاجرو السلاح, تابعو السلطان. */
const NAMES = new Set("سامو بابو جوشو فرانسو أونرو كاشيو كورتو تاجرو تابعو لكانو ولكانو فلكانو".split(" "));
/** A name such as أوكيناو: no verb ends so. */
const FOREIGN = /^ال|او$/;
/** طالبو اللجوء (seekers) and دافعو الضرائب look like the verbs طالبوا and دافعوا. شاهدو is hardly ever the noun. */
const DOER = /^[وف]?(?!شاهد).ا..$/;
/** With three letters before the و it may be "his" in dialect: قلبو for قلبه. */
const SHORT = /^[وف]?...$/;
/** A command (اجعلو, قولو) without its ا, and a past verb with ت (تزوجو), for the same verb with ي. */
const COMMAND = /^([وف]?)ا(?=...)/;
const WITH_TAA = /^([وف]?)ت(?=...)/;

/** كانو is 60 times rarer than كانوا, and وكانو 28 times. The next, فازو, is 9 times, and may be a name. */
const LISTED_RATIO = 20;

/** After these comes a verb, or a word about them: كانو is كانوا. */
const THEY_BEFORE = new Set(
  ("هم وهم لانهم لأنهم ولانهم ولأنهم انهم أنهم إنهم وانهم وأنهم وإنهم كانهم كأنهم وكانهم وكأنهم لكنهم ولكنهم الذين والذين ممن عندما وعندما حينما كلما طالما مهما").split(" "),
);
/** The city can follow these too (لو كانو أقرب), so the next word must be about them: إذا كانو موجودين. */
const IF_BEFORE = new Set("لو ولو اذا إذا فاذا فإذا واذا وإذا بينما وبينما".split(" "));
const PLURAL = /..(ون|ين)$/;
/**
 * At the start such a verb after it says so: كانو يلعبون. So it does for وكانو after another verb about them (ضحكوا وكانو
 * يلعبون), but not for كانو, which may be where they went: الذين زاروا كانو يعرفون. Nor in أهالي كانو يتحدثون.
 */
const THEY_AFTER = /^ي..+ون$/;
const THEY_VERB_BEFORE = /..وا$|^ي..+ون$/;

/**
 * `word` with its final ا, for the sentence to judge, when `word` is listed but far rarer, and the word before or after
 * it speaks for the verb: كانو is also a city. `before` is undefined at the start of a sentence.
 */
export function theyVerbCandidates(word: string, before: string | undefined, after: string | undefined, words: WordList): ContextCandidate[] {
  const next = after ?? "";
  const they =
    before === undefined || (word.startsWith("و") && THEY_VERB_BEFORE.test(before))
      ? THEY_AFTER.test(next)
      : THEY_BEFORE.has(before) || (IF_BEFORE.has(before) && PLURAL.test(next));
  const own = they && word.endsWith("و") ? words.rank(word) : undefined;
  const rank = own === undefined ? undefined : words.rank(`${word}ا`);
  return own === undefined || rank === undefined || own / rank < LISTED_RATIO ? [] : [{ word: `${word}ا`, detail: "alif_fariqa", rank, seen: 0 }];
}

/** `word` with its final ا, when it can only be a verb about "they". Not for a listed word: the sentence has to say. */
export function theyVerbFix(word: string, words: WordList): SpellFix | undefined {
  if (word.length < 4 || !word.endsWith("و") || words.rank(word) !== undefined || NAMES.has(word) || FOREIGN.test(word) || I_VERB.test(word)) return undefined;
  const ranked = (form: string): boolean => words.rank(form) !== undefined;
  const known = (form: string): boolean => ranked(form) || words.isMore(form);
  const stem = word.slice(0, -1);
  const full = `${word}ا`;
  const rank = words.rank(full);
  // فاعتذرو: the lists have اعتذروا, without the ف.
  if (/^[وف]/.test(word) && !known(full) && !known(word)) {
    const inner = theyVerbFix(word.slice(1), words);
    return inner && { ...inner, replacement: full };
  }
  const fix: SpellFix = { replacement: full, detail: "alif_fariqa", score: MAX_SCORE };
  if (I_OR_WE.test(word) && known(word.replace(I_OR_WE, "$1ي"))) return undefined;
  if (ONE_PERSON.test(word)) return rank !== undefined && rank <= MAX_RANK && !words.isMore(word) ? fix : undefined;
  const sheForm = known(`${stem}ت`);
  const withYaa = known(`ي${stem}`) || known(stem.replace(COMMAND, "$1ي")) || known(stem.replace(WITH_TAA, "$1ي"));
  if (PRESENT.test(word) && (known(`${stem}ون`) || sheForm || withYaa) && known(stem) && known(full)) return fix;
  // لاعبون is a word, so لاعبو may be one. The larger list also has لعبون, but لعبوا is a listed word.
  if (ranked(`${stem}ون`) || (rank === undefined && known(`${stem}ون`))) return undefined;
  // The larger list has slips, and some are words it doesn't know as such: the verb must also exist with the ت of "she".
  if (DOER.test(stem) && known(stem.replace(/^([وف]?)(?=.ا..$)/, "$1ال"))) return undefined;
  if (SHORT.test(stem) && (words.rank(`${stem}ه`) ?? Infinity) < (rank ?? Infinity)) return undefined;
  // A name such as جوشو has neither form.
  return (rank !== undefined && (sheForm || withYaa)) || (!words.isMore(word) && known(full) && sheForm) ? fix : undefined;
}
