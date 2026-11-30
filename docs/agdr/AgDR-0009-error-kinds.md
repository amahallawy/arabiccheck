# AgDR-0009: Error kinds in the evaluation — computed per word, declared only where the letters can't tell

**Status**: Proposed · **Date**: 2026-11-29 · **Decided by**: Claude, plan approved by the owner ("go", 2026-11-29) · **Issue**: #17

## Context

The owner's own testing found mistakes the seed sets never tested (`تشفيل` →
`تشغيل`, words outside the Arabic model's vocabulary), and a single precision
and recall figure per set hides which kinds of mistake fail. #17 asks for
results **per kind** of mistake, and #18 (a spelling check for unknown words)
needs to show what it adds per kind. AgDR-0004's JSONL schema has no kind.

Questions:

1. Who names the kind of each mistake: the set author, or the scorer?
2. How to report "the model doesn't know this word", which is a fact about the
   model, not about the mistake.
3. What precision means per kind, since a false alarm has no kind.

## Options

| Option | For | Against |
|---|---|---|
| A `kind` on every case, written by hand | Simple; the author's intent | A case often holds two mistakes of different kinds; the owner's 72 noisy sentences hold about nine each, so per-case labels can't split them. Hand labels drift from the text |
| **Kind computed per word from the typed and expected letters; an optional declared `kind` on a case, checked against the computed one** | Works for every set, including the owner's text and external sets, with no labelling; a declared kind catches my own labelling mistakes | Needs a classifier; a few kinds (common written forms such as `لاكن`) can't be told from the letters, so those must be declared |
| Kind from the checker's own `detail` | No new code | Describes the change the checker made, not the mistake; misses have no detail at all |

For the vocabulary: either a hand-written `kind: "unknown word"` (which goes
stale whenever the model changes), or the runner looking each typed word up in
the shipped Arabic model's `vocab.txt` (always current).

## Decision

- **`eval/src/kinds.ts`** gives each error word a kind, from the typed and
  expected words alone, in this order:
  - `hamza`: every letter that differs is a hamza form or its seat (ا أ إ آ ء ؤ ئ و ي ى), and at least one side is a hamza;
  - `taa-marbuta` (ه / ة), `alef-maqsura` (ي / ى);
  - `sound-alike`: letters often confused by sound (س / ص, ت / ط, د / ض, ذ / ز, ذ / ظ, ز / ظ, ث / س, ض / ظ, ق / ك, ح / ه);
  - `dots`: the letters share a shape and differ only in dots (ب ت ث ن ي, ج ح خ, د ذ, ر ز, س ش, ص ض, ط ظ, ع غ, ف ق);
  - `keyboard`: neighbouring keys on the standard Arabic keyboard (ف / غ, ك / م, …), or on QWERTY for English.
    A pair that is both one shape and neighbouring keys (ع / غ, ف / ق, ب / ي, س / ش, ج / ح / خ) counts as
    `dots`, because `dots` comes first: the letters can't tell a slip of the finger from a misread dot;
  - `letter`: any other single-letter swap; `swap`: two neighbouring letters swapped;
  - `extra-letter` / `missing-letter`; `mixed` when the differing letters fall into different kinds; `other`.
  When several letters differ and all are the same kind, the word gets that kind.
- A case may **declare** `"kind"`. For a kind the classifier knows, the loader
  rejects the case unless every error word in it computes to that kind. The
  declared-only kind is `written-form` (`لاكن` → `لكن`, `هاذا` → `هذا`), which
  overrides the computed kind; since nothing can check it, a `written-form`
  case must have exactly one mistake. `إنشاء الله` → `إن شاء الله` changes the word
  count, so it waits for the M2 scorer (AgDR-0004).
- **Vocabulary**: `npm run eval` looks each typed Arabic error word up in the
  shipped `vocab.txt` (punctuation, diacritics and tatweel removed) and
  reports, per set, how many mistakes are in words the model doesn't know and
  how many of those were fixed. Nothing about the model goes into the sets.
- **Per kind**, the report gives errors, fixed, wrong fixes, recall, and
  precision on those errors: fixed / (fixed + wrong fixes). A change to a
  correct word has no kind, so false alarms stay a per-set figure (clean sets,
  SC-001). The README says so.

## Consequences

- Every existing set, the owner's text and any local set get per-kind numbers
  without relabelling.
- The classifier's kinds are a description of the letters, not grammar: `من`
  → `مب` is "dots" whether or not a typist meant it. Good enough to show where
  the checker fails; not a linguistic analysis.
- When the Arabic model changes, the "unknown to the model" count changes with
  it, which is what #18 needs to measure.
