# AgDR-0036: Teach the typing-slips model letters that sound alike

**Status**: Proposed · **Date**: 2026-12-30 · **Decided by**: Claude; the owner said yes to teaching the model the other sound-alike swaps on 2026-12-30 · **Issue**: #89 · **Extends**: AgDR-0033, AgDR-0035

## Context

The owner's final test text (912 words, 389 mistakes) was run once with the
model of AgDR-0035. It fixed 289 (74.3%). Letters that sound alike were the weak
spot: 23 of 65 fixed, against 261 of 301 for the other single kinds.

That model had practised one such swap, `ض`/`ظ`. For the others it did harm: it
had learned that a word such as `المتبخ` is not a typing slip, so it **dropped
the fast check's right fix** (`المطبخ`). On 1,170 held-out Wikipedia sentences
with one swap each, it dropped 475 of the fast check's 773 right fixes. AgDR-0033
had seen this risk only for hamza and `ض`/`ظ`. No release has that model.

## Decisions

### Train on it, rather than exempt it

| Option | For | Against |
|---|---|---|
| Never drop a change that swaps such letters | No training; about 828 of the 1,170 fixed | The model adds little of its own there, and wrong changes of these letters stay |
| **Train on from the model of AgDR-0035, with these slips** | The model finds what the fast check leaves, and can still drop a wrong change | 6.5 hours of training; other slips get a smaller share |

Same size, same text, 120,000 more steps.

### Which slips

- **Anywhere in a word:** `ت`/`ط`, `د`/`ض`, `ض`/`ظ`, `ذ`/`ز`, `س`/`ص`, `ق`/`ك`,
  `ث` typed `س`, `س` typed `ث`, and `ظ` typed `ز`.
- **As the last letter only:** `ة`/`ت`, and `ى` typed `ا`.
- **How often:** 35% of the slipped words that hold such a letter. Of those that
  hold two or more, one in ten gets two swapped.
- **Careless spelling along with it:** in 30% of them hamza and the dots of `ة`
  are left out too (`المدرصه` for `المدرسة`), as people who write by ear
  often do. Never alone: that stays the fast check's work.

They are general confusions, not a list taken from the owner's texts. The final
test did show which kind to work on.

### Levels 3.5, 1.25, 4 and 2

Chosen in the real checker on the marked sets, the owner's two used-up texts and
218,400 words of used-up news and UN text:

| Level | Was | Now | Why |
|---|---|---|---|
| Real word | 4 | 3.5 | 5 more fixes on `ar-owner-1000`, for two more changes in the news and UN text. At 3.25 it flags a correct word in `ar-clean` |
| Not a word | 1 | 1.25 | At 1, precision on `ar-owner-1000` is 94.8%, under the 95% limit of #89. It costs 2 fixes there and drops 2 wrong ones. It also costs 1 fix on `ar-errors`, 1 and 2 on the owner's used-up texts, and 4 of the swaps below |
| Verb person | 4.5 | 4 | One or two more fixes on three sets, nothing new in the news and UN text. At 3.5 it adds 3 false alarms there |
| Block | 2 | 2 | 1 drops a right fix; 3 lets 4 more wrong changes through |

**The second level was changed after the fresh text below was run**, because the
precision limit had been overlooked. The change can only remove suggestions, and
it was made for the marked set. By the leads saved from that one run it removes
none there, so the fresh figures stand.

## Results

**One swap in each of 1,170 held-out Wikipedia sentences**, 90 for each
direction, in the real checker:

| Right → typed | Before | Now | | Right → typed | Before | Now |
|---|---|---|---|---|---|---|
| `ت` → `ط` | 5 | **84** | | `س` → `ص` | 65 | **87** |
| `ط` → `ت` | 0 | **75** | | `ص` → `س` | 50 | **79** |
| `د` → `ض` | 3 | **84** | | `ث` → `س` | 47 | **77** |
| `ض` → `د` | 0 | **70** | | `ق` → `ك` | 1 | **80** |
| `ذ` → `ز` | 1 | **73** | | `ك` → `ق` | 0 | **83** |
| `ز` → `ذ` | 10 | **84** | | `ض` → `ظ` | 88 | 86 |
| | | | | `ظ` → `ض` | 83 | 84 |

