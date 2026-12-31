# AgDR-0038: Load the deep check's model without unpacking it, and keep the word list as one string

**Status**: Proposed · **Date**: 2026-12-31 · **Decided by**: Claude; the owner asked for work on the open points of #89 on 2026-12-31 · **Issue**: #93 · **Extends**: AgDR-0010, AgDR-0032, AgDR-0034

## Context

The extension's checker process used 303–315 MB of private memory, over the
300 MB target. The owner accepted 297–307 MB for 0.2.0 only.

In Node, with both languages loaded, the model runtime's own memory grew from 37
to 104 MB when the deep check's 14 MB model was loaded, before it had read a
word. Our copy of the 100,000-word vocabulary took another 10–12 MB.

## Decision

### Load the deep check's model without constant folding

While loading a model, onnxruntime works out every part of it that doesn't
depend on the input. For this model that means unpacking the int8 weights to
floats. WebAssembly memory can grow but never shrink, so the room stays taken.

| Setting, with the fast check's model loaded first | Runtime memory |
|---|---|
| As before | 104 MB |
| No memory arena, no memory pattern, no prepacking, or "basic" optimization | 104 MB |
| The big model loaded first, so the other fits in what it frees | 102 MB |
| No optimization at all | 60 MB after loading, 72 MB after a check |
| **All optimization but constant folding** | **60 MB, before and after a check** |

It is one session setting, `optimization.disable_specified_optimizers`. It is
set for the deep check's model only: tinyfix-ar loads its own.

### Keep the vocabulary in the one string it came in

Two Maps of 100,000 strings become the file's text, a table of line starts and a
hash table of line numbers: 2.9 MB instead of 11.9.

| Option | For | Against |
|---|---|---|
| Share tinyfix-ar's list | Nothing kept twice | It is private to that package |
| Sorted bytes, as the missing words are (AgDR-0034) | Code that exists | The file is sorted by frequency, and holds more than Arabic letters |
| **Hash table of line numbers** | As fast as a Map; no sorting | About 50 lines of our own code |

The first change alone would meet the target. This one is kept too because it
costs the user nothing and also loads faster (15 ms against 49).

## Results

Side by side with the build before, on Windows:

| | Before | Now |
|---|---|---|
| Checker process after 1 check (3 rounds) | 305, 313, 311 MB | 257, 254, 255 MB |
| The same after 11 checks | 303, 310, 309 MB | 253, 251, 250 MB |
| Word list in Node | 11.9 MB | 2.9 MB |

- **Same answers.** On all marked sets, the sound-alike sets and 271,369 words
  of used-up news and UN text, all 5,423 suggestions are the same, with the same
  scores to three decimals. The model's raw outputs differ only by rounding.
- **Same word list.** 1.5 million lookups (every entry and near misses of each)
  gave the same rank, id and membership.
- **Speed.** The model alone runs about 3% slower: 97.5 ms against 94.7, the
  medians of 120 alternating runs. In the whole deep check on 100 words that is
  lost in the noise: 150 ms against 139 and 149 on the owner's text, 162 against
  163 and 155 on news, and 175 against 181 on the worst case (limit 206).
- **Size.** No new download; the extension stays at 48.9 MB unpacked.

## Consequences

- The setting is a name inside onnxruntime. If an update renames it, nothing
  fails except `packages/checker-ar/test/memory.test.ts`, which holds the
  runtime under 80 MB. A new deep model must pass it too.
- The English checker holds about 25 MB although an Arabic-only writer never
  needs it. Loading it on first use is possible, and not done here.
