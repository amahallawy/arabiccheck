# AgDR-0034: A list of the words the Arabic dictionary is missing

**Status**: Proposed · **Date**: 2026-12-29 · **Decided by**: Claude; the owner asked for the missing words on 2026-12-29 · **Issue**: #85 · **Extends**: AgDR-0032, AgDR-0033

## Context

The Arabic dictionary is tinyfix-ar's vocabulary: 94,165 correct words, one
form each. It lacks many ordinary ones, such as `البصاق`, `عصفورا` and
`نافذته`. After #83 this costs in two ways:

- **Mistakes no check can fix.** Of the 90 mistakes of `ar-owner-1000` that
  aren't fixed, 17 need a word that isn't in the dictionary.
- **Wrong suggestions.** Of the 32 wrong letter changes left on #83's news and
  UN sample, 25 are of words it has no entry for, most of them correct.

## Options

| Option | For | Against |
|---|---|---|
| **Words counted in Arabic Wikipedia** | Already here: the typing-slips model's training text. Its licence (CC BY-SA 4.0) is one we ship under | Holds Wikipedia's own mistakes |
| A Hunspell or Ayaspell dictionary | Made by hand | GPL, LGPL or MPL, not checked further; its rules need an engine in the browser |
| Generating forms from roots | Covers rare forms | Much more work, and accepts many strings nobody writes |

## Decisions

### What is in the list

269,345 words: each in at least 5 of the 5.7 million sentences, of 3 to 20
letters, not in tinyfix-ar's `vocab.txt`, and not a likely mistake. A word is
taken for a likely mistake when a commoner word differs from it only in hamza,
`ة`/`ه` or `ى`/`ي`, or when a word one dot away is over 100 times as common. The
data card is `training/words/README.md`.

### What it is used for

| Use | Effect |
|---|---|
| The speller leaves a listed word alone, except for a final `ه` that may be `ة` | Fewer wrong suggestions |
| The deep check may suggest a listed word | More fixes |
| The deep check needs the valid-word lead (4, not 2) to change a listed word | Fewer wrong suggestions |

The checks' ids become `arabiccheck-spell@3` and `arabiccheck-slips@3`, since their
results change. AgDR-0032 turned down a stricter level for words from a Wikipedia
list, as not worth 0.6 MB for that alone. Here the list is loaded for the other two
uses anyway, so the level costs nothing more.

A listed word gets no rank, so the speller never suggests one itself, and
tinyfix-ar's model never sees them.

### How it was chosen

Tried on #83's calibration text and its fresh sample, now used up as a test:
109,364 words of news and UN text. "Gone" and "new" are changes against today.
All rows but the last include two-letter words.

| Least sentences | `ar-owner-1000` (235) | `ar-owner-text` (594) | `ar-errors` (168) | Gone | New |
|---|---|---|---|---|---|
| 50 | 236 | 592 | 168 | 2 | 1 |
| 20 | 238 | 592 | 168 | 12 | 4 |
| 10 | 238 | 594 | 168 | 20 | 5 |
| 5 | 240 | 596 | 168 | 26 | 6 |
| **5, no two-letter words (shipped)** | **240** | **596** | **168** | **22** | **6** |

- **Two-letter words are out.** With them, four more changes went, all of words
  cut in half by broken characters. `عة` or `تغ` is a slip far more often than a word.
- **The ratio of 100** kept correct words such as `المسرفة` (`المشرفة` is 36
  times as common), at 2 fixes on `ar-owner-text`.
- **Listed words with clitics** (`و`, `ب`, `ه` …) are not accepted by the
  speller: that lost 3 of the 168 fixes on `ar-errors`.
- **A higher lead for suggesting listed words** was tried. It took away 2 to 5
  new changes, some of them right, and 1 to 4 fixes. Not worth another level.

### How it is shipped

- **Its own set, `ar-words`,** from its own release: one set in the lock file has
  one release and one licence.
- **Gzipped.** Unpacked it is 3.9 MB, which would put the extension over its
  50 MB limit. The browser unpacks it with `DecompressionStream`, so no
  dependency is added. The file is `words.gzip`, not `.gz`: a web server sends a
  `.gz` file as compressed for transfer, so the browser unpacks it first and the
  checker's own unpacking fails. The offline browser test caught this.
- **Kept as bytes, one per letter,** and searched by halving: 2.1 MB in memory.
  A `Set` of the strings takes 19 MB.
- **It loads with the fast check.** If it is missing or changed, Arabic checking
  fails and names the file, as for tinyfix-ar's own files.

## Results

In the real checker (`npm run eval`, one case at a time):

| Set | Fixed | Precision | False alarms |
|---|---|---|---|
| `ar-owner-1000` | 240 of 325 (73.8%; 235 before) | 95.6% (96.3% before) | 1 |
| `ar-owner-text` | 596 of 676 (88.2%; 594 before) | 98.0% (97.7% before) | 0 |
| `ar-errors` | 168 of 209 (80.4%; the same) | 96.6% (the same) | 0 |
| `ar-clean`, `ar-confusables` | | | 0 and 0 |

**Fresh news and UN text,** drawn after the settings were fixed, from 56 places,
with no text used before. Run once:

| 55,137 words | False alarms | Per 1,000 words |
|---|---|---|
| Without the list | 39 | 0.71 |
| **With it** | **30** | **0.54** (limit 1) |

Nine words are no longer wrongly flagged, and no right suggestion was lost. A
tenth, `تخمة`, still is, with another replacement. **Claude judged these changes, and a
second Claude reviewer checked them; no native reader has.** Counting every
doubtful one as a false alarm gives 41, or 0.74.
This sample is easier than #83's, so compare the two rows, not the two samples.

| | Before | Now | Limit |
|---|---|---|---|
| Unpacked extension | 48.5 MB | 49.4 MB | 50 MB |
| First load of the page, gzipped | 28.6 MB | 29.4 MB | 30 MB |
| Fast check, about 100 words (medians, two texts) | 52 and 66 ms | 51 and 72 ms | 100 ms |
| Deep check, about 100 words not seen before | 75–88 ms | 70–80 ms | 206 ms |
| The list in memory, measured in Node | | 2.1 MB | |

The memory of the whole checker process was not measured again. AgDR-0032 found
it near the 300 MB target, and the owner is asked about it before 0.3.0.

## Consequences

- **Little room is left** in both size limits. A bigger model needs a smaller
  file elsewhere, or new limits.
- A mistake that is common enough on Wikipedia to be listed is now left alone
  by the speller.
- The gain in fixes is small because most mistakes left are of another kind: of
  the 85 not fixed in `ar-owner-1000`, most need a word that was already known.
- Mistakes with swapped, added or dropped letters can be in the list, such as
  `كارولس` for `كارلوس`: the filters only look at look-alike letters and dots.
- If `vocab.txt` changes, the list must be built again.
