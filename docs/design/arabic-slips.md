# Design: a typing-slips model for Arabic

**Status**: Approved by the owner, 2026-12-29 · **Date**: 2026-12-29 · **Target**: 0.3.0

## What and why

The owner asked for much better Arabic error detection, and chose typing
slips as the kind of mistake to go after. ArabicCheck fixes only 36% of the
mistakes in the owner's 1,000-word story (`ar-owner-1000`). Nearly all of
them (303 of 325) are letters of the same shape with the wrong dots, such as
`يزاجع` for `يراجع`.

A small model trained on correct Arabic with made-up slips replaces the
current deep check. It also blocks fast-check changes it strongly disagrees
with, which removes false alarms users see today.

## Decisions for the owner

Approving this document approves these four:

1. **Licence.** The model learns from Arabic Wikipedia (CC BY-SA 4.0).
   Proposal: publish the model file under **CC BY-SA 4.0**, as a separate
   file with its own `NOTICE` entry. The code stays MIT. The known-words list
   ships this way today. Whether a model counts as derived from its training
   text is not settled law; this is the cautious choice, not legal advice.
2. **A few false alarms on our own test sets.** They show 0 today. Proposal:
   allow at most 1 on `ar-clean` and 1 on `ar-confusables` (35 sentences
   built to be tricky), in exchange for the gain. The limit on ordinary text
   stays at 1 per 1,000 words. This changes SC-001: `ar-confusables` (237
   words) gets its own limit, because one mistake there already counts as 4
   per 1,000.
3. **`ar-errors` may drop** from 82% to no lower than 78%, because blocking
   also stops a few correct fixes.
4. **Memory.** The target stays under 300 MB. Today's 297–307 MB was accepted
   for 0.2.0 only. The new model must not use more than today; if it still
   reaches 300 MB, the owner is asked before 0.3.0 is released.

## Goals

Measured on the compressed model in the real checker, fast and deep check
together, in paragraphs, in strict MSA:

| | Today | Trial (full size) | Must reach |
|---|---|---|---|
| `ar-owner-1000` fixed | 36% | 68% | **≥ 60%** |
| `ar-owner-text` fixed | 71% | 87% | ≥ 80% |
| `ar-errors` fixed | 82% | about 79% | ≥ 78% |
| Precision on each error set (SC-002) | ≥ 97% | about 97% | ≥ 95% |
| False alarms on fresh news and UN text | about 1.1 per 1,000 words | about 0.5 | **≤ 1** (SC-001) |
| Unpacked extension (SC-004) | 46.9 MB | not built | < 50 MB |
| Memory with models loaded | 297–307 MB | not measured | < 300 MB (decision 4) |
| Fast check, 100 words (SC-003) | 43–61 ms | unchanged | ≤ 100 ms |
| Deep check, 100 words | 59–206 ms | about 60 ms, one thread, outside the browser | ≤ 206 ms |

The trial's false-alarm figures come from Claude reading each change by
hand, on the same text used to judge the levels. The 95% precision goal is
stricter than SC-002's 90%. Relaxed mode must still meet SC-001 and SC-002.

**The owner's fresh text** is the fair final test: a page or two typed at
normal speed and not corrected. It is run once, after everything is frozen,
and reported whatever it shows. No pass mark is set, because one short text
is too small for one.

## Non-goals

- Missing, extra or swapped letters, and words joined or split. The model
  only replaces letters, so the word keeps its length. Today's fast check
  still handles the cases it handles now.
- Grammar, English, and any change to the interface.
- Replacing the fast check.

## What would make this a failure

- Correct text gets more wrong underlines than today.
- Text leaves the device, or the model needs a server.
- The owner's texts, or QALB, are used for training.
- `أنتي`, `ذهبتي` and similar feminine forms are flagged. The owner has ruled
  them correct. (The trial model left all seven test sentences alone.)

## Approaches

| Approach | Gain | Cost | |
|---|---|---|---|
| **A. New model replaces the deep check, and blocks fast-check changes** | Story 68%; false alarms roughly halved | Retraining, a new model release, a small worker change | **Proposed** |
| B. New model replaces the deep check only | Story 68% | False alarms stay just over the limit | A without its second half; the fallback if blocking fails its checks |
| C. Keep today's deep check and add the new model | No better: also 68% | About 59 MB, over the 50 MB cap | Rejected |
| D. No new model: looser rules for the current deep check | About 52% in an early test | Cheap, but misses the goal | Rejected unless the compressed model fails |

The owner picked the direction (typing slips) and approved the trial. The
choice of A over B, C and D is Claude's proposal.

## How it works

### The model

- One vector per word, from its word pieces and its letters. These go through
  bert-mini-arabic's four pretrained layers (MIT, the revision already
  pinned). A small head then predicts the right letter at each position.
- 12.2 million parameters. It reads each sentence once, where today's deep
  check runs the model many times per sentence.
- For each word, a search over the letter predictions finds the likeliest
  dictionary word of the same length. Its **lead** is how much likelier the
  model finds it than the typed word.
- **Dictionary:** tinyfix-ar's own valid words, which already ship. A larger
  Wikipedia list added about 1 point in the trial, so there is no new list.
- Words of 2 to 16 Arabic letters are checked. Digits, Latin and longer words
  are only context.

### Training

- **Text:** the Arabic Wikipedia dump of 2026-12-01 used for the known-words
  list, without the pages in `training/known-words/exclude-pages.txt`. About
  115 million words.
- **Slips:** 1 to 3 letters per word (62%, 33%, 5%). Of these, 90% are the
  same shape with other dots, the rest a neighbouring key. They follow
  general letter groups, never the owner's texts. Later models also swap
  letters that sound alike (AgDR-0035, AgDR-0036).
