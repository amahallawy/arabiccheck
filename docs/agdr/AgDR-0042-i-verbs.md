# AgDR-0042: Add the hamza to "I" verbs when the word before rules out a command

**Status**: Proposed · **Date**: 2027-01-01 · **Decided by**: Claude · **Issue**: #101 · **Extends**: AgDR-0010, AgDR-0041

## Context

`اشغل` for `أشغل` (I turn on) is left alone, because the same letters are a correct
command: "turn on!". On a new test text by the owner this was the largest group of
missed mistakes, 14 of 76. Many of these `أ` forms aren't in the vocabulary either
(`أهز`, `أخفيه`), so no frequency can be compared.

After some words there can be no command. `أن`, `لم`, `لا` and `أنا` are followed by a
verb in the present, or by a noun.

## Options

| Option | For | Against |
|---|---|---|
| Ask tinyfix-ar in the sentence | It reads the whole sentence | It can't score words outside its vocabulary, which many of these are |
| Train the deep check on them | Would cover more sentences | About 6 hours of training, and it would weigh likelihood where grammar already decides |
| **Look at the word before** | Exact, no model run | Only works right after a listed word |

## Decision

A first step in the speller, in `i-verbs.ts`. A word that starts with a bare `ا` gets
`أ` when all of these hold:

- **The word before is listed.** After `لم`, `لن`, `لا`, `سوف`, `كي`, `أنا`, `كنت`, `بدأت` and
  a few like them only the present follows. After `أن`, `حتى` and `ولا` a past verb may
  follow too, so words shaped like one stay: `بعد أن انتقل`, `منذ أن اتخذ`. A comma or
  full stop between them ends the rule: `لا، اكتب`.
- **The same verb with `ي` is known** (`يشغل`). With two letters after the `ا`, `ي` and
  those letters must be in the vocabulary itself, and a past verb impossible.
- **It isn't a noun that starts with a bare alef**: `ابن`, `اسم`, `امرأة`, `اثنان`, or a word
  with `ال` (`الحق`), unless a pronoun shows it is a verb (`المسها`).

`لا اشترى` becomes `أشتري`, since `يشتري` is commoner than `يشترى`.

## Results

| | Before | Now |
|---|---|---|
| The owner's fourth test text, 340 mistakes | 263 (77.4%) | 271 (79.7%) |
| Precision on it | 92.0% | 92.5% |
| The owner's third test text, 333 mistakes | 277 (83.2%) | 278 (83.5%) |
| The owner's second test text, 368 mistakes | 297 (80.7%) | 299 (81.2%) |
| `ar-errors`, `ar-owner-text`, `ar-owner-1000` fixed | 179, 609, 253 | the same |
| False alarms on the marked and clean sets | | the same |

**The fourth text is no longer a fair test**: its missed words showed what to
build. 77.4% is the fair figure, for the version before this.

News and UN text, 271,369 words: 1 new suggestion, and it is right. That text has few
"I" verbs, so it says little about them. Claude also wrote 48 correct sentences
around these words, with commands, past verbs and nouns. Three were flagged, all
commands right after `أن`.

## Consequences

- A command right after `أن` is changed: `ناديته أن اركب` (I called to him: get in) to
  `أركب`. It is correct but literary, and the "I" verb is far more usual there.
- "I" verbs after other words stay as typed: `قبل أن` works, `في الصباح اشغل` doesn't.
- After `أن` an "I" verb shaped like a past verb stays: `أن اتصل` for `أن أتصل`.
- The id becomes `arabiccheck-spell@6`.
