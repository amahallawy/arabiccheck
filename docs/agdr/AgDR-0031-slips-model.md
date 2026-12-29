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
  before misses a goal. The order is cheapest first. If all three miss, work stops and the owner is asked.
- **The model file is CC BY-SA 4.0** (owner decision).
- **`ar-confusables` has its own limit of 1 under SC-001, and `ar-errors` a
  lower bound of 78%** (owner decisions).

## Consequences

- **Results are not known yet.** The last task of the step 1 plan fills in
  which method passed, the file size, the chosen levels, the accuracy on each
  set, and the memory and time in the browser.
- **The checkpoint comes before the extension changes.** The compressed model
  must pass on accuracy, memory, speed and file size. The file may be at most
  15.5 MB, since removing the old model and the known-words list frees
  12.9 MB.
- **What the compression checkpoint must reach** (design, "Compression comes
  first" and "Goals"):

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
