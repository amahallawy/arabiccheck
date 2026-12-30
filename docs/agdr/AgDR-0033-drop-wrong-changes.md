# AgDR-0033: The typing-slips model drops wrong fast-check changes

**Status**: Proposed · **Date**: 2026-12-29 · **Decided by**: Claude; the owner approved the design on 2026-12-29 · **Issue**: #83 · **Extends**: AgDR-0032

## Context

Step 3 of `docs/design/arabic-slips.md`. On correct news and UN text most wrong
suggestions come from the fast check: 80 on the 55,533 calibration words, 1.44
per 1,000, before the typing-slips model adds its own. The limit for the whole
check is 1 per 1,000. Often the model firmly prefers the typed word there.

## Decisions

### What can be dropped

A fast-check change is dropped when the typed word leads its replacement by the
level or more. Only changes that keep the length can be weighed, and never:

- changes of hamza, `ة`/`ه` or `ى`/`ي` alone. The model prefers the typed word
  just as firmly when the change is right: on the calibration text, among typed
  words outside the dictionary, 251 correct changes of this kind looked the same
  to it as 9 wrong ones. Its training held no swaps of hamza forms. It did hold
  `ة`/`ه` and `ى`/`ي`, so for those the reason is this measurement, not the
  training;
- changes that only swap `ض` and `ظ` (owner decision, AgDR-0031). No longer: the
  model of AgDR-0035 has learned them. Other letters that sound alike had the
  same problem, found and fixed in AgDR-0036.

A word whose change was dropped gets no other suggestion.

### Level 3

On the calibration words, of the 58 wrong changes that can be weighed, and the
correct changes lost on the three sets with mistakes together:

| Level | Wrong changes dropped | Correct changes lost |
|---|---|---|
| 5.5 (simulated in AgDR-0031) | 34 | 2 |
| 4.5 | 38 | 3 |
| **3** | **45** | **3** |
| 2.5 | 47 | 5 |
| 2 | 48 | 6 |

Below 3, each wrong change dropped costs about as much as it gains. At 3 the
whole check makes 44 false alarms on those words, 0.79 per 1,000.

### Remembering it

- The memory of recent sentences (AgDR-0032) now also holds the changes
  dropped, so one doesn't come back while another sentence is typed. In the
  sentence being typed it can still show for a moment, until the deep check
  answers.
- A remembered change is dropped only if the fast check makes that very change
  again. If it now wants another word, that one shows and is weighed anew.
- The deep check has to decide from everything the fast check found, though
  the list `check` returned may leave some of it out already. So the checker
  keeps the full list for each list it returned, for as long as that list
  lives. The worker and its messages don't change. The alternative, marking
  dropped suggestions in the list, would have made every caller filter them.
- A part of the text is read again only when the fast check wants a word there
  that the model wasn't asked about.

## Results

In the real checker (`npm run eval`, one case at a time):

| Set | Fixed | Precision | False alarms |
|---|---|---|---|
| `ar-owner-1000` | 235 of 325 (72.3%; 236 before) | 96.3% | 1 |
| `ar-owner-text` | 594 of 676 (87.9%; the same) | 97.7% (97.1% before) | 0 |
| `ar-errors` | 168 of 209 (80.4%; 170 before) | 96.6% (96.0% before) | 0 |
| `ar-clean`, `ar-confusables` | | | 0 and 0 |

**Fresh news and UN text**, drawn after the level was fixed, from 55 places in
the two collections, with no text used before. Run once. Claude read every
change but 82 repeats of common hamza fixes, which the reviewing agent read:

| 53,831 words | False alarms | Per 1,000 words |
|---|---|---|
| Without dropping | 91 | 1.69 |
| **With dropping** | **44** | **0.82** (limit 1) |

Dropping took away 47 wrong changes, one good one, and one wrong fix of a real
typo. The 44 left are 26
letter changes by the fast check, 12 of hamza, `ة`/`ه` or `ى`/`ي`, and 6 added by
the model. **Claude judged these changes, not a native reader.** Counting
every doubtful one as a false alarm gives 50, or 0.93. With so few events the
true rate could be roughly 0.6 to 1.1. A few words
repeat: one name and its forms make up 12 of the 47, and `المراعية` 8.

**Time:** the deep check takes 75–88 ms on 100 words not seen before (75–86 ms
before this change).

## Consequences

- The rule matches `blocks` in `training/slips/rules.py`; the level is in
  `packages/checker-ar/src/index.ts`.
- What is left needs other means: names and missing words, a word list; hamza
  and `ة`/`ه`, a way to judge them that this model does not give.
- A new model file means a new level and a new fresh sample, as in AgDR-0032.
