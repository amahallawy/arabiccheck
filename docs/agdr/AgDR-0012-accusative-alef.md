# AgDR-0012: The speller reads the indefinite accusative alef as an ending

**Status**: Proposed · **Date**: 2026-12-01 · **Decided by**: Claude, fix approved by the owner ("Yes, fix #23", 2026-12-01) · **Issue**: #23

## Context

On the owner's corrected 1,000-word text, the speller changed the correct
`حقولا` to `كقولا`, three times. `حقولا` is `حقولًا`, the indefinite accusative
of `حقول`, written with a final alef. The word isn't in tinyfix-ar's
vocabulary, so the model leaves it to the speller (AgDR-0010).

The speller's known-word test (`isKnown`) removes clitics, an inflection and a
pronoun, but it has no alef ending. So `حقولا` was unknown, and a neighbouring-key
edit built `ك` + `قولا` (rank 16,429) as a clear winner.

The eval sets never contain this case, so a synthetic set measured it.

- **Correct accusatives:** each of the 20,000 most frequent listed words of
  three letters or more, plus `ا`, where that form is outside the vocabulary.
  That gives 6,465 forms. The words that can't take the alef were left out:
  ones with `ال`, and ones ending in `ة ى ا اء`.
  - Today the speller flags 1,084 of them, for example `تقديما → بقديما` and
    `يعملا → بعملا`.
  - Not every form is good Arabic (`حيثا`), but a large share is.
- **Typos:** every one-dot typo of a listed word ending in `ا` that falls
  outside the vocabulary: 9,296 typos. Today the speller fixes 7,450 of them.

## Options

| Option | Correct accusatives flagged | Dot typos fixed | Notes |
|---|---|---|---|
| Today | 1,084 | 7,450 | The false alarm |
| A. Add `ا` as an inflection, so it combines with every proclitic and pronoun like the others | 0 | 7,092 | The most generous. It also accepts `ال` + stem + `ا` and `ب` + stem + `ا`, which Arabic never writes |
| B. A separate accusative ending: only after nothing, `و` or `ف`; no pronoun; a stem of 3+ letters that is known, including through the imperfect-prefix swap | 0 | 7,227 | |
| **C. As B, but the stem itself must be in the list** | **0** | **7,264** | The strictest, and it hides the fewest typos |
| D. Keep `isKnown` and stop keyboard-only candidates on words ending in `ا` | n/a | | Treats a symptom: the same word is still unknown, and a dot candidate would still flag it |

Options A, B and C each remove the three `حقولا` false alarms. On the eval
sets each changes one suggestion: `يعيدا → بعيدا` in `ar-errors` is no longer
made. That suggestion was a wrong fix: the expected word is `سعيدا`. `يعيدا` is
also a real form (the dual verb in `أن يعيدا`), so a guess there was never safe.

## Decision

**Option C** (`isAccusative` in `packages/checker-ar/src/spell.ts`). A word is
known when it is a stem in the list plus a final `ا`, and:
- nothing, `و` or `ف` comes before the stem. A noun after `ال` or a preposition can't take the alef, and a pronoun can't follow it;
- the stem has three letters or more. Two-letter stems are what make the other suffixes too generous (#24);
- the stem's accusative really is stem + `ا`. Stems ending in `ة`, `ى` or `ا` take tanween without the alef. So do nouns ending in `أ` (`خطأً`), but those stay allowed: excluding them flagged correct dual verbs (`قرأا → قرأت`, `أنشأا`, `أخطأا`) in the synthetic set. That leaves the rarer misspelling `خطأا` unflagged. A final `ء` after a letter that joins sits on `ئ` before the alef: `شيء` becomes `شيئًا`, so `شيءا` is still corrected to `شيئا`. After a letter that doesn't join, the alef is written: `جزء` becomes `جزءًا`.

The same rule also accepts dual verbs (`استخدما`, `يعملا`), which are correct
too.

## Consequences

- 0 of the 6,465 synthetic accusatives are flagged now, against 1,084 before. The 6 still flagged are all misspellings: their `ء` should sit on `ئ` before the alef (`شيءا → شيئا`, `مليءا → مليئا`, `سيءا → سيئا`).
- About 2.5% of the synthetic dot typos on `…ا` words are no longer fixed: 7,264 against 7,450. Each one now reads as a known stem plus the alef.
- `npm run eval`: `ar-errors` loses one wrong fix (`يعيدا → بعيدا`, where `سعيدا` was meant), so its precision rises from 97.0% to 97.6% and its recall stays at 77.3%. Every other result is unchanged, and false alarms stay at 0 on every set, per sentence and in paragraphs.
- Dual verbs with a pronoun (`كتباه`) are still not read as known. That is no worse than before, and nothing has hit it yet.
