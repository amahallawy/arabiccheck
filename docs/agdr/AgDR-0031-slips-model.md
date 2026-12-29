# AgDR-0031: Training and compressing the typing-slips model

**Status**: Proposed · **Date**: 2026-12-29 · **Decided by**: Claude; the owner approved the design and its four decisions on 2026-12-29 · **Issue**: #79

## Context

ArabicCheck fixes only 36% of the mistakes in `ar-owner-1000`. Nearly all of
them (303 of 325) are letters of the same shape with the wrong dots. The
approved design, `docs/design/arabic-slips.md`, replaces the deep check with a
small model trained on correct Arabic with made-up slips. A trial of that
model fixed 68% at full size.

This record covers the design's step 1: how to train the model and make it
small enough to ship.

A quick int8 conversion of the trial model showed that plain compression costs
accuracy:

| At lead 4 | Full size | Quick int8 |
|---|---|---|
| File | 48.4 MB | 14.2 MB |
| `ar-owner-1000` fixed | 67% | 64% |
| Changes to news text, 42,000 words | 4 | 11 |
| Changes to `ar-confusables` | 1 | 3 |

(The model's **lead** for a word is how much likelier it finds that word than
the typed one.)

**A later correction.** The quick int8 column was measured in Python's default
int8 arithmetic on x64, which scores such a file worse than the browser runs
it. Computed as the browser does (`session.x64quantprecision=1`), with the fast
check, adding level 4, person level 4 and blocking level 6:

| | Full size | Quick int8, default Python | Quick int8, as the browser |
|---|---|---|---|
| `ar-owner-1000` fixed / precision / false alarms | 68% / 97% / 1 | 66% / 95% / 2 | 68% / 96% / 1 |
| `ar-owner-text` | 87% / 98% / 0 | 86% / 98% / 0 | 87% / 97% / 1 |
| `ar-errors` | 79% / 98% / 1 | 80% / 96% / 3 | 79% / 98% / 1 |
| `ar-clean` false alarms | 1 | 0 | 1 |
| `ar-confusables` false alarms | 1 | 3 | 2 |

These are not the same measurement as the table above (other levels, and with
blocking). Computed this way the quick file is close to full size, but over the
`ar-confusables` limit of 1 at these levels.

## Owner decisions (2026-12-29)

- **Licence:** the model file is published under **CC BY-SA 4.0**, because it
  learns from Arabic Wikipedia. It is a separate file with its own `NOTICE`
  entry. The code stays MIT. Whether a model counts as derived from its
  training text is not settled law. This is the cautious choice, not legal
  advice.
- **False alarms on our own test sets:** at most 1 on `ar-clean` and 1 on
  `ar-confusables`. Under SC-001, `ar-confusables` gets its own limit of 1. It
  has 237 words, so one mistake there already counts as 4 per 1,000. The limit
  on ordinary text stays at 1 per 1,000 words.
- **`ar-errors`:** may drop from 82% to no lower than **78%**, because
  blocking fast-check changes also stops a few correct fixes.
- **Memory:** the target stays under 300 MB. The new model must not use more
  than today's. If memory still reaches 300 MB, the owner is asked before
  0.3.0 is released.
- **Loaded memory, after the measurements:** the trained model uses more than
  today's with the models loaded (361 MB against 328 MB). The higher loaded
  memory is accepted for this model. The owner is still asked before 0.3.0 if
  the extension reaches 300 MB.

The spec text itself changes in step 2 of the design, when the new limits take
effect.

## Options

### What to train with

| Option | For | Against |
|---|---|---|
| **PyTorch, for training only** | The trial was trained with it. It trains on the owner's graphics card | A large dependency. The ONNX export and compression are separate work |
| ONNX Runtime training | Stays close to the format that ships | The trial's code would have to be rewritten for it |
| JAX | A mature training library | No NVIDIA GPU support on native Windows, only experimental under WSL2, and training runs on Windows. The trial's code would have to be rewritten for it |

PyTorch is chosen because the trial's code carries over. The pros and cons of
options not tried, here and in the next two tables, are judgement, not
measurements.

