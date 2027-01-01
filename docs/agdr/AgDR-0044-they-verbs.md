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
- **It isn't a name or a noun from a short list**, and doesn't end in `او`: `جوشو`,
  `تاجرو`, `أوكيناو`.

`كانو` and `وكانو` are listed words, so tinyfix-ar judges the sentence. It must prefer
`كانوا` by 1.7. Claude wrote 20 sentences: in 10 about the city the lead was 1.5 at most,
and in 9 of the 10 others 1.8 or more.

## Results

| | Before | Now |
|---|---|---|
| The owner's fourth test text, 340 mistakes | 270 (79.4%) | 274 (80.6%) |
| Precision on it | 92.5% | 92.9% |
| The owner's third test text, 333 mistakes | 278 (83.5%) | 279 (83.8%) |
| The owner's second test text, 368 mistakes | 299 (81.2%) | 300 (81.5%) |
| Marked sets, and false alarms on them | | the same |
| News and UN text, 271,369 words | | no new suggestion |

The three texts were used to choose this work, so they aren't a fair test of it. The
news text showed that the first version changed `نصبو` (we aspire) to `نصبوا`.

Claude also wrote 54 correct sentences with such words and 16 with the mistake. No
correct word was changed by this step, and 19 of the 20 mistakes were fixed.

## Consequences

- `سهرو` stays as typed: neither list has `سهروا`.
- A plural noun neither list has in `ون` can get an `ا`.
- A name that looks like a verb and isn't on the short list can get one too.
- `كانو` in a short sentence can stay as typed: `كانو في البيت أمس`.
- The id becomes `arabiccheck-spell@8`.
