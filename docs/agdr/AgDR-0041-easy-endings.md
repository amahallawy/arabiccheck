# AgDR-0041: Correct the easy spelling mistakes that no part judged

**Status**: Proposed · **Date**: 2027-01-01 · **Decided by**: Claude · **Issue**: #99 · **Extends**: AgDR-0010, AgDR-0014, AgDR-0036, AgDR-0040

## Context

On a new test text by the owner the largest group of missed mistakes was the
easiest one: a left-out hamza, `ه` for `ة`, or `ي` and `ى` swapped. `الي` for `إلى`
was never corrected, even in a simple sentence. No part of the checker judged
these words:

- **tinyfix-ar** judges only words in its vocabulary that have another spelling
  in its table. `الي` and `مره` are in it as rare words, with no such spelling.
- **The speller** skips words in the vocabulary. In others it reads `متداخله` as
  `متداخل` with "his", and then allows only `ة`, and only for common words.
- **The deep check** doesn't add changes of `ة` or `ى` alone to real words.

## Decision

A last step in the fast check, in `variants.ts`, for words the other parts let
through. It writes the word with each left-out hamza and the other ending, and
keeps the variants the vocabulary has. One must be at least 4 times more frequent
than the next.

| The typed word is | Changed when |
|---|---|
| unknown, hamza left out (`واردت`) | it can't be a command of a known verb: `اكتبها` is right as it is, and `أكتبها` is another word |
| unknown, `ه` for `ة` (`متداخله`) | it has `ال`, or the word without `ه` is unlisted or rarer than the variant. So `مقرره` (his rapporteur) stays. Nor is a word in `اه` without `ال` changed: `زكاه` is "praised him". Nor is a word like `استباحه` (violated him), unless the noun is common (`استراحة`) |
| unknown, `ى` and `ي` (`ويأتى`) | the variant is among the 20,000 most common words. `تدنى` is right, and the list lacks it. `سنري` (we will show) stays too |
| listed, but 50 times rarer than the variant (`جامعه`) | tinyfix-ar prefers the variant by 4.5 or more in the sentence |
| one of 16 such words that hardly anyone means (`مره`, `دايما`) | always |
| `الي` | always: to `إلي` when tinyfix-ar scores it less than 2.5 under `إلى`, else to `إلى` |

Alternatives for rare listed words:

| Option | For | Against |
|---|---|---|
| Change them by frequency alone | No model run | `منطقه` (his logic), `دوله` (its states) and `قيمه` (his values) are right in some sentences, and were changed |
| Change only those 150 times rarer without asking | No list | The first version did. `جامعه` (his mosque) is 158 times rarer than `جامعة`, and right |
| Ask the sentence for all of them | One rule | The model is unsure about `واحده` (leads from 0.4), which is hardly ever meant as "his one" |
| **A list of those hardly anyone means, the sentence for the others** | Keeps both groups right | Only about 45 words are this rare, so each was judged by hand, by Claude |

The lead of 4.5 comes from about 130 sentences. Where the word was right, 2 of about
60 had more (`دوله`, `قصه`); where it was wrong, about a third of those in `ه` had
less, and stay missed.

**Review found the first version wrong**: it changed 22 words in 29 correct
sentences with commands, and words such as `جامعه`. The news text has almost no
commands, so the measurements hadn't shown it. A second review found `يؤدى` (is
performed) among the words always changed.

The line of 50 is above `مجموعه` (its total), which is 28 times rarer than `مجموعة`
and often right.

For `الي`, in 555 places in news text where `إلى` was right, `إلي` was always at least
2.9 under it. In 20 sentences where `إلي` was right, about 11 came within 2.5.

Two more changes:

- **The deep check may replace such a change** when it wants another word with a
  lead of 5 or more: `منضمه` is nearly always `منظمة`, not `منضمة`. Without this, 15
  words with two mistakes got the wrong fix.
- **A verb that ends in `ا` takes no `ن` for women**, so `حيانه` is `حياته` again. It was
  left alone since AgDR-0040.

## Results

| | Before | Now |
|---|---|---|
| The owner's third test text, 333 mistakes | 254 (76.3%) | 277 (83.2%) |
| Precision on it | 92.7% | 93.6% |
| The owner's second test text, 368 mistakes | 286 (77.7%) | 297 (80.7%) |
| `ar-errors` fixed, of 209 | 174 | 179 |
| `ar-owner-text`, `ar-owner-1000` fixed | 609, 254 | 609, 253 |
| False alarms on them, and on the clean sets | 0, 1, 0; 0, 0 | the same |
| 1,170 words with one letter swapped by ear | 1,041 | 1,041 |
| 380 of them with a missing hamza or `ة` too | 325 | 326 |
| Held-out words with `م`/`ن`, and two letters switched | 190, 306 | 190, 306 |
| 41 correct sentences with "his" words, 211 words | 9 flagged | 9 flagged |
| 29 correct sentences with commands, 127 words, by the reviewer | 3 flagged | 3 flagged |
| 213 more correct sentences by the reviewer, 1,215 words, many aimed at the rare words | 26 flagged | 28 flagged |
| 134 more, 620 words, by the reviewer after the rules were changed | 17 flagged | 20 flagged |
| Correct sentences to and about women, 1,398 words | 7 flagged | 7 flagged |

The figures for these two texts follow the owner's corrections to the answer keys,
made after this was merged.

**The third text is no longer a fair test**: its missed words showed what to
build. The rest of the gain has to be checked on a new text.

News and UN text, 271,369 words: 58 new suggestions. Claude read each one, not a
native reader. 56 correct a real spelling mistake in the news or write a foreign
name with its hamza. Two are wrong: the name `اسكوبار`, and `للملايا`, a real mistake
given the wrong word.

Claude wrote all the sentences. The reviewer's led to parts of the rule, so they are
no longer a fair test of it. The new flags are `واحده` for "his only one" three
times, and `اقليه` and the name `متي` once each.

## Consequences

- A right but rare word can still be changed, such as `غرفه` (his rooms) in some
  sentences.
- A missing hamza stays when the word can also be a command: `اعبر` for `أعبر`.
- A command whose verb the word list lacks is changed: `اقليه` (fry it) to `أقلية`.
- `آلي` (automatic) typed as `الي` is changed to `إلى` or `إلي`, which is wrong.
- `إلي` typed as `الي` is still often taken for `إلى`.
- Words where both readings are common stay as typed, such as `متعبه`.
- The ids become `arabiccheck-spell@5` and `arabiccheck-slips@9`.
