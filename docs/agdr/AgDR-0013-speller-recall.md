# AgDR-0013: Three ways the Arabic speller reaches further, each limited to dot mistakes

**Status**: Proposed · **Date**: 2026-12-02 · **Decided by**: Claude, issue scope approved by the owner (#24, "Yes", 2026-12-02) · **Issue**: #24

## Context

The owner typed a 1,004-word story, applied every suggestion the checker made,
then marked the 323 words that were still wrong. That text is now the test set
`ar-owner-1000`. The owner confirmed five corrections and one unmarked typo,
`تستيقط → تستيقظ`. Each of its sentences is a case, and its other 681 words are
correct text.

On `main` the checker fixes none of the 323. Tracing every miss through the
checker found these speller causes (AgDR-0010 describes the speller):

| Cause | Words | Example |
|---|---|---|
| Two letters wrong, almost always dots. The speller only tries one-letter edits | 94 | `قكزة → فكرة` |
| The typo reads as a known word with clitics, and `isKnown` accepts it | 73 | `وهت` as `و` + `هت` |
| The right word is rarer than `MAX_RANK` (20,000) | 26 | `يتباذلون → يتبادلون` (rank 53,555) |

The other misses are real words only the model can judge (101), and ties
between equally good candidates (18). Both are out of scope (#24).

### How each option was measured

Each option was measured on the speller alone. The candidates were each set's
words outside the model's vocabulary, which are the speller's words. Two
precision proxies were added, because the eval sets hold few correct words that
the speller sees:

- **Hidden words:** every fifth valid vocabulary word (18,851 words), each
  hidden from the list in turn, so it looks unknown. Any suggestion counts as a
  false alarm. This is pessimistic: in use, those words are in the vocabulary
  and the model judges them.
- **Clitic forms:** correct forms of the 40,000 most frequent listed words, with
  `و ف ب ك وب وال بال لل` before them or `ها هم ه` after them, where the form
  falls outside the vocabulary (120,792 forms). These are what the speller
  actually sees in correct text.

## Options

The table gives speller-only results: fixed / wrong fixes / false alarms on the
set's words outside the vocabulary, then the two proxies. Rows marked * were
measured before `تستيقط` was marked, so its correct fix counts there as a false
alarm on `ar-owner-1000`.

| Option | `ar-owner-1000` | `ar-owner-text` | `ar-errors` | `ar-clean` FA | Hidden words flagged | Clitic forms flagged |
|---|---|---|---|---|---|---|
| `main` | 0 / 0 / 0 | 361 / 9 / 0 | 35 / 3 / 0 | 0 | 5.92% | 1,488 (1.23%) |
| **1. Two dot mistakes**, whole common words, clear winner, 4+ letters | +39 / 0 / 0 | +0 | +0 | 0 | 6.06% | +0 |
| Two dot mistakes, ratio 8 | +38 / 0 / 0 | +0 | +0 | 0 | 6.05% | |
| Two dot mistakes, 5+ letters | +31 / 0 / 0 | +0 | +0 | 0 | 6.02% | |
| Distrust every reading when a candidate is 8× more frequent* | +17 / 3 / 0 | +37 / +1 wrong | +2 | 0 | 7.39% | |
| Distrust every reading, 4×* | +21 / 3 / 1 | +44 / +1 wrong | +2 | 1 | 8.61% | |
| Distrust readings through the imperfect-prefix swap, 8×* | +1 / 1 / 0 | +4 | +0 | 0 | 6.31% | |
| Distrust two-letter-stem readings, 8×, any candidate up to cost 2* | +7 / 0 / 0 | +10 | +0 | 0 | 6.05% | |
| **2. Distrust only two-letter-stem readings, 8×, dot candidates** | +7 / 0 / 0 | +10 | +0 | 0 | 6.08% | +1 |
| Rarer words, the only candidate, up to rank 35,000, any cost up to 2* | +10 / 2 / 1 | +25 | +3 | 1 | 6.31% | |
| Rarer words, whole, dots, up to 55,000, 5+ letters* | +14 / 2 / 1 | +22 | +1 | 0 | 6.10% | |
| **3. Rarer words, whole, dots, up to 55,000, 6+ letters** | +10 / 0 / 0 | +20 | +1 | 0 | 5.99% | +0 |
| **1 + 2 + 3** | **+56 / 0 / 0** | **+30** | **+1** | **0** | **6.29%** | **+1** (`غرتها → غربها`) |
| 1 + 2 + 3, and two dot mistakes also when every one-letter candidate is too rare | +81 / 3 / 0 | +30 / +1 wrong | +1 | 0 | 6.64% | +3 |

The distrust options that also trust hamza or alef-maqsura candidates flag
correct words such as `أدت → أدى` and `قضت → قضى`. The rare options that allow
any letter class flag spelling variants such as `أكتوبر → اكتوبر`. Limiting both
to dot mistakes, which is what the owner's misses are, keeps nearly all of the
gain and drops those flags.

## Decision

Options 1, 2 and 3 together, in `packages/checker-ar/src/spell.ts`:

1. **Two dot mistakes** (`twoDotCandidates`). These are tried only when:
   - the word is unknown;
   - no one-letter candidate exists;
   - the word has 4 to 15 letters (`TWO_EDIT_MIN_LENGTH`, `TWO_EDIT_MAX_LENGTH`). The search grows with the square of the length: unbounded, a pasted 300-letter run took 1.6 s, and now takes 13 ms.

   Each changed letter becomes another letter of its own shape, and the result must be a whole word in the list. The best one is suggested under the speller's existing rules: within `MAX_RANK`, and at least `MIN_RANK_RATIO` times more frequent than the runner-up. `قكزة → فكرة`, `الفدتمة → القديمة`.
2. **A weak reading gives way.** The known-word test now says how a word is known (`reading`):
   - **Strong:** through a stem of 3+ letters, the imperfect-prefix swap, or the accusative alef. A strong word is left alone as before.
   - **Weak:** only through a two-letter stem. A weak word is corrected only when a whole word one dot away is at least `WEAK_READING_RATIO` (8) times more frequent than that stem. `وهت → وهي`.
3. **A rarer only neighbour** may be suggested up to `MAX_RARE_RANK` (55,000) when:
   - it is the only candidate at all, counted before any filtering by reading;
   - it is a whole word, one dot mistake away;
   - the typed word has 6 letters or more (`RARE_MIN_LENGTH`).

   `يتباذلون → يتبادلون`.

The values 8, 55,000 and 6 were chosen from the measurements above. The 4-letter
minimum and the use of `MIN_RANK_RATIO` for two mistakes were set beforehand.

## Consequences

- `npm run eval`, with the model, compared with `main`:
  - `ar-owner-1000`: 56 of 323 fixed (17.3%), precision 100%, 0 false alarms.
  - `ar-owner-text`: recall 60.2% → 64.6%, precision 97.6% → 97.8%.
  - `ar-errors`: recall 77.3% → 77.7%.
  - Every set stays at 0 false alarms, per sentence and in paragraphs. Outside `ar-owner-1000`, the eval only loses misses: no new wrong fix and no new false alarm.
- On ordinary words the speller costs the same: 0.10 ms per unknown word, measured on the owner text in Node. The worst case is a 15-letter unknown word made only of dotted letters, at about 6 ms.
- About 1 in 400 more hidden vocabulary words is flagged (5.92% → 6.29%). In real correct text the measured cost is 1 more clitic form in 120,792.
- Still missed:
  - misspellings that are real words (101, the model's job);
  - ties between candidates (18);
  - two dot mistakes in a word whose one-letter neighbours are all too rare (`شامن → سامي`). The last row of the table would fix 25 more of the owner's words, but it makes 4 wrong fixes, so it is left to the owner to decide.
