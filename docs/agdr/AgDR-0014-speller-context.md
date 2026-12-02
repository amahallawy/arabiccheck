# AgDR-0014: The Arabic model chooses among the speller's candidates in their sentence

**Status**: Proposed · **Date**: 2026-12-02 · **Decided by**: Claude, issue scope approved by the owner (#27, "Yes, start #27", 2026-12-02) · **Issue**: #27

## Context

The speller (AgDR-0010, AgDR-0013) reads one word at a time. It ranks its
candidates by edit cost, then by how common they are, and it suggests one only
when it clearly wins. It stays silent in two cases:
- **Ties:** two candidates are equally good, such as `قنل` (`قبل` or `قتل`).
- **No common candidate:** every one-letter neighbour is rarer than `MAX_RANK`.
  The right word is often two dots away, such as `الخاقلة` (`الحافلة`). Trying
  two dot mistakes anyway made 4 wrong changes in AgDR-0013.

tinyfix-ar's model is already loaded. It scores any candidate words it is given
against the 16 words before a word and up to 4 after it. Every whole word the
speller proposes is in its 100,000-word vocabulary. A word outside the
vocabulary is read as a class that keeps its clitics and ending, such as
`<unk:ال-ة>`. Using the model costs no new download.

### How it was measured

Diagnostic scripts in `eval/local` (not committed):
- They scored the speller's candidates in their sentences on every Arabic set.
- They used the model's own inputs: the start token, 16 words before, 4 after.
- Each variant was checked against two precision proxies, both in the sets'
  correct sentences:
  - **Hidden words** (4,053): each listed word of a correct sentence is hidden
    from the list and read as its unknown class, in its real sentence. Any
    suggestion counts as a false alarm. This is pessimistic: in use, those words
    are in the vocabulary and the model judges them.
  - **Clitic forms** (3,024): `و`, `ب` or `ف` before a listed word, where the form
    falls outside the vocabulary, placed in its real sentence. This is AgDR-0013's
    clitic proxy, put in context.

The model's score alone is a weak judge:
- In ties it picked the right word 19 times in 33.
- It often preferred a rare word to a common one. For `وبذأ` it picked `وبذا`
  (rank 49,967) over `وبدأ` (rank 629).

Weighing each candidate's frequency and keeping a margin fixed both.

## Options

The table gives fixed / wrong / false alarms on the words the speller sees,
then the two proxies. "Margin" is the winner's lead over the runner-up, and
"typed" is its lead over the typed word's unknown class.

| Option | `ar-errors` | `ar-owner-text` | `ar-owner-1000` | `ar-clean` | Hidden words flagged | Clitic forms flagged |
|---|---|---|---|---|---|---|
| Speller alone (`main`) | 36 / 3 / 0 | 391 / 9 / 0 | 56 / 0 / 0 | 0 | 738 | 26 |
| Model score, every silent word, also words known with clitics; margin 2, typed 2 for known ones | 43 / 4 / 0 | 426 / 13 / 0 | 88 / 2 / 0 | 0 | +33 | **+111** |
| Same, typed 4 for known ones | 41 / 4 / 0 | 410 / 12 / 0 | 84 / 2 / 0 | 0 | +24 | +36 |
| Unknown words only, margin 2 | 41 / 4 / 0 | 405 / 12 / 0 | 80 / 2 / 0 | 0 | +19 | +0 |
| Unknown words of 3+ letters, margin 2, typed 1 | 40 / 3 / 0 | 402 / 11 / 0 | 78 / 0 / 0 | 0 | +6 | +0 |
| Same, typed 1.5 | 39 / 3 / 0 | 397 / 9 / 0 | 70 / 0 / 0 | 0 | +6 | +0 |
| Same, typed 2 | 37 / 3 / 0 | 396 / 9 / 0 | 67 / 0 / 0 | 0 | +2 | +0 |
| **Unknown words of 3+ letters, score minus log₂ rank, margin 2, typed 1** | **41 / 3 / 0** | **403 / 9 / 0** | **79 / 0 / 0** | **0** | **+5** | **+0** |
| Same, margin 1.5 | 41 / 3 / 0 | 404 / 11 / 0 | 79 / 0 / 0 | 0 | +6 | +0 |
| Same, typed 0.75 | 41 / 3 / 0 | 403 / 10 / 0 | 80 / 0 / 0 | 0 | +5 | +0 |
| Same, rank up to 80,000 | 41 / 3 / 0 | 405 / 9 / 0 | 78 / 1 / 0 | 0 | +6 | +0 |
| Same, only 2 words after the word | 41 / 3 / 0 | 402 / 10 / 0 | 76 / 0 / 0 | 0 | +5 | +0 |
| Same, run again after each pass, so every word reads the words fixed before it | the same | the same | the same | the same | the same | the same |

The other variants measured, with no gain:
- a frequency weight of 0.5, 1.5 or 2;
- an extra penalty for two dot mistakes;
- 4+ letters.

Known words were left out because the clitic proxy rose by 36 or more at every
setting. A correct form such as `وبالمدرسة` reads the same way as a typo with a
prefix, and the model can't tell the two apart.

The words that were wrong before stay wrong: the rule touches only words the
speller left alone. With a correct sentence around them, the model judges known
words better. In a diagnostic run that gave the model the corrected sentence, it
fixed 42 known-reading words instead of 16, with 1 wrong fix and 1 false alarm.
A word in a real text reads the typos around it, though. Running the rule again
after each pass changed nothing, because few of the words the speller leaves are
next to words it fixes.

## Decision

In `packages/checker-ar`:

1. **Who is asked.** A word of 3+ letters that the speller leaves alone is
   handed to the model (`contextCandidates`, `spell.ts`) when all of these hold:
   - it doesn't read as a known word (`reading` is "unknown");
   - it has whole-word candidates of rank `MAX_RARE_RANK` (55,000) or better;
   - those candidates are one letter of any class away, or two dot mistakes away
     (4–15 letters).
2. **How it is scored** (`context.ts`).
   - Each candidate is scored in the sentence, laid out as tinyfix-ar lays
     out its own rows: the start token, then 16 words before, and the model's
     full right window of 4 words after. tinyfix-ar's own `fix()` reads only 2
     words after, because its thresholds are calibrated for typing. Here the
     text is complete, and reading 4 words measured better (79 against 76 on
     `ar-owner-1000`).
   - Neighbouring words are read with every fix the checker has already made,
     from the model and from the speller.
   - All such words of a check go to the model in one call, after the
     sentences' own checks. That call runs alone in its batch, so tinyfix-ar's
     own results don't change.
3. **How it is decided.**
   - Each candidate's score is lowered by log₂ of its rank, so a common word is
     preferred when the model hesitates.
   - The best candidate is suggested only when it leads the runner-up by at
     least `CONTEXT_MARGIN` (2).
   - Its own score must also beat the typed word's unknown class by
     `CONTEXT_TYPED_MARGIN` (1).
   - The suggestion's `score` is that lead, as a `margin`.

`SPELLER_ID` becomes `arabiccheck-spell@2`, since the speller's results change.

The margins 2 and 1 were chosen from the measurements above. So was the
frequency weight of 1. The 3-letter minimum was set after two-letter words gave
two wrong fixes: `قت → قط` and `قن → قو`, where `في` was meant.

## Consequences

- Speller results on the sets (measured in `eval/local` before the change):
  - `ar-owner-1000`: 56 → 79 fixed, no wrong fix;
  - `ar-owner-text`: 391 → 403 fixed, the same 9 wrong;
  - `ar-errors`: 36 → 41 fixed, the same 3 wrong;
  - no false alarm on any set.

  The PR gives `npm run eval`'s numbers, with the model.
- About 1 in 800 more hidden words is flagged (+5 of 4,053). Clitic forms stay at
  26 of 3,024.
- One more model call per check, only when some word needs it: about 5 ms in
  Node for a sentence's few words.
- The model's batch quantization moves a score by up to 0.5 when the other rows
  differ. A paragraph scores all its words in one call, so a borderline word can
  differ from the per-sentence eval. The eval's paragraph run measures this.
- Still missed:
  - most ties, where the model can't separate common words (`أكير`: `أكثر` 3.5,
    `أكبر` 2.8);
  - typos that read as known words with clitics;
  - two-letter words.

  #29 evaluates a stronger model for these.
