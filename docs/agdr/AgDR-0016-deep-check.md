# AgDR-0016: A deep check after the fast check: a small Arabic masked language model reads each sentence

**Status**: Proposed (replaced by AgDR-0032) · **Date**: 2026-12-04 · **Decided by**: Claude; the owner decided timing, size and hosting (#33, 2026-12-04) · **Issue**: #33

## Context

After #27 and #28 the fast check (tinyfix-ar plus the speller) fixes 84 of
the 323 marked mistakes in `ar-owner-1000`. Of the rest:
- tinyfix-ar's best word is right for 43, but under its typo threshold;
- most of the others are dot typos in words outside tinyfix-ar's vocabulary,
  where the speller can't tell its candidates apart.

#29 surveyed offline models with licences we can ship. It measured a second
pass in which a masked language model scores candidate words in their
sentence. At thresholds with 0 false alarms on every Arabic set and on 45,000
words of Wikipedia text, `ar-owner-1000` went to 113 fixed with
`asafaya/bert-mini-arabic` and 123 with `asafaya/bert-medium-arabic`.

That pass costs about 7 ms (mini) or 46 ms (medium) per scored row on one
WebAssembly thread, and the owner's text needs about 120 rows per 100 words.
So it can't run inside SC-003's 100 ms.

## Owner decisions (2026-12-04)

- **Timing (SC-003):** the fast check keeps its 100 ms. The deep check's
  suggestions arrive afterwards, and editing the text cancels a running deep
  check.
- **Size (SC-004):** the first-load budget rises from 25 MB to 30 MB, and the
  deep model loads up front with the others.
- **Hosting:** nobody publishes the model as ONNX. We convert it from its
  pinned, hash-checked weights with a script under `training/`, attach the
  result to a GitHub release of this repository, and pin that URL and its
  SHA-256 in `models.lock.json`. CI stays Node-only.

## Options

### Model

| Option | For | Against |
|---|---|---|
| **bert-mini-arabic (MIT, 11M parameters, 20 MB int8, 14 MB gzipped)** | ~7 ms per row; +29 on `ar-owner-1000` in #29 | Fewer fixes than medium |
| bert-medium-arabic (MIT, 42M, 60 MB int8) | +39 in #29, 0 wrong | ~46 ms per row; 43 MB gzipped breaks even a 30 MB budget |
| CAMeLBERT-MSA (Apache-2.0, 110M) | Keeps hamza | 85 MB gzipped |
| AraBERT, MARBERT | | No licence |

### Where the pass runs

| Option | For | Against |
|---|---|---|
| Inside the fast check | One result | Breaks SC-003 on mistyped text |
| **After the fast check, in the same worker, cancelled by the next check** | Fast suggestions stay instant; one model runtime | Two results per check; the worker must yield so a newer check can cancel it |
| A second worker | Runs truly in parallel | A second copy of the runtime and its threads; the fast check would compete for cores |

### Hosting the ONNX file

| Option | For | Against |
|---|---|---|
| **Release asset on this repository, pinned in the lock** | The fetch script and its hash checks are unchanged; CI stays Node-only | A one-off publishing step for each new model |
| Convert in every build | No published binary | Python and its packages in CI and on every machine |

## Decision

- **Model:** `asafaya/bert-mini-arabic` at revision
  `aa66a0dafdb30f08882b4f0603a81c74af3d7ba1`, built into an ONNX graph by
  `training/deep-check/` and quantized to int8. Its WordPiece `vocab.txt`
  comes straight from the same Hugging Face revision.
- **The graph:** inputs `input_ids` [rows, length], `attention_mask` [rows,
  length] and `sel` [n], the flat positions to read. Output `logprobs` [n,
  vocabulary]: the log-probability of every piece at each selected position.
- **Scoring:** a candidate word's score is its pseudo-log-likelihood. Each of
  its pieces is masked in turn, with the sentence as typed around it, up to
  60 pieces on the left and 30 on the right.
- **Three rules,** applied to the words the fast check left unchanged,
  sentence by sentence as the fast check reads them. Each has its own
  threshold (`DEEP_THRESHOLDS` in `packages/checker-ar/src/index.ts`):

  | Rule | Words asked | Candidate | Score | Threshold |
  |---|---|---|---|---|
  | `known` | In tinyfix-ar's vocabulary, where tinyfix-ar's margin for its best word is at least −2 | tinyfix-ar's best word, **only when it differs from the typed word in dots alone** | tinyfix-ar's margin + 0.5 × the masked LM's lead of that word over the typed one (#29's `sum0.5`) | 9.7 |
  | `dots` | Outside its vocabulary, up to 15 letters | The masked LM's best of the vocabulary words one or two dot changes away (ب ت ث ن ي ى, ج ح خ, د ذ, ر ز, س ش, ص ض, ط ظ, ع غ, ف ق, ه ة) | Its lead over the typed word | 13.8 |
  | `clitic` | As `dots`, when the speller reads the word as a known word with clitics or endings (its strong reading, such as `بأغلب` as ب + أغلب) | As `dots` | As `dots` | 18 |

  - A change between ي ت ن أ right after an optional clitic is never
    proposed (`سنلتقي` → `سيلتقي`): it changes the person of a verb, which
    is a choice, not a typo.
  - **Why `known` is dots-only:** #29's `sum0.5` rule also proposed changes
    of a clitic or a letter added or dropped. On the Wikipedia text those
    were nearly all false alarms (`للإمبراطور` → `الإمبراطور`, `فبحسب` →
    `وبحسب`, `غون` → `غضون`, `بكلفة` → `بتكلفة`).
  - **Why `clitic` is held higher:** a strong reading means the typed word
    is probably correct Arabic. At 13.8 the rule turned `بأغلب` into
    `بأعلى` (17.37) on the Wikipedia text.
  - **Why 15 letters:** two dot changes make about (5n)² strings for a word
    of n letters, so a long run of letters with no space would stall the
    worker. No proposal in the calibration was over 10 letters. It is the
    speller's own limit (`TWO_EDIT_MAX_LENGTH`).