AgDR-0017 recorded PyTorch as blocked on the owner's PC. The trial has since
trained with it there.

### Shape of the model

| Option | For | Against |
|---|---|---|
| **The design's word-level model:** one vector per word, bert-mini-arabic's four layers, a head that predicts the right letter at each position | Reads each sentence once. The trial measured its accuracy | Only replaces letters, so a word keeps its length |
| One masked row per candidate word, as the deep check does today | Already built and shipped | Runs the model many times per sentence |
| A letter-by-letter model | Sees each letter directly | Many more positions per sentence than one per word. No trial of it here |

### How to compress

| Method | What it does | For | Against |
|---|---|---|---|
| **A** | Word embeddings int8 with one scale per row; the four layers' matrices int8 per channel; the rest full precision | The cheapest. No more training | May lose too much accuracy |
| **B** | As A, but the matrices that hurt most are kept in 16-bit | No more training | A bigger file. Finding those matrices takes extra runs |
| **C** | 6,000 more training steps with int8 rounding simulated, then export as A | The model should learn to live with the rounding | The most work: more training |

The design says keeping sensitive parts at higher precision is the first thing
to try. A already does this: everything outside the word embeddings and the
four layers' matrices stays at full precision. B extends it to the layer
matrices that hurt most.

A differs from the quick int8 measured above. That one was onnxruntime's
general dynamic conversion of every `MatMul`, `Gather` and `Gemm` step. A
gives each word-embedding row its own scale and limits int8 to the embeddings
and the four layers' matrices. It leaves out the word-prediction part, which
the quick conversion's file didn't use either. A is expected to be about
14.5 MB (step 1 plan). C is exported the same way, so A is not the only
smallest option.

## Decision

- **PyTorch 2.16.0 trains the model and never ships.** The extension gets only
  an ONNX file. The other pinned libraries are numpy 2.4.6, safetensors 0.8.0,
  onnx 1.24.0 and onnxruntime 1.32.0.
- **The design's word-level model.** It has 12.2 million parameters.
- **Compression: A, then B, then C.** The next one is tried only if the one
  before misses a goal. The order is cheapest first. If all three miss, work
  stops and the owner is asked.
- **The model file is CC BY-SA 4.0** (owner decision).
- **`ar-confusables` has its own limit of 1 under SC-001, and `ar-errors` a
  lower bound of 78%** (owner decisions).

## Consequences

- **The results** are in "Results" below.
- **The checkpoint comes before the extension changes.** The compressed model
  must pass on accuracy, memory, speed and file size. The file may be at most
  15.5 MB, since removing the old model and the known-words list frees
  12.9 MB.
