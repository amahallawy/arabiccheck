# AgDR-0044: Add the missing final `ا` to verbs about "they"

**Status**: Proposed · **Date**: 2027-01-02 · **Decided by**: Claude · **Issue**: #105 · **Extends**: AgDR-0010, AgDR-0041

## Context

`كانوا` ends in an `ا` that isn't heard, and it is often left out: `كانو`. Most such words
stayed as typed, since the speller only swaps letters. Some became another word:
`صفقو` was changed to `صفقة`.

Correct words end in `و` too: a plural noun before another (`لاعبو الفريق`), a verb such
as `يدعو` or `نصبو`, `أبو`, and names. `كانو` is also a city in Nigeria.

## Options

| Option | For | Against |
|---|---|---|
| Let the speller add letters | General | It would try every letter in every place, for all unknown words |
| Ask the sentence for every such word | It can tell `كانو` the city | The model can't score words outside its vocabulary, and most of these are |
| **A rule for this ending, and the sentence only for `كانو`** | The word itself mostly decides | Names have to be listed when they look like a verb |

## Decision

A step in the speller before the letter swaps, in `they-verbs.ts`. An unlisted word in
`و` gets its `ا` when the form with `ا` is a word and all of these hold:

- **The verb is known in another form**: `جلست` for `جلسو`, `يجعل` for `اجعلو`.
- **It can't be a plural noun**: `لاعبون` is a word, so `لاعبو` stays. In the larger list,
  which has slips such as `لعبون`, that counts only when `لعبوا` isn't a listed word.
- **It can't be a verb about one person**: with two letters before the `و`, as in `يصحو`,
  the form with `ا` must be among the 20,000 most common words (`يجدوا`). `نصبو` and
  `أشكو` stay when the same word with `ي` exists. `ادعو` stays too: it may be `أدعو`.
- **It doesn't look like a doer**: in `طالبو` or `دافعو` the shape is that of a noun, so it
  stays when the noun with `ال` is a word (`الطالب`). `شاهدو` is the exception.
- **It isn't "his" in dialect**: `قلبو` stays, since `قلبه` is more common than `قلبوا`.
  So `كتبو` and `لعبو` stay as typed too.
- **It isn't a name or a noun from a short list**, and doesn't end in `او`: `جوشو`,
  `تاجرو`, `لكانو` (to Kano), `أوكيناو`.

`كانو` and `وكانو` are listed words. They change only when a word beside them speaks for
the verb: one such as `لأنهم`, `الذين` or `عندما` before; `إذا`, `لو` or `بينما` before and
a word in `ون` or `ين` after; or a verb such as `يلعبون` after, at the start of a sentence or,
for `وكانو`, after another verb about them. Then tinyfix-ar judges the sentence, and must
prefer `كانوا` by 1.7.

## Results

| | Before | Now |
|---|---|---|
| The owner's fourth test text, 340 mistakes | 270 (79.4%) | 273 (80.3%) |
| Precision on it | 92.5% | 92.9% |
| The owner's third test text, 333 mistakes | 278 (83.5%) | the same |
| The owner's second test text, 368 mistakes | 299 (81.2%) | 300 (81.5%) |
| Marked sets, and false alarms on them | | the same |
| News and UN text, 271,369 words | | no new suggestion |
| 20 such mistakes in Claude's sentences | 6 | 16 |

The texts and sentences were used to build the rule, so they aren't a fair test of it.

The first version asked only tinyfix-ar about `كانو`. In an independent review it changed the city
or family name in 9 of 20 new sentences (`أهالي كانو يتحدثون`), and also changed `لكانو`
and `طالبو اللجوء`. This version changes none of those. In the review's 130 other correct
sentences it changes two dialect words, `درسو` and `ضحكو`, and `وباعو`, which is not a word.
It fixes 22 more of the review's mistyped words than before, where the first version
fixed 31 more.

## Consequences

- `سهرو` stays as typed: neither list has `سهروا`. So does `كانو` with nothing beside it
  to go by, even when a verb follows: `العمال كانو يعملون`, `لقد كانو`.
- Verbs with the shape of a doer stay too: `سافرو`, `ساعدو`, `غادرو`.
- The city can still change after `لو`, `إذا` or `بينما` when a word in `ون` or `ين` follows:
  `بينما كانو ملايين السكان`.
- A plural noun neither list has in `ون`, a name that looks like a verb, or a dialect word
  such as `درسو` can get an `ا`.
- The id becomes `arabiccheck-spell@8`.
