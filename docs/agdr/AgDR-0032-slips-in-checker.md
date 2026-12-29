# AgDR-0032: The typing-slips model as the deep check

**Status**: Proposed · **Date**: 2026-12-29 · **Decided by**: Claude; the owner approved the design on 2026-12-29 · **Issue**: #81 · **Replaces**: AgDR-0016 (the deep check's model and rules) and AgDR-0017 (the known-words list)

## Context

Step 2 of `docs/design/arabic-slips.md`: the model of AgDR-0031 takes the deep
check's place and adds suggestions for words the fast check left alone. Step 3,
dropping fast-check changes the model disagrees with, is separate work.

After step 1, a look at the misses showed that in 49 of the 112 on
`ar-owner-1000` the model already had the right word, but its lead was under
the level of 4.5. Many of those typed words were not words at all.

## Decisions

### Levels by what was typed

A word outside the dictionary is probably a mistake already, so it needs less
proof than a real word.

| Typed word | Level (lead) |
|---|---|
| Not in tinyfix-ar's valid words | 2 |
| A valid word | 4 |
| Any, when the change swaps a verb's person | 4.5 |

Simulated on the 55,533 calibration words, model additions only, without
blocking:

| Not a word / valid word | `ar-owner-1000` | False alarms on news and UN | `ar-confusables` |
|---|---|---|---|
| 4.5 / 4.5 (AgDR-0031) | 66% | 3 | 0 |
| 2 / 4.5 | 71% | 8 | 0 |
| **2 / 4** | **73%** | **9** (0.16 per 1,000) | **0** |
| 1.5 / 4 | 74% | 11 | 0 |

2 and 4 leave room under the limit of 0.3 per 1,000 words. A valid-word level
of 3 made 2 false alarms on `ar-confusables`, over its limit of 1. A separate,
stricter level for words on the Wikipedia list was also tried. It changed one
or two false alarms, so the list isn't worth its 0.6 MB and its rebuild rule.

### Two model sets

`ar-slips` holds the model (CC BY-SA 4.0) and `ar-pieces` holds
bert-mini-arabic's `vocab.txt` (MIT), from the release that already has it. One
set in the lock file has one release and one licence. The alternative, a copy
of the vocabulary in the new release, would publish the same file twice.

### The deep check answers with the full list

`deepCheck` used to return only its additions. It now returns its language's
whole list, in the place of the fast one, so that step 3 can leave a suggestion
out without another change to the worker. Messages to the page are the same.

### What is remembered

Two lists in memory, 400 entries each or as many as the text needs, the least
recently used dropped first.
Neither is stored or leaves the worker.

- **Per part the model read:** its answers, so only parts that changed are
  read again.
- **Per sentence:** its suggestions. The fast check adds them at once, so an
  unchanged sentence's underlines don't blink. The deep check that follows
  works them out again, because a neighbouring sentence can change the answer.
  When copies of one sentence get different answers, none is remembered.

### Removed

The masked model, its rules, the known-words list, the scripts that built both,
and the browser bench of AgDR-0031, which compared the two models. They are in
Git at `41be0cb`. `training/deep-check/fetch.py` stays: training starts from
those weights. `training/known-words/exclude-pages.txt` stays: training leaves
those pages out.

## Results

In the real checker (`npm run eval`, one case at a time):

| Set | Fixed | Precision | False alarms |
|---|---|---|---|
| `ar-owner-1000` | 236 of 325 (72.6%; 36% in 0.2.0) | 96.3% | 1 |
| `ar-owner-text` | 594 of 676 (87.9%) | 97.1% | 0 |
| `ar-errors` | 170 of 209 (81.3%; 82% in 0.2.0) | 96.0% | 0 |
| `ar-clean`, `ar-confusables` | | | 0 and 0 |

Checked as paragraphs of about 100 words, as a writer gets it: 72.6%, 88.2% and
81.8% fixed, at 95.9%, 97.1% and 96.6% precision, and no other false alarm. In
the relaxed setting `ar-errors` is the tightest, at 91.0% precision against the
90% limit.

These meet the design's goals for these sets. The owner's sets helped show
which levels to try, so their figures are somewhat flattering.

**Fresh news and UN text**, drawn after the levels were fixed, with no sentence
of the calibration text. Additions by the model only:

| Sample | Words | Right | Wrong | Wrong per 1,000 words |
|---|---|---|---|---|
| First draw | 54,549 | 1 | 4 | 0.07 |
| More news | 39,861 | 5 | 5 | 0.13 |
| Together | 94,410 | 6 | 9 | 0.10 (limit 0.3) |

The first draw's news came from only a few places in the collection and had no
model change at all, so news from the places it missed was added. The levels
were not touched in between. **Claude judged these changes, not a native
reader.**

Three of the nine wrong changes turn a leading `فلأ` into `للأ` (`فلأعوام` →
`للأعوام`). That is a pattern for a later rule, not tuned here, because the
sample is a test.

The sample was checked with its few Latin words visible. In the product the
worker masks them. On 66 news texts that made no difference (4 suggestions
either way); with made slips added, 247 masked against 248.

The fast check is unchanged, so its own false alarms on news and UN text (80 on
the calibration words, 1.44 per 1,000) remain until step 3.

**Size, memory and time:**

| | 0.2.0 | Now | Limit |
|---|---|---|---|
| Unpacked extension | | 48.5 MB | 50 MB |
| Checker process after 1 check (3 runs) | 329–333 MB | 292–298 MB | 300 MB target |
| The same after 11 checks | 330–384 MB | 296–311 MB | |
| Deep check, 100 words not seen before | 59–206 ms | 75–86 ms | 206 ms |

Memory is the process's private memory on Windows, not the browser's task
manager figure of the spec, so the two versions can be compared with each other
but not with 0.2.0's recorded 297–307 MB. It is near the target, so the owner
is asked before 0.3.0.

## Consequences

- The browser code must read text exactly as `training/slips/text.py` and
  `rules.py` do. `packages/checker-ar/test/slips.test.ts` holds it to
  `golden.json`, and to the hash of the model that file was made with.
- `simulate.py` still has one adding level for every word, plus the person
  level. The checker's own levels are in `packages/checker-ar/src/index.ts`.
- A new model file means new levels, a new golden file and a new fresh sample.