- **What the compression checkpoint must reach** (design, "Compression comes
  first", "Goals" and "Decisions for the owner", item 2):

| | Must reach |
|---|---|
| `ar-owner-1000` fixed | ≥ 60% |
| `ar-owner-text` fixed | ≥ 80% |
| `ar-errors` fixed | ≥ 78% |
| Precision on each error set | ≥ 95% |
| False alarms on the calibration text | ≤ 1 per 1,000 words |
| False alarms on `ar-clean` | at most 1 |
| False alarms on `ar-confusables` | at most 1 |
| Memory and speed in a bare browser test page | no more than today's deep check |
| File size | at most 15.5 MB |

- **Judged in later steps:** the false-alarm goal on fresh news and UN text,
  the extension size, and the under-300 MB memory goal.
- **The trial's weights don't ship.** The model is trained again from clean
  code under `training/slips/`, with a fixed seed, a length set in steps, and
  a data card.
- **Never used for training:** the owner's texts and QALB.
- **The next training should include `ض`/`ظ` slips** (see below).

## Results (2026-12-29)

**Method A met every goal except loaded memory:** 361 MB against 328 MB for
today's deep check (see "Memory and speed in the browser"). The owner accepted
that for this model. B and C were not tried: they would not clearly help, since
C is exported the same way as A and B keeps more bits, and the dynamic int8 file
misses too, at 343 MB. Nothing is published yet, and the extension is unchanged.
The data card is `training/slips/README.md`.

Training: 63,000 steps, seed 1, 8,851 s on the owner's graphics card. On
4,000 held-out Wikipedia sentences the full-size model fixes 80.7% of made
slips at 0.5 false alarms per 1,000 words.

### Two changes on the way

**1. A compresses weights only.** It was first built with onnxruntime's dynamic
int8, which also rounds the values passing through the model. Its answers moved
with padding and with the other sentences in a batch (by up to 1.8 in
log-probability, changing 110 best letters on 200 held-out sentences, measured
on an early checkpoint). Now only the stored weights are int8, and they are
turned back into 32-bit when the model is loaded. On the same checkpoint,
padding moved nothing, and the answers were closer to full size. The cost is
15 MB of browser memory after ten checks over the dynamic file.

**2. A change that only swaps `ض` and `ظ` is never blocked** (owner decision,
2026-12-29). Without this, A also missed an accuracy goal: `ar-errors` 160 of
209 (77%, must reach 78%) at the chosen levels, and at most 161 (still 77%) at
any level. Full size missed it equally, so B and C were not the remedy. The model had blocked nine correct fast-check fixes of `ض`/`ظ`, a swap
that is not in the training slips. With the exception, `ar-errors` is 169 of
209 (81%).

The rule was found by looking at that set's misses, so 81% is somewhat
flattering. The news, UN and owner texts contain no `ض`/`ظ` fast-check change,
so they say nothing about its false alarms. A general version, never blocking
any swap missing from the training, fixed 170 in `ar-errors` but added 6 false
alarms on the news and UN text (1.00 per 1,000 words), so it was not chosen.

### Levels

Add 4.5, verb person 4.5, block 5.5. The loosest whole levels that met every
limit were 4, 4 and 6; each was moved 0.5 to the cautious side.

### Accuracy

At those levels, with the exception, simulated outside the extension. Full size
and the compressed file give the same figures.

| Set | Must reach | Compressed file |
|---|---|---|
| `ar-owner-1000` fixed | ≥ 60% | 213 of 325 (66%), precision 96%, 1 false alarm |
| `ar-owner-text` fixed | ≥ 80% | 574 of 676 (85%), precision 98%, 0 false alarms |
| `ar-errors` fixed | ≥ 78% | 169 of 209 (81%), precision 97%, 0 false alarms |
| False alarms on the news and UN text, 55,533 words | ≤ 1 per 1,000 | 49, or 0.89 per 1,000 (361 fixes, 40 wrong fixes, precision 80%) |
| False alarms on `ar-clean` | at most 1 | 0 |
| False alarms on `ar-confusables` | at most 1 | 0 |
| File size | at most 15.5 MB | 14,581,057 bytes |

The news and UN changes (497 labels) were judged by Claude, not a native
reader. The same text was used to choose the levels, so it is not a fresh test.
The owner's fresh text is tried at the very end.

The feminine forms in `training/slips/tests/feminine.json` get no lead above 0,
at full size or compressed.

### Memory and speed in the browser

A bare test page in headless Chromium with 4 threads and the English and Arabic
fast models. Medians of 3 alternating rounds on a quiet computer. Memory is the
page's renderer process; a time is one deep check.

| | Today's deep check | Compressed file (A) | Dynamic int8, for comparison |
|---|---|---|---|
| Memory with models loaded | 328 MB | 361 MB | 343 MB |
| Memory after 10 checks | 402 MB | 376 MB | 361 MB |
| Time on the owner text | 286 ms | 65 ms | 63 ms |
| Time on correct text | 77 ms | 74 ms | 70 ms |

**Loaded memory is 33 MB higher than today's, so that goal is missed**, though
memory is lower after ten checks and both times are lower. All three runs of the
compressed file were above all three of today's. The test page's new side holds a
second copy of the dictionary, so its memory is slightly over-counted. The test page is not the extension, and its new side leaves out
blocking and the memory of recent sentences. Its megabytes can't be compared
with the design's 300 MB target.
