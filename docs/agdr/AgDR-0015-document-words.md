# AgDR-0015: A word written elsewhere in the text is preferred for its typos, when the sentence agrees

**Status**: Proposed · **Date**: 2026-12-02 · **Decided by**: Claude, issue scope approved by the owner (#28, "Yes, start #28", 2026-12-02) · **Issue**: #28

## Context

After #27 the model chooses among the speller's candidates in their sentence
(AgDR-0014). It can't rescue a name. In `ar-owner-1000`, `سامي` is written
correctly in many sentences, but its typos `شامن` and `شامث` stay unfixed:
- The speller offers `شامي` (rank 52,335) and `سامي` (rank 6,601).
- The model scores `سامي` 2 to 5 points *below* the typed word's unknown
  class, so AgDR-0014's typed margin never lets it through.

Nothing tells the checker that `سامي` is a word of this text.

### How it was measured

Diagnostic scripts in `eval/local` (not committed) ran #27's rule plus each
variant, both per sentence and on ~100-word paragraphs, the way `npm run eval`
checks them. The document is the text given to one check. Two precision
proxies were run in the sets' correct paragraphs:
- **Hidden words** (3,592): each listed word of 3+ letters is hidden from the
  list. A suggestion counts as a false alarm, and a word of the same
  paragraph may be the suggestion.
- **Clitic forms** (3,024): AgDR-0014's proxy, with the paragraph as the
  document.

Of the 243 words of `ar-owner-1000` that #27 still misses in paragraphs, 32
have their right word elsewhere in the same paragraph:
- Most are very common words (`في`, `من`, `على`), which appear in every text
  and so say nothing.
- The typos of the name are the real signal: `شامن` and `شامث` → `سامي`.
- `شامي` → `سامي` is in the model's vocabulary, which leaves it to the model.

## Options

Fixed / wrong / false alarms on the words the speller sees, in paragraphs.
Per sentence, no option changed anything: a single sentence rarely repeats a
word.

| Option | `ar-errors` | `ar-owner-text` | `ar-owner-1000` | `ar-clean` | Hidden words | Clitic forms |
|---|---|---|---|---|---|---|
| #27 | 41 / 3 / 0 | 403 / 9 / 0 | 79 / 0 / 0 | 0 | 5 | 0 |
| Bonus of 2–6 bits for a document word in #27's choice | 41 / 3 / 0 | 404–406 / 9–10 / 0 | 79 / 0 / 0 | 0 | 5–6 | 0 |
| Same, without the typed margin for document words, bonus 6 | 41 / 3 / 0 | 420 / 14 / 0 | 83 / 1 / 0 | 0 | | |
| The document word written most often (ties: 4× more frequent), whatever the model says | 41 / 3 / 0 | 421 / 15 / 0 | 83 / 2 / 0 | 0 | 9 | 0 |
| Same, written at least twice | 41 / 3 / 0 | 407 / 11 / 0 | 79 / 0 / 0 | 0 | 5 | 0 |
| **Same, but the model must also rank it first among the candidates (score minus log₂ rank)** | **41 / 3 / 0** | **417 / 9 / 0** | **83 / 0 / 0** | **0** | **7** | **0** |
| Same, the model may rank it up to 1 lower | 41 / 3 / 0 | 415 / 9 / 0 | 82 / 0 / 0 | 0 | 7 | 0 |
| Same as the bold row, also counting words outside the list written twice or more | 41 / 3 / 0 | 414 / 14 / 0 | 83 / 0 / 0 | 0 | 7 | 0 |
| Same, words outside the list only when no listed word fits | 41 / 3 / 0 | 415 / 12 / 0 | 83 / 0 / 0 | 0 | 7 | 0 |

The wrong changes without the model's agreement are related forms that are
also in the text: `ثحمل → يحمل` where `تحمل` was meant, and `والحبز → والخبر`
where `والخبز` was meant. Being in the text shows the word exists, not that it
fits here.

Words outside the list don't count, even when repeated: the owner text types
each sentence four times, so its typos repeat too. #28 suggested "known, or
repeated"; only "known" holds up.

## Decision

In `packages/checker-ar`:

1. **The document's words** (`index.ts`):
   - the listed words of the text given to one check, counted;
   - a word the checker changes in the same check doesn't count. `شامي` typed
     for `سامي` is a valid word, but if the model corrects it, it isn't
     evidence.

   They are kept only for that check: nothing is stored, and nothing leaves
   the device.
2. **Candidates** (`contextCandidates`, `spell.ts`):
   - the whole-word candidates of AgDR-0014;
   - plus any rarer whole-word candidate that is a document word, since a name
     or a writer's own term may be rare in general.

   Each candidate carries how often the text uses it (`seen`).
3. **The choice** (`chooseInContext`, `context.ts`), when any candidate is a
   document word:
   - the one written most often is preferred;
   - a tie is decided by frequency, at least `MIN_RANK_RATIO` (4)× more
     frequent, as the speller decides;
   - the model must agree: by score minus log₂ rank, no other candidate may
     beat it.

   The document word then needs neither AgDR-0014's margin over the runner-up
   nor its margin over the typed word. When the document gives no clear
   word, or the model disagrees, AgDR-0014's rule decides as before.

   Two guards, added after review:
   - **The typed word still counts.** The document word's own score may be at
     most `TEXT_TYPED_TOLERANCE` (6) under the typed word's.
     - Without it, a lone document word was never weighed at all. A correct
       name the list lacks, one dot from a word the text uses, could then be
       changed without the model being consulted.
     - The right picks measured sit up to 5.5 under, because the model can't
       know a name. A tolerance of 3 kept 81 of `ar-owner-1000`'s 83 and 410 of
       `ar-owner-text`'s 417, and 4 kept 82 and 415. 6 keeps every one, and
       refuses only a word the model clearly rejects.
     - It doesn't separate the two hidden-word flags below, at 3.5 and 5.5
       under.
   - **No sure score for a lone word.** A document word with no other
     candidate has margin 0, because it leads nothing.

   A NaN score refuses rather than passes, in this rule and in AgDR-0014's.

## Consequences

- Speller results in paragraphs, measured in `eval/local` before the change:
  - `ar-owner-1000`: 79 → 83, all four `شامن`/`شامث` → `سامي`;
  - `ar-owner-text`: 403 → 417, no new wrong fix;
  - `ar-errors`: unchanged.

  The per-sentence eval is unchanged. The PR gives `npm run eval`'s numbers.
- In use, the page checks the whole text, so a name used throughout a text
  helps more than in the eval's 100-word paragraphs.
- Hidden words: +2 of 3,592 (`سورة → صورة`, `انتهى → انتهت`, each with the
  suggested word in the same paragraph). Clitic forms: still 0.
- No new model call: document words only add rows to #27's call.
- Still missed:
  - a typo that is itself a listed word (`شامي` for `سامي`), which is the model's to judge;
  - very common words, which the document can't single out.
