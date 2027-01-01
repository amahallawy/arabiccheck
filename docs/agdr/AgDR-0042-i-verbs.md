# AgDR-0042: Add the hamza to "I" verbs when the word before rules out a command

**Status**: Proposed · **Date**: 2027-01-01 · **Decided by**: Claude · **Issue**: #101 · **Extends**: AgDR-0010, AgDR-0041

## Context

`اشغل` for `أشغل` (I turn on) is left alone, because the same letters are a correct
command: "turn on!". On a new test text by the owner this was the largest group of
missed mistakes, 14 of 76. Many of these `أ` forms aren't in the vocabulary either
(`أهز`, `أخفيه`), so no frequency can be compared.

After some words a command can hardly stand. After `أن`, `لم`, `لا` and `أنا` comes a
verb in the present or a noun, and after some of them a past verb.

## Options

| Option | For | Against |
|---|---|---|
| Ask tinyfix-ar in the sentence | It reads the whole sentence | It can't score words outside its vocabulary, which many of these are |
| Train the deep check on them | Would cover more sentences | About 6 hours of training, and it would weigh likelihood where grammar already decides |
| **Look at the word before** | Grammar decides, no model run | Only works right after a listed word |

## Decision

A first step in the speller, in `i-verbs.ts`. A word that starts with a bare `ا` gets
`أ` when all of these hold:

- **The word right before is listed**, with only spaces between: `لا، اكتب` stays.
- **The same verb with `ي` is known** (`يشغل`). With two letters after the `ا` it must be
  in the vocabulary itself, and `أن` and `حتى` don't count.
- **It isn't a noun or a name that starts with a bare alef**: `ابن`, `اسم`, `امرأة`,
  `ايفان`, or a word with `ال` (`الحق`), unless a pronoun shows it is a verb (`المسها`).
- **It hasn't an ending only "you" or "they" have**: `اذهبوا`, `اتفقا`.
- **It can't be a past verb**, where one may follow:

| The word before | What may follow | Past verbs |
|---|---|---|
| `لم`, `لن`, `سوف`, `كي`, `أنا`, `كنت`, `بدأت` and a few like them | only the present | not asked. `حيث كنت` is treated like `لا` |
| `لا`, `ولا`, `فلا` | also a past verb: `لا باع ولا اشترى` | left alone |
| `أن`, `حتى` | also a past verb: `بعد أن اهتز` | left alone |

A word may be a past verb when it has the shape of one (`انتقل`, `اهتز`, `احمر`, `اتبع`)
or when the vocabulary has it with the `ت` of "she" (`اتخذت`). No command or "I" verb
takes that `ت`. The larger word list isn't asked: it has slips such as `اشغلت`.

After `إليه أن` and the like a command often follows (`أوحى إليه أن اصنع`), so nothing
is changed there.

After `لم` or `أنا`, `اشترى` becomes `أشتري`, since `يشتري` is commoner than `يشترى`. After
`لا` it stays, since it may be the past.

**Review found the first version wrong.** It took a past verb to be impossible after
`لا`, and knew too few of their shapes. It changed 54 words in about 190 correct
sentences, such as `بعد أن اهتز المبنى`, `أن اذهبوا` and `غضب حتى احمر وجهه`. Now 2 of
those are left, both a command quoted without a comma: `قلت له لا اجلس هنا`.

## Results

| | Before | Now |
|---|---|---|
| The owner's fourth test text, 340 mistakes | 263 (77.4%) | 270 (79.4%) |
| Precision on it | 92.0% | 92.5% |
| The owner's third test text, 333 mistakes | 277 (83.2%) | 278 (83.5%) |
| The owner's second test text, 368 mistakes | 297 (80.7%) | 299 (81.2%) |
| `ar-errors`, `ar-owner-text`, `ar-owner-1000` fixed | 179, 609, 253 | the same |
| False alarms on the marked and clean sets | | the same |

**The fourth text is no longer a fair test**: its missed words showed what to
build. 77.4% is the fair figure, for the version before this.

News and UN text, 271,369 words: 1 new suggestion, and it is right. That text has few
"I" verbs, so it says little about them. Claude also wrote 82 correct sentences
around these words, with commands, past verbs and nouns. The rule flags two words in
them, both commands right after `أن`. The sentences, and the reviewer's, led to parts
of the rule, so they are no longer a fair test of it.

## Consequences

- A command right after `أن` is changed unless a word such as `إليه` comes before:
  `ناديته أن اركب` (I called to him: get in) becomes `أركب`. It is correct but rare, and
  the "I" verb is far more usual there.
- "I" verbs after other words stay as typed: `في الصباح اشغل`.
- After `أن` and `لا` an "I" verb that looks like a past verb stays: `أن اتصل` for
  `أن أتصل`, `لا اشترى` for `لا أشتري`.
- The id becomes `arabiccheck-spell@6`.
