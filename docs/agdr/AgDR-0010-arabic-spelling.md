# AgDR-0010: Arabic spelling for words the model doesn't know: the model's own word list, and a small confusion-based speller

**Status**: Proposed · **Date**: 2026-11-30 · **Decided by**: Claude, plan approved by the owner ("go", 2026-11-30) · **Issue**: #18

## Context

tinyfix-ar judges only words in its 100,000-word vocabulary. A misspelling
that isn't a word (`تشفيل`, `شركه`, `الحديقه`) is never looked at. #17's
evaluation counts what that costs:

- in the owner's text, 535 of 676 mistakes are in words the model doesn't know, and none of them are fixed;
- in `ar-errors`, 59 of 211 mistakes are, also none fixed.

The owner moved Arabic spelling into M0 on 2026-11-29, still due on 2026-12-08.

The project's rule is precision over recall. SC-001 allows at most 1 false
alarm per 1,000 correct words, and Arabic makes that hard: a correct word the
model doesn't know is usually a known word with clitics or an inflection
attached (`وبالشركة`, `سهرت`, `ننساه`), and many of those are one dot away from
another word (`سهرت` / `شهرت`).

A probe on 2026-11-30 tried each unknown word against the known words one
confusable letter away, picking the most frequent:

| Set | First guess right | First guess wrong | No guess |
|---|---|---|---|
| ar-errors (161 unknown mistakes) | 126 | 14 | 21 |
| Owner's text (581 unknown mistakes) | 540 | 36 | 5 |

On `ar-clean` the same probe flagged 9 of 1,013 correct words. With prefixes
and suffixes stripped first it still flagged 3, all verb forms (`ننساه`,
`نغسل`, `يحرث`).

Questions:

1. Which word list?
2. Which engine?
3. Where does it run, and how does it fit the suggestion merge?

## Options

**Word list**

| Option | For | Against |
|---|---|---|
| **tinyfix-ar's own `vocab.txt`, minus the entries `valid.u8` marks as known misspellings** | Already downloaded, cached and verified (AgDR-0003); MIT and already in `NOTICE`; the same normalization as the model; line order is roughly frequency, which gives a ranking for free | 100,000 surface forms, not a morphological lexicon: many correct inflected forms are missing |
| Ayaspell (Hunspell) word list | A real Arabic lexicon with affix rules | Copyleft licence (GPL/LGPL/MPL); needs an owner decision; more to download |
| A frequency list built from a corpus | Could be larger | Licence and provenance work; nothing to build it from in M0's time |

**Engine**

| Option | For | Against |
|---|---|---|
| Hunspell compiled to WebAssembly, with Ayaspell | Proven, with affix-aware suggestions | Same licence question; a new dependency; a large WebAssembly file; its suggestions aren't ranked by how Arabic speakers mistype |
| nspell (JavaScript Hunspell) | No WebAssembly | Can't load Ayaspell's affix file |
| Harper | Fast, local | No Arabic |
| Plain edit distance (SymSpell-style) | Simple, fast | Treats every letter swap alike, so suggestions are worse and false alarms more frequent; the probe's 9 flags came from a much narrower search |
| **Our own small speller: clitic and inflection analysis, then one-letter edits within the confusion classes, ranked by cost and then frequency, suggested only when one candidate clearly wins** | No dependency and no download; uses the same confusion classes as the evaluation (AgDR-0009); every rule can be read and tested | Our code to own; its analysis is approximate, not a full morphological analyser |

## Decision

**Word list.** Read `vocab.txt` and `valid.u8` from the Arabic model's own folder.
- A word is in the list when it is on a line after the special tokens and its `valid` byte is 1.
- Its line number is its rank, and a lower rank means a more frequent word.
- Nothing new is downloaded, and nothing new goes in `NOTICE`.

**Engine** (`packages/checker-ar/src/spell.ts`, pure TypeScript with no dependency):

1. The checker reads only Arabic word tokens, as tinyfix-ar's `tokenize` gives them in normalized form. It skips:
   - tokens in the vocabulary, whether valid or a known misspelling, because those are the model's;
   - tokens the model has already changed.
2. **Known by analysis: leave it alone.** A word is known when it is in the list, or when removing:
   - a proclitic sequence (و ف, then ب ل ك س, then ال, with ل + ال written لل; the future س only before an imperfect verb, so never before ال), and/or
   - a suffix: an inflection (ت تم تن تما نا وا ون ين ان ات) followed by a pronoun (ه ها هم هما هن ك كم كن كما ي ني نا), where وا drops its alef before a pronoun (كتبوه),

   leaves a stem of at least two letters that is in the list, or that is in the list with its imperfect prefix (أ ن ي ت) swapped for another (ننسى is known if ينسى is). This test is generous on purpose: a word it accepts is never flagged.

   One exception keeps taa-marbuta mistakes visible. A known word ending in ه may still get a suggestion, but only a taa-marbuta one ending in ة: شركه reads as شرك + ه, but شركة is the word far more often meant.
