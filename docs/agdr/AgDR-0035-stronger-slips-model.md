# AgDR-0035: A stronger typing-slips model

**Status**: Proposed · **Date**: 2026-12-30 · **Decided by**: Claude; the owner asked for "a stronger model with more text and ض/ظ slips" on 2026-12-29 · **Issue**: #87 · **Extends**: AgDR-0031, AgDR-0032, AgDR-0033

## Context

The first typing-slips model was still improving when its training ended. It had
seen half of Arabic Wikipedia, and never a `ض` typed for a `ظ`. The extension
had 0.6 MB left under its 50 MB limit.

## Decisions

### Train on, rather than anew

| Option | For | Against |
|---|---|---|
| Train a new model from bert-mini-arabic | Nothing carried over | Spends the first hours relearning what the first model knows |
| **Go on from the first model, with two layers added** | Every hour goes into getting better | A rebuild needs both runs |
| A larger pretrained model | Likely better still | Several times the size; does not fit |

The added layers change nothing at first: their output starts at zero, so
step 0 answers exactly as the first model does. Weights that were trained
already move at half the usual peak rate.

- **Text:** all of the prose, twice as much, without the pages kept for testing.
- **`ض`/`ظ`:** of the slipped words that hold one, 25% get that single swap.
- **Length:** 120,000 steps, 6.2 hours on the owner's graphics card.

### A tighter file makes the room

Every large weight is now int8, not only the word embeddings and the layers'
matrices. The first model stored this way is 12.4 MB instead of 14.6, and its
simulated results on all five sets and the calibration text are the same. With
two more layers the file is 14.1 MB.

### Levels 4, 1, 4.5 and 2

Chosen in the real checker on the marked sets and on 164,500 words of news and
UN text that earlier work had used up:

| Level | Was | Now | Why |
|---|---|---|---|
| Real word | 4 | 4 | At 3.5 it fixes 4 more on `ar-owner-1000` but flags a correct word in `ar-confusables` |
| Not a word | 2 | 1 | 6 more fixes on `ar-owner-1000`, 4 on `ar-owner-text` and 2 on `ar-errors`, for 3 more wrong fixes on `ar-owner-text`. In the news and UN text: 5 more fixes, 3 more false alarms and 2 more wrong fixes. At 0.5 it adds as many wrong fixes as right ones |
| Verb person | 4.5 | 4.5 | 4 and 5 are within one or two fixes |
| Block | 3 | 2 | Drops three more false alarms and a wrong fix, and loses no right one |

### The `ض`/`ظ` exemption goes

AgDR-0033 never let the model drop a change that only swaps `ض` and `ظ`, because
it had not learned that confusion. Measured on 800 held-out Wikipedia sentences
with one such swap each, in the real checker:

| | First model | This model |
|---|---|---|
| Swaps fixed | 653 | **754** |
| Changed to a wrong word | 32 | 11 |
| Right fast-check fixes it would drop without the exemption | 618 of 653 | **0 of 653** |

So these changes are now weighed like any other.

## Results

In the real checker (`npm run eval`, one case at a time):

| Set | Before | Now | Precision | False alarms |
|---|---|---|---|---|
| `ar-owner-1000` | 240 of 325 (73.8%) | **250 (76.9%)** | 95.6% → 95.8% | 1, as before |
| `ar-owner-text` | 596 of 676 (88.2%) | **614 (90.8%)** | 98.0% → 97.6% | 0 |
| `ar-errors` | 168 of 209 (80.4%) | **172 (82.3%)** | 96.6% → 97.2% | 0 |
| `ar-clean`, `ar-confusables` | | | | 0 and 0 |

The levels were chosen on these sets, so the gains are somewhat flattering. In
the relaxed setting `ar-errors` shows one false alarm: `نقى` becomes `وفي`. The
strict run counts the same change as a wrong fix, and the first model made it
too. Relaxed precision there is 93.9% (62 of 66), because relaxed does not count
the listed fixes. The 95% limit of #87 is read as the strict figure.

**Fresh news and UN text**, from 56 places not used before, drawn before
training ended and run once with the settings fixed:

| 53,944 words | False alarms | Per 1,000 words |
|---|---|---|
| Before | 26 | 0.48 |
| **Now** | **24** | **0.44** (limit 1) |

It dropped 5 and added 3; 21 are in both. On the used-up 164,500 words, at the
levels above, it dropped 13 and added 21, about 0.05 more per 1,000. Together
that is 18 dropped and 24 added in 218,000 words: **about as many as before, not
fewer.** Claude judged these changes, not a native reader. The independent
review, also by Claude, agreed with 24; counting every doubtful one gives 27, or
0.50.

**Size, memory and time:**

| | Before | Now | Limit |
|---|---|---|---|
| Unpacked extension | 49.4 MB | 48.9 MB | 50 MB |
| First load of the page, gzipped | 29.4 MB | 28.9 MB | 30 MB |
| Checker process after 1 check (3 runs) | 275–282 MB | 298–301 MB | 300 MB target |
| The same after 11 checks | 277–281 MB | 296–297 MB | |
| Deep check, 100 words not seen before | 70–80 ms | 81–83 ms | 206 ms |
| Fast check, 100 words | 51–72 ms | 50–66 ms | 100 ms |

Memory is the process's private memory on Windows. The owner accepted memory
near the target for 0.2.0 only, so they are asked again before 0.3.0.

## Consequences

- The model is the release `model-arabiccheck-slips-2`. The first one stays
  published, for the versions that use it.
- The feminine forms the owner confirmed stay unflagged.
- Other letters that sound alike (`ت`/`ط`, `س`/`ص`, `ذ`/`ز`) are still not
  trained. They can be added the same way. Later found: this model also drops
  most of the fast check's right fixes of them. AgDR-0036 trains them.
- A new model means new levels and a new fresh sample, as before.
