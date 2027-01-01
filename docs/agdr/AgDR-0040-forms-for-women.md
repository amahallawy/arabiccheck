# AgDR-0040: Leave words to and about women alone, in both checks

**Status**: Proposed · **Date**: 2026-12-31 · **Decided by**: Claude; the owner's rule is that feminine forms are correct (#44, #46) · **Issue**: #97 · **Extends**: AgDR-0010, AgDR-0014, AgDR-0036, AgDR-0039

## Context

AgDR-0039 keeps the switched-letters rule away from feminine forms. The older
rules had the same fault. In 50 correct sentences to or about women (280 words),
22 words were changed: 13 by the speller (`دخلن` to `دخلت`, `اكتبن` to `اكتبي`)
and 9 by the deep check (`حددي` to `حددت`, `كتبن` to `كتبت`).

Few of these forms are in the vocabulary, since news text rarely speaks to women.
To the speller they are unknown words one dot away from a known one. To the model
they are rarer than the word next to them.

## Decision

| Option | For | Against |
|---|---|---|
| Add the forms to the word list | One mechanism | Hundreds of thousands of forms, a bigger download, and real words need a lead of only 3.5: `انتظرن` had 6.0 |
| Never change a word that AgDR-0039 leaves alone | One rule | It is wide: `الدن` (`الذي`) and `كانن` (`كانت`) look like forms of rare verbs. About 25 right fixes in the owner's texts would go |
| **A stricter version of that rule, and a high lead for the deep check** | Keeps nearly all fixes | Forms of rare and very short verbs aren't covered |

A form counts when its verb has three letters or more and is in the vocabulary
(`يكتب` for `كتبن`, `يقرأ` for `اقرئي`, `كتبت` for `كتبتن`), or its
`كم`/`هم`/`تم` form is (`معكم` for `معكن`). Forms for two people don't count here.

Many everyday verbs are left with two letters (`قلن`, `خذي`, `قفي`). A rule for
all of them takes `الدن` and `كانن` for forms of rare verbs, so the common ones are
listed in `address.ts`.

- **The speller** makes no change to such a word, on its own or in context.
- **The deep check** needs a lead of 8 to put another word in its place. Wrong
  changes of known verbs mostly had less than 7; right fixes often have 10 or more.
- **Another ending of the same verb** (`كتبن` to `كتبت`), and any change of a listed
  short form, is never suggested: both words are right.
- **A hamza, `ة` or `ى` may still be added** (`ابلغي` to `أبلغي`).

The tinyfix-ar model's own changes stay as they are. They are hamza and `ى`
choices, such as `احكي` to `أحكي`, where either can be meant.

The first version also took `ألعربي` for a question (`أ`, `ل`, `عربي`) and left its
wrong hamza alone. Review found it. Now `أ` asks a question only before a verb in
the present.

The wide rule of AgDR-0039 moved to `address.ts`; there too, `أ` counts only before
a verb in the present.

## Results

| | Before | Now |
|---|---|---|
| 62 new natural sentences to or about women, 376 words, by the reviewer | 15 flagged | **2** |
| 141 natural sentences to or about women, 742 words, by the reviewer | 38 flagged | **6** |
| 50 more, 280 words, by the author | 22 flagged | **0** |
| `ar-owner-1000`, `ar-owner-text`, `ar-errors` fixed | 254, 612, 174 | 254, 609, 174 |
| Precision on them | 95.5%, 97.0%, 97.2% | 95.5%, 96.8%, 97.2% |
| False alarms on them, and on the clean sets | 1, 0, 0; 0, 0 | the same |
| 1,170 words with one letter swapped by ear | 1,043 | 1,041 |
| 380 of them with a missing hamza or `ة` too | 325 | 325 |
| 300 held-out words, `م`/`ن` | 191 | 190 |
| 600 held-out words, two letters switched | 306 | 306 |
| The owner's last test text, 367 mistakes | 285 | 285 |
| News and UN text, 271,369 words | | 2 right suggestions lost (`شهدنها`, `وبنن`), none added |

All the sentences were written by Claude. The 141 and the 50 led to parts of the
rule, so only the 62 are a fair test. Of the 2 still flagged there, `وافقن` was a
bug, since fixed: the first `و` of a verb was taken for "and". The other is `لبناتي`.

A made test of one wrong letter in the 20,000 most common words: of 457,188 that
the speller fixes, 654 are now left alone, most of them with `ن` or `ي` at the end.

## Consequences

- A slip that makes such a form is missed: `تحدن` for `تحدث`, `خشيي` for `خشبي`,
  `ينبغن` for `ينبغي`.
- Forms of short verbs outside the list, such as `هاتي`, can still be flagged.
- The ids become `arabiccheck-spell@4` and `arabiccheck-slips@8`.