In all 1,046 fixed instead of 353, and 17 changed to a wrong word instead of 61.

**A swap and careless spelling in one word** is much harder. In 380 of these
sentences the swapped word also has a hamza or `ة`; those were left out too:

| 380 words with both | Before | Now |
|---|---|---|
| Whole word right | 33 | **248 (65%)** |
| Suggested another word that is still wrong | 127 | 104 |
| Left alone | 220 | 28 |

In 87 of the 104 the letter is right and the hamza or `ة` is not (`المذكوره`), so
accepting the suggestion leaves a smaller mistake behind.

**The marked sets** (`npm run eval`, one case at a time):

| Set | Before | Now | Precision | False alarms |
|---|---|---|---|---|
| `ar-owner-1000` | 250 of 325 (76.9%) | **254 (78.2%)** | 95.8% → 95.5% | 1, as before |
| `ar-owner-text` | 614 of 676 (90.8%) | 612 (90.5%) | 97.6% → 97.5% | 0 |
| `ar-errors` | 172 of 209 (82.3%) | **173 (82.8%)** | 97.2% → 97.7% | 0 |
| `ar-clean`, `ar-confusables` | | | | 0 and 0 |

`ar-owner-text` loses 2. Nearly all its mistakes are wrong dots, and the model
now weighs more ways a word can go wrong, so a few dot slips no longer reach the
level. In the relaxed setting precision is 95.5% or more on every set. `ar-errors`
keeps its one relaxed false alarm (`نقى`, see AgDR-0035).

**The final test text**, now used up: 331 of 389 (85.1%), from 289; precision
95.1% → 95.9%, one false alarm as before. Sound-alike 57 of 65, from 23. This
work was chosen because of that text, so it is no longer a fair test: a new one
is needed.

**Fresh news and UN text**, drawn before training ended, not used before, and
run once:

| 52,924 words | False alarms | Per 1,000 words |
|---|---|---|
| Before | 35 | 0.66 |
| **Now** | **29** | **0.55** (limit 1) |

It dropped 11 and added 5. On the used-up 218,400 words it dropped 18 and added
22, 6 of them the UN document code `أإ`, and lost three right fixes of `ه` for
`ة`. Together that is 29 dropped and 27 added in 271,400 words: **about as many
as before.** Claude judged these changes, not a native reader. The independent
review, also by Claude, counted 36 before and 30 now.

**Size, memory and time:**

| | Before | Now | Limit |
|---|---|---|---|
| Unpacked extension | 48.9 MB | 48.9 MB | 50 MB |
| First load of the page, gzipped | 28.9 MB | 28.9 MB (computed: the model is 0.02 MB larger) | 30 MB |
| Memory of the checker process, 3 runs side by side, after 11 checks | 308–312 MB | 308–310 MB | |
| Deep check, 100 words not seen before | 81–83 ms | 83–88 ms | 206 ms |
| Fast check, 100 words | 50–66 ms | 50–68 ms | 100 ms |

Both memory columns were measured the same way, with a new script, so they
compare with each other and not with AgDR-0035's 296–301 MB. The 300 MB target
question for 0.3.0 stays open.

## Consequences

- The model is the release `model-arabiccheck-slips-3`. Earlier ones stay
  published for the versions that use them.
- A confusion the model has not practised can make it drop right fixes. When a
  new kind of mistake is found to be weak, measure what it drops, not only what
  it misses.
- The feminine forms the owner confirmed stay unflagged.
- Words with several kinds of mistakes at once are the weakest kind left: 9 of
  23 in the final test text.
