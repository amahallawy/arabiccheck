# AgDR-0017: The deep check leaves alone words that Arabic Wikipedia uses often

**Status**: Proposed (replaced by AgDR-0032) · **Date**: 2026-12-06 · **Decided by**: Claude; the owner chose the setting and approved the Wikipedia download (#35, 2026-12-06) · **Issue**: #35

## Context

AgDR-0016's deep check fixes 111 of the 323 marked mistakes in
`ar-owner-1000`. Its `dots` and `clitic` thresholds (13.8 and 18) are high
because names, foreign words and correct words outside tinyfix-ar's
100,000-word vocabulary look like typos of a real word to the masked LM.

QA of #33 noted that its 45,000 words of Wikipedia text were used to set
the thresholds, so nothing tested them fresh. #35 measured on new text:

- **A 150,000-word random sample of Arabic Wikipedia** (7,937 sentences from
  3,196 lead sections, eval only, never committed). The shipped deep check
  made 3 changes: 2 real typo fixes and 1 false alarm, `وإيثرنت` ("and
  Ethernet") → `وإنترنت`.
- **Looser thresholds on the same sample** (`dots` and `clitic` 7.7) added 3
  real fixes and 43 false alarms. All were read by hand:
  - names and foreign words: `مينوغ` (Minogue), `باختين` (Bakhtin),
    `ومكبث` (Macbeth), `غزني` (Ghazni);
  - correct words tinyfix-ar doesn't know: `النيص` (porcupine), `نحاتة`
    (sculptress), `الاستجمام`.
- **Simple signals don't separate them from typos.** None of these did: the
  word repeating in the text, a title before it, Latin script nearby, a
  bracket after it, or the word being in bert-mini's own vocabulary.

What the false alarms share is that real Arabic text uses them. The owner's
typos (`المثساقظة`, `غلتلا`) don't appear anywhere.

## Owner decisions (2026-12-06)

- **Download:** the Arabic Wikipedia article dump
  `arwiki-20261201-pages-articles.xml.bz2` (2.05 GB, SHA-1 `58d5d34c…`,
  matched) for measuring. It is kept under `eval/local/` and never committed.
- **Setting:** "Careful", which is `dots` 11.5, `clitic` 12, and a 10-page
  cut-off, with 1 wrong fix on `ar-owner-1000`. The owner chose it over
  "Bolder" (`dots` 10: 5 more fixes, and a new wrong fix, `يلامش` → `يلامس`
  where `تلامس` was meant).
- **`dots` is 11.8 in the end**, to keep to that choice. In the real check
  `dots` 11.5 also made a second wrong fix, `ثحب` → `يجب` on `ar-owner-text`.
  Calibration had scored it 11.35, below the threshold. It is explained under
  "Why `dots` 11.8".

## Options

| Option | For | Against |
|---|---|---|
| Keep the thresholds | No new file | 1 false alarm per 150,000 fresh words already; recall stays at 111 |
| Signals in the text (repeats, titles, Latin nearby) | No new file | Measured: none separates names from typos |
| **A list of words Arabic Wikipedia uses often, which the deep check leaves alone** | Stops names, foreign words and correct words outside the vocabulary in one step; the owner's typos aren't on it | A new file to ship (CC BY-SA); a typo common enough on Wikipedia is left alone too |
| Retrain or fine-tune a model | Could learn names | Can't train on QALB (ADR-0005); PyTorch is blocked on the owner's PC; much more work |

Where the list is applied:

| Option | For | Against |
|---|---|---|
| Skip listed words before scoring | Less model work | Measured: it changes which rows the model scores together, and the int8 model's scores shift with that. `ar-owner-1000` got a wrong fix calibration had below threshold (`يلامش` → `يلامس`) |
| **Score every word as before, then drop listed words' proposals** | The model sees exactly the batches it was calibrated on | No speed gain |

## Decision

**A known-words list.**
- **Which words:** every word on at least **10** Arabic Wikipedia articles.
- **What the deep check does with it:** after scoring, it drops a `dots` or
  `clitic` proposal whose typed word is on the list. The same goes for a word
  whose rest is on the list after a leading `و` or `ف` ("and"), when it is
  longer than 3 letters. Without that, `وإيثرنت` is on only 3 pages, though
  `إيثرنت` (Ethernet) is on many.
  - The code is `leftAlone` and `onKnownList` in
    `packages/checker-ar/src/deep.ts`.
- **The `known` rule is unchanged:** it only asks about words in tinyfix-ar's
  vocabulary, which are all common.

**New thresholds:**

| Rule | Was | Now |
|---|---|---|
| `known` (dot change only) | 9.7 | 9.7 |
| `dots` | 13.8 | **11.8** |
| `clitic` | 18 | **12** |

**Why 10 pages:**
- At a lower cut-off, more of the owner's real typos are left alone. A
  cut-off of 5 gives 4 fewer fixes on `ar-owner-1000` than 10.
- At 20 and above, false alarms come back once `dots` is below 11.
- With `clitic` at 12, every `dots` value from 10 to 12 gives 0 false alarms
  on both Wikipedia calibration texts, so the threshold doesn't sit on an
  edge.

**Why `dots` 11.8:**
- **Calibration** replays the deep check on saved scores, with its sentences
  grouped as the calibration run grouped them. On that replay, 11.5 was the
  lowest `dots` value that added no new wrong fix. Below it:
  - `dots` 11 adds `يلامش` → `يلامس`, scored 11.47;
  - `dots` 10 adds `ثحب` → `يجب`, scored 11.35.
- **`npm run eval`** checks each sentence on its own and scores `ثحب` at
  11.75. So at 11.5 it made that wrong fix on `ar-owner-text`, and that set's
  precision fell from 97.7% to 97.5%.
- **At 11.8** that is gone, and the only new wrong fix is the one the owner
  accepted. Raising a threshold only removes changes, so the held-out check
  below, run once at 11.5, still holds. Its figures here are given at 11.8.

**What the list holds:**
- **Words:** only those the deep check could ever ask about: outside
  tinyfix-ar's vocabulary, with at least one candidate from
  `unknownCandidates`. It also holds words that become such a word with a `و`
  or `ف` in front. This gives the same results as the full list of 431,281
  words.
- **Size:** 54,702 words, 599 KB of sorted UTF-8 text, one word per line.
- **Counted from:** the 1,337,940 article pages of the 2026-12-01 dump. Words
  have diacritics and tatweel removed.
- **Left out:** redirects, and the 3,195 pages the 150,000-word sample came
  from, so that sample stays a fair test for later calibration. Their page IDs
  are in `training/known-words/exclude-pages.txt`.

**How it is built and shipped:**
- `training/known-words/build.ts` builds the list. Its `count` step reads the
  dump; its `list` step uses `@arabiccheck/checker-ar`'s own
  `unknownCandidates`.
- It is a release asset of this repository, pinned with its SHA-256 in
  `models.lock.json` as the set `ar-known`.
- Its licence is CC BY-SA 4.0, because it is derived from Wikipedia text. The
  list is a separate file with its own NOTICE entry; it is not part of the
  MIT code.
- **Data card:** `training/known-words/README.md`.

**How it loads:**
- The checker's option is `knownWordsBaseUrl`, and the worker's init message
  carries `knownWords`. Both load alongside the deep model.
- The deep check needs the list. With the lower thresholds it would make
  false alarms without it, so a missing list fails the deep check the same
  way a missing model does.
- `DEEP_ID` moves to `arabiccheck-deep@2+bert-mini-arabic@aa66a0d+arwiki-20261201`.

## Consequences

### Results

From `npm run eval`. Every row has 0 false alarms per 1,000 words, before and
after.

| Set, configuration | Before (AgDR-0016): fixed, precision | Now: fixed, precision |
|---|---|---|
| `ar-owner-1000`, per sentence | 107 of 323, 100% | **112**, 99.1% |
| `ar-owner-1000`, paragraphs | 111, 100% | **118**, 99.2% |
| `ar-owner-text`, per sentence | 461 of 676, 97.7% | 464, 97.7% |
| `ar-owner-text`, paragraphs | 475, 97.9% | 478, 98.0% |
| `ar-errors`, both | 171 of 211, 97.7% | 171, 97.7% |
| `ar-clean`, `ar-confusables`, English | 0 changes or unchanged | the same |

- **The one new wrong fix**, on `ar-owner-1000`: `والمفاهث` → `والمقاهي`, where
  the reference has `المقاهي`.
  - This is why precision on that set is under 100%, the trade-off the owner
    accepted.
  - Recall rises on every set that has mistakes.

Wikipedia calibration texts, replayed, with every change read by hand:

| Text | Before | Now |
|---|---|---|
| 150,000-word sample | 1 false alarm (`وإيثرنت`) | **0** false alarms; 3 real fixes, 1 debatable |
| 45,000-word dev text (#33) | 0 false alarms | 0 false alarms; 3 real fixes |

### Held-out check

The tinyfix-ar `wiki_edits` test split was not used for any choice. It is
1,284 sentences and 40,115 words, CC BY-SA 4.0, and eval only.
- **How it was run:** once, with `dots` 11.5, and every change was read by
  hand (labels kept locally). The figures below are at 11.8, the final
  setting.
- **What the reference is:** Wikipedia edits that fixed one typo each, so
  other typos remain in them.

| Clean text (the corrected sentences) | Before | Now |
|---|---|---|
| False alarms | **2**: `الإيثرنت` (Ethernet) → `الإنترنت`; `تتحدر` → `تنحدر` (paragraphs) | **0** |
| Real typo fixes | 2 | 3 per sentence (`وإنة`, `تعيننة`, `ثناثرت`), 3 in paragraphs (`يظاهرة` instead of `ثناثرت`) |
| Wrong changes to words that were already wrong | 0 | 1: `5 سركات` (gears) → `شركات` ("companies"), where `سرعات` ("speeds") was meant |

### Limits

- **Typos that happen to be on Wikipedia:** a typo that is on the list is
  left alone by the `dots` and `clitic` rules. tinyfix-ar's own fixes and the
  `known` rule don't use the list.
  - On `ar-owner-1000` this holds back 6 fixes. They are short strings that
    Wikipedia uses as names, abbreviations or transliterations: `قت` (75
    pages), `قن` (88), `أث` (26), `النب` (34), `الساب` (17), `بييه` (38).
  - Three of them (`النب`, `قن`, `الساب`) were fixed before this change.
  - The net gain shown above already counts these losses.
  - A later change could exempt words of 2–3 letters. That needs its own
    calibration, because the held-out text has now been used.
- **Replay vs live scores:** the replay used for calibration and the live
  check group sentences differently, so their scores can differ by about 0.4.
  The final threshold was checked with `npm run eval`.
- **Bias in the dev text:** the 45,000-word dev text from #33 was not left out
  of the counts. Its own pages add at most one page to a word's count.
- **Rebuilding:** the list depends on tinyfix-ar's vocabulary and on the deep
  check's candidate rule (`DOT_GROUPS`, `DOTS_MAX_LENGTH`, prefix swaps). If
  any of them changes, the list must be rebuilt.

### Speed and size

- **Speed:** the deep check scores the same rows as before. The list adds one
  set lookup per proposal. Browser medians are in the PR.
- **Size:** first load grows by 599 KB raw, or 150 KB gzipped. Measured the
  way SC-004 is (models and runtime, gzip), first load is about 25.6 MB of
  the 30 MB budget.
