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
| unknown, hamza left out (`واردت`) | always |
| unknown, `ه` for `ة` (`متداخله`) | it has `ال`, or the word without `ه` is unlisted or rarer than the variant. So `مقرره` (his rapporteur) stays |
| unknown, `ى` and `ي` (`ويأتى`) | the variant is among the 20,000 most common words. `تدنى` is right, and the list lacks it |
| listed, but 50 times rarer than the variant (`منطقه`) | tinyfix-ar prefers the variant in the sentence |
| listed, but 150 times rarer (`مره`) | always |
| `الي` | always: to `إلي` when tinyfix-ar scores it less than 2.5 under `إلى`, else to `إلى` |

Alternatives for rare listed words:

| Option | For | Against |
|---|---|---|
| Change them by frequency alone | No model run | `منطقه` (his logic), `دوله` (its states) and `قيمه` (his values) are right in some sentences, and were changed |
| Ask the sentence for all of them | One rule | The model is unsure about `واحده` (leads from 0.4), which is hardly ever meant as "his one" |
| **Frequency from 150 times, the sentence from 50** | Keeps both groups right | Two levels |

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
| The owner's third test text, 333 mistakes | 255 (76.6%) | 280 (84.1%) |
| Precision on it | 93.1% | 94.0% |
| The owner's second test text, 367 mistakes | 285 (77.7%) | 297 (80.9%) |
| `ar-errors` fixed, of 209 | 174 | 179 |
| `ar-owner-text`, `ar-owner-1000` fixed | 609, 254 | 609, 253 |
| False alarms on them, and on the clean sets | 0, 1, 0; 0, 0 | the same |
| 1,170 words with one letter swapped by ear | 1,041 | 1,041 |
| 380 of them with a missing hamza or `ة` too | 325 | 326 |
| Held-out words with `م`/`ن`, and two letters switched | 190, 306 | 190, 306 |
| 41 correct sentences with "his" words, 211 words | 9 flagged | 10 flagged |
| Correct sentences to and about women, 1,398 words | 7 flagged | 7 flagged |

**The third text is no longer a fair test**: its missed words showed what to
build. The rest of the gain has to be checked on a new text.

News and UN text, 271,369 words: 71 new suggestions. Claude read each one, not a
native reader. 65 correct a real spelling mistake in the news or write a foreign
name with its hamza. Six are wrong: `عراه` twice and `منطقه`, which were right; the
names `اوت` and `اسكوبار`; and `للملايا`, a real mistake given the wrong word. That is
about 0.02 per 1,000 words.

Claude wrote the 41 sentences. The one new flag there is `خدمه` (his servants), next
to a word that was already flagged wrongly.

## Consequences

- A right but very rare word can be changed: `عراه` (befell him) to `عراة`.
- `إلي` typed as `الي` is still often taken for `إلى`.
- Words where both readings are common stay as typed, such as `متعبه`.
- The ids become `arabiccheck-spell@5` and `arabiccheck-slips@9`.