- **Thresholds:** set at 0 false alarms on `ar-clean`, the correct words of
  `ar-errors`, 35 correct sentences that use the rarer word of a confusable
  pair (`eval/sets/ar-confusables.jsonl`), and a Wikipedia text.
  - The Wikipedia text is the corrected side of tinyfix-ar's `wiki_edits`
    dev split (CC BY-SA 4.0, 1,494 sentences, about 45,000 words). It is
    used for evaluation only and never committed.
  - It is corrected only at the edited word, so it still holds real typos.
    Every change on it was read by hand.
- **Worker:**
  - The `result` message is unchanged. When the checker has a deep check,
    the worker then posts `deep-result` for the same version, holding every
    suggestion, fast and deep, merged.
  - tinyfix-ar's judge pass for the known words runs as one batch over the
    whole check, as in the fast check. The model scales its activations per
    batch, and the thresholds were calibrated on whole-check batches. It
    costs about one fast check.
  - The masked LM runs 8 rows per call (`ROWS_PER_RUN`). Between calls the
    worker checks for a newer check and stops if there is one. While the
    deep model is still loading, `unlessStale` gives up the wait as soon as
    a newer check arrives. So a newer check waits for at most the judge pass
    and one 8-row call.
- **Eval:** `npm run eval` runs the deep check after the fast one for Arabic,
  so the tables report what the page shows once both have finished.

## Consequences

### Results

`npm run eval`: the fast check alone (main 203a9c1) → fast and deep check.
Fixed / wrong. False alarms stay at 0 per 1,000 correct words on every set,
per sentence and in paragraphs.

| Set | Per sentence (`careful`) | In paragraphs |
|---|---|---|
| ar-owner-1000 (323 errors) | 80 → **107** / 0 (33.1%) | 84 → **111** / 0 (34.4%) |
| ar-owner-text (676 errors) | 450 → 461 / 11 | 465 → 475 / 10 |
| ar-errors (211 errors) | 169 → 171 / 4 | 169 → 171 / 4 |
| ar-clean | 0 changes | 0 changes |
| ar-confusables (35 correct sentences) | 0 changes | 0 changes |

- English is unchanged: the deep check is Arabic-only.
- **One new wrong fix** in paragraphs, on `ar-owner-text`: `ثحرص` → `نحرص`,
  where `يحرص` was meant. Both are one dot change away, and the masked LM
  picked the wrong person.
- **Wikipedia text, with the shipped code:** 5 changes per sentence and 4 in
  paragraphs. All fix real typos left in the article text (`تضغظ` → `تضغط`,
  `ثلاتاء` → `ثلاثاء`, `التسعنيات` → `التسعينات` twice, `تسميتة` →
  `تسميته`), so 0 false alarms.
- #29 measured +29 on `ar-owner-1000` for this model. The stricter rules
  above give up 2 of them (113 → 111) to keep the Wikipedia text clean.

### Headroom, and what is not held out

- Some thresholds are tight. In a correct sentence the confusable `بوم` →
  `يوم` scores 9.18 against `known`'s 9.7. On the Wikipedia text `بأغلب` →
  `بأعلى` scores 17.37 against `clitic`'s 18.
- **No large clean text is fully held out.** The thresholds were chosen with
  all of the Wikipedia text in view. Calibrating on its first half alone
  lets `بأغلب` → `بأعلى` through on the second half, about 0.04 false alarms
  per 1,000 words.
- A larger clean Arabic text to recheck these thresholds is future work, and
  so is handling names and foreign words in the `dots` rule. #29 measured
  that looser thresholds reach 168 of 323 with bert-mini once those are
  handled (177 was bert-medium's figure). AgDR-0017 does this.

### Speed and size

| 100-word paragraph, Chromium, 4 threads (`speed.spec.ts`, median of 3–5) | Fast check (SC-003, ≤ 100 ms) | Deep check, after it |
|---|---|---|
| The owner's text (105 words, many mistakes) | 61 ms | 206 ms |
| Correct text (102 words) | 43 ms | 59 ms |

- The fast check is unchanged and keeps SC-003. The deep check has no limit
  (owner decision) and runs after it.
- In Node, on one thread, the deep check took 213 s for the Wikipedia text
  (both modes, about 90,000 words).
- The model adds about 10 MB to the first load, about 25.5 MB in total,
  under SC-004's new 30 MB.

### Other consequences

- The page shows two rounds of suggestions for one check. Typing cancels the
  second.
- A new model in `models.lock.json` (`ar-deep`), served from this
  repository's release `model-bert-mini-arabic-int8-1`. A new conversion
  means a new release and a new pin.
- `NOTICE` lists the model (MIT). Its data card in
  `training/deep-check/README.md` gives its training data as the model card
  states it: OSCAR, Arabic Wikipedia and unnamed "other Arabic resources".
- #32 (a lower typo threshold for tinyfix-ar) is closed. The `known` rule
  covers part of it, with the sentence as evidence, and its 35 correct
  sentences became `ar-confusables`.