3. **Candidates.** Change one letter of the word within the confusion classes. Each class has a cost:

   | Edit | Cost |
   |---|---|
   | Taa marbuta: ه typed for ة at the end of a word; or a ة inside a word, for ه or ت. Never ة → ه at the end: people write ه for ة, not the reverse | 1 |
   | Alef maqsura: final ي / ى | 1 |
   | Hamza: a hamza form for its own seat only (أ إ آ ↔ ا, ؤ ↔ و, ئ ↔ ي ى, ء ↔ ا و ي ى), or one hamza form for another (مسئول for مسؤول) | 1 |
   | Dots: another letter of the same shape | 2 |
   | Sound-alike | 2 |
   | Neighbouring keys on the standard Arabic layout | 3 |

   Keyboard slips cost more than dot mistakes: when both explain a typo, a letter of the right shape with the wrong dots is the likelier slip.

   A candidate must be a whole word in the list, or proclitics + a stem of three letters or more that is in the list + a pronoun. This is stricter than item 2: inflections and the imperfect swap only protect words, they never build a suggestion. A candidate's rank is the better of its own and its stem's, because clitics spread a word over many forms (والحديقة is line 57,149, حديقة line 2,922).
4. **Ranking.** Candidates are ordered by tier, then by rank. The tier is the cost, then a whole word before one built from a stem.
5. **Only a clear winner.** The best candidate is suggested only when its rank is within `MAX_RANK` (20,000, a fifth of the vocabulary), and:
   - it is the only candidate in its tier, or
   - it is at least `MIN_RANK_RATIO` (4) times more frequent than the runner-up in its tier (by rank, which follows Zipf's law).

   If not, nothing is shown: an unknown word is never flagged just because it is unknown.

   **Tuned values.** Two values were tuned on the evaluation sets: the keyboard cost (3, up from 2) and `MAX_RANK`. A probe found 402 of the 452 right fixes, and neither of the last two false alarms on `ar-clean`, within rank 20,000; an unknown word near only a rare word is likelier the user's own rare word (يحرث, بمحراثه) than a typo. `MIN_RANK_RATIO` was set beforehand and never tuned.

**Suggestions.** The suggestion carries:
- `kind: "spelling"`;
- as `detail`, the class of the edit: tinyfix-ar's own names where it has one (`taa_marbuta`, `alif_maqsura`, `hamza`, `sound_alike`), plus `dots` and `keyboard`, which the page shows as "dot mistake" and "neighbouring key";
- when the typed word carries diacritics or tatweel, no suggestion at all, since the replacement would drop the user's own marks (CLAUDE.md, text handling);
- as `score`, log2 of the rank ratio over the runner-up in its tier, capped at `MAX_SCORE` (16), which is also the score when there is no runner-up.

They are never applied by themselves; the page shows them for the user to accept.

**Where it runs.** Inside `checker-ar`, after `fix()`: the Arabic checker returns the model's suggestions plus the speller's suggestions on words the model left alone. The speller loads with the checker from the same `baseUrl`. The worker protocol is unchanged.

**Merge.** The speller's suggestions get a new score kind, `"rank"`. Their scores can't be compared with the model's margin. They never share a span with the model's suggestions anyway: the model only changes words in its vocabulary, and the speller only looks at words outside it.

## Consequences

- Recall on unknown words should rise substantially. The probe suggests most of the owner's text becomes fixable. The PR records the real numbers per kind against #17's baseline.
- The danger is false alarms on correct words the model doesn't know. Rule 2 and the clear-winner gate exist for them. SC-001 on `ar-clean` (at most 1 per 1,000) is the gate; if it fails, the speller suggests less, never more.
- The rules come from Arabic morphology and the confusion classes, not from the test sets. Two values, the keyboard cost and `MAX_RANK`, were tuned on sets that are small, partly unreviewed (seed-v2) and also used to score. `MAX_RANK` costs about a tenth of the right fixes to keep SC-001. The PR says so, and the owner's review of seed-v2 matters more because of it.
- The analysis is approximate. It doesn't know broken plurals, weak-root verbs or the dual, so some correct words will still look unknown. A real lexicon (Ayaspell or a morphological analyser) is the post-M0 path, and it needs the owner's licence decision.
- No new dependency or download. `checker-ar` reads two more files it already has, and `core` gains one score kind.
- Speed: a few hundred set lookups per unknown word. In Node the speller adds about 10 ms to a 100-word paragraph, and a test keeps that under 50 ms. The model's own time is measured in the browser, where SC-003 (one paragraph under 100 ms) applies; in Node the model alone takes about 2 s per 100 words, as it did before #18.
