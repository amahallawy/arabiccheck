# AgDR-0046: Correct misspelled words that have one clear correction

**Status**: Proposed · **Date**: 2027-01-02 · **Decided by**: Claude · **Issue**: #109 · **Extends**: AgDR-0010, AgDR-0039

## Context

The speller tries one wrong letter at a time. So it missed words with one obvious repair:

- `هدؤ` for `هدوء`: one letter stands for two.
- `الاغطيه` for `الأغطية`: a missing hamza and `ه` for `ة` together.
- `ضحنكا` for `ضحكنا`: the switched word isn't in our word lists, only `ضحك` is.

It also changed correct words. `أسمائنا` isn't in the lists, so it became `أسماءنا`.

## Options

| Option | For | Against |
|---|---|---|
| Allow any two mistakes in a word | Finds the most | Too many words are two letters apart |
| Accept rarer words as corrections | One more fix in the owner's texts | Changed `منشوره` ("his publication") to `منشورة` |
| Look for switched letters in words with any ending | Finds more of them | On the marked sets it fixed none and made 9 wrong changes; changed `خارطات` to `خاطرات` |
| **A few rules for the repairs above** | Each change can be explained | Misses other kinds |

## Decision

1. **Final `ؤ`**: try `وء`, ahead of every other repair.
2. **Hamza and `ة` together**: try both at once. After `ال` this counts as one mistake, since such
   a word takes no pronoun. A word of six letters or more may be as rare as the 55,000th.
   The alef that gets the hamza must not be the one in `ال`: `والهه` is `وإلهه`, not `وآلهة`.
   When only the hamza of a bare alef was missing and the result is a word that the speller would
   itself correct to a commoner one in `ة`, it does so at once: `اغنيه`, `أغنيه`, `أغنية`.
   This step has no limit on how rare the first word is, only the speller's usual limits on the second.
3. **Switched letters in a "we" word**: when no listed word fits, try one of the 20,000 most common
   words with `نا`, with or without `و` or `ف`. The deep check must still prefer it. Only when
   the switch broke the `نا` itself: a typed word that still ends in `نا` may be a rare one that is
   right, such as `رسبنا` ("we failed"), `كفافنا` or `يعقنا` ("he disobeys us").
4. **Words in `اء` of four letters or more are known with a pronoun**: `أسمائنا`, `أبناؤه`, `علماؤنا`. They are never read as
   switched letters either: `أنبائهم` ("their news") is not `أبنائهم`.

## Results

| | Before | Now |
|---|---|---|
| 28 mistakes in Claude's sentences, fixed | 15 | 25 |
| 31 correct sentences by Claude | | 2 wrong changes gone, none new |
| Marked sets | | 3 more fixed, no new false alarm |
| Owner's four test texts, 1,315 mistakes, fixed | 1,081 | 1,092 |
| News and UN text, 271,369 words | | 7 wrong changes gone, none new |
| The 60,000 most common words: those with a hamza on `ا` and `ة`, typed without either | | 547 more corrected |
| The same words with a pronoun added, 216,225 forms | | none newly changed by the speller |

The sentences were written along with the rules, and the owner's texts showed which mistakes to
look at, so neither is a fair test.

## Consequences

- `اسئله` still becomes `اسأله`, as before; `الاسئله` is now right.
- `وضؤ` ("he was radiant", very rare) becomes `وضوء`.
- Letters switched before the `نا` of a "we" word are missed unless the lists have the word with `نا`.
- `ماؤنا` still becomes `ماءنا`, as before: `ماء` has three letters.
- `افريقيه` is missed: `أفريقي` is commoner than `أفريقية`.
- `وبيطخ` and `خجلو` are still missed: `بطيخ` and `خجول` are too rare.
- `باجره` becomes `بأجرة` ("for a fee"), also when "for his wage" was meant.
- The ids become `arabiccheck-spell@10` and `arabiccheck-slips@10`.