- **Run:** about 63,000 steps, about 2.5 hours on the owner's graphics card.
  The length is set in steps, not minutes, with a fixed seed, so it can be
  repeated.
- The code is rewritten cleanly under `training/slips/`, with a data card.
  The trial's weights don't ship; the model is trained again from that code.

### Compression comes first

A quick int8 conversion of the trial model was measured:

| At lead 4 | Full size | Quick int8 |
|---|---|---|
| File | 48.4 MB | 14.2 MB |
| `ar-owner-1000` fixed | 67% | 64% |
| Changes to news text, 42,000 words | 4 | 11 |
| Changes to `ar-confusables` | 1 | 3 |

So plain compression costs accuracy. **This is the first checkpoint:** the
compressed model must pass before anything in the extension changes.

- **Accuracy**, simulated outside the extension on saved fast-check results,
  with adding and blocking: the three "fixed" goals, precision, and at most 1
  false alarm per 1,000 words of the calibration text.
- **Memory and speed**, from the model loaded in a bare browser test page
  beside the current ones: no more than today's deep check.
- **File size**, as below.

The file may be up to about 15.5 MB, since removing the old model
and the known-words list frees 12.9 MB. The builder chooses the method.
Keeping sensitive parts at higher precision is the first thing to try. If no
version passes, work stops and the owner is asked.

### In the checker

- The new model takes the deep check's place in `packages/checker-ar`: after
  the fast check, in the same worker, cancelled by newer typing.
- **Adding:** a word the fast check left alone is suggested when its lead
  reaches the adding level (about 4 in the trial).
- **One reading:** the model reads each sentence once, as typed, for both
  adding and blocking. Reading it again with the fast check's fixes applied
  was measured and did slightly worse (67% against 68% on the story, 84%
  against 87% on `ar-owner-text`).
- **`ة`/`ه` and `ى`/`ي`:** a change of these letters alone is suggested only
  when the typed word is not in the dictionary. `كتابه` and `كتابة` are both
  words, so the choice stays with the fast check.
- **Changing a verb's person** (`ونناشد` → `وتناشد`) gets its own, higher
  level. It is often a choice, not a slip. Today's deep check forbids it for
  words outside tinyfix-ar's vocabulary. Forbidding it everywhere would cost
  about 4 points on the story.
- **Blocking:** a fast-check change is dropped when the model finds the typed
  word much likelier (about 6 in the trial). It covers same-length letter
  changes only. Changes of hamza, `ة`/`ه` or `ى`/`ي` alone are never blocked:
  the trial measured blocking without them, and hamza slips are not in the
  training. A word whose change was blocked gets no other
  suggestion. A change that only swaps `ض` and `ظ` is never blocked either
  (owner decision, 2026-12-29; see
  `docs/agdr/AgDR-0031-slips-model.md`), until the model of
  `docs/agdr/AgDR-0035-stronger-slips-model.md`, which learned that confusion.
- **No repeated flashing:** fast-check underlines appear first, so a blocked
  one can show for a moment. Without more care it would come back after every
  pause in typing. So the checker remembers its results for recent sentences,
  in memory only. A sentence that hasn't changed gets its full result at once,
  with its fast check. Only the sentence being typed can flash. This also
  stops today's blinking of deep suggestions.
- **Relaxed mode** treats the new suggestions as it treats today's.
- **If the model fails to load,** the fast check works alone, as today.
- The worker's deep step can now remove suggestions as well as add them. The
  messages to the page don't change: `deep-result` already carries the full
  list.
- The old masked model, the known-words list, and the code and settings only
  they use are removed.

### Setting the levels

- **Calibration text:** the 55,500 words of news and UN text from the trial
  (Hugging Face `Helsinki-NLP/news_commentary` and `Helsinki-NLP/un_pc`,
  `ar-en`), plus the repository's clean sets. Never the owner's texts. The
  copy and its sampling script are in `eval/local/slips-trial/calibration/`.
- **Rule:** the lowest levels that meet every false-alarm limit, with some
  room to spare. Then the goals are checked.
- **Confirmation:** two fresh samples of about 50,000 words each, from the
  same two sources and with no sentence from the calibration text. One tests
  adding at the end of step 2, the other the whole check at the end of step
  3. Each is run once, after that step's levels are fixed. Every change is
  read by hand, since this text holds real typos too. If one fails, the
  levels are reset and another fresh sample is drawn.
- News and UN text is for evaluation only and is never committed.

## Order of work

Each step is its own issue and pull request:

1. **Train, compress, publish.** Training code, data card, decision record
   (AgDR), and the model as a pinned release file. Ends at the compression
   checkpoint.
2. **Replace the deep check.** Adding only (approach B), and remembering
   recent sentences. Useful by itself.
3. **Block fast-check false alarms.** Completes approach A.

The goals for false alarms on fresh text and for `ar-errors` are judged after
step 3; step 2 must add no more than 0.3 false alarms per 1,000 words of its
fresh sample. The owner's fresh text is tested after step 3.

Release 0.2.0 goes out first. None of this merges before it, so its tested
build doesn't change.

## Tests

- Unit tests for the search, both levels, the verb-person rule, blocking,
  the `ة`/`ه` rule, and words outside 2 to 16 letters.
- An unchanged sentence keeps its underlines while another is typed: no
  blocked one returns, and no added one blinks.
- The feminine forms the owner ruled correct, as fixed cases in real
  sentences: never flagged.
- A check that the browser's model gives the training code's results on a
  small fixed set.
- The worker: a blocked suggestion is gone from `deep-result`; newer typing
  still cancels; a missing model leaves the fast check working.
- The existing evaluation, browser, offline and size checks.

## Left to the builder

The compression method, the search width, how sentences are grouped per run,
file and function names, and the exact levels within the limits above.
