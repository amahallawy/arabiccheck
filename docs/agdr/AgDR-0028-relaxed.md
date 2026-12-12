# AgDR-0028: How Part H tells a relaxed form, drops it, and scores both settings

**Status**: Proposed · **Date**: 2026-12-13 · **Decided by**: Claude, on the relaxed list the owner approved on 2026-12-13 · **Issue**: #57

## Context

Spec Story 6 and FR-011 add a setting: **strict MSA**, the default, which
suggests every correction, and **relaxed**, which leaves alone the forms on
an owner-approved list. The design puts the rules in
`packages/core/src/relaxed.ts`, has the worker drop matching suggestions
before merging, and adds `npm run eval -- --relaxed`. Part G moved the
setting and its control on the options page here (AgDR-0027).

The owner approved four forms on 2026-12-13, all the candidates offered:

1. final `ي` / `ى`, either way (`علي` for `على`, `فى` for `في`);
2. a bare alef for a hamza at the start of a word (`الى` for `إلى`, `انا`
   for `أنا`);
3. another hamza seat inside a word (`مسئول` for `مسؤول`, `شئون` for
   `شؤون`);
4. final `ه` for `ة` (`المدرسه` for `المدرسة`).

On the PR (#66) the same day, the owner added two more, which the first
version left out as the approval named only the start of a word and seats
inside it:

5. a bare alef for a hamza at the start of a stem after a prefix (`والى`
   for `وإلى`, `الاسلام` for `الإسلام`);
6. a final hamza in another form (`شئ` for `شيء`).

The owner's ruling that `أنتي` and `ذهبتي` are correct (#44, #46) holds in
both settings and isn't part of this list.

Part H has to settle how a suggestion is recognised as one of these forms,
where it is dropped, how the setting reaches the worker, and how the
evaluation scores relaxed.

## Options

| Choice | Options | Picked |
|---|---|---|
| Recognising a listed form | The Arabic speller's `detail` label (`alif_maqsura`, `hamza`, `taa_marbuta`): only the speller sets it, not the deep check, and it names one kind per word, so a word with a listed difference and another mistake would look listed; folding both words and comparing (the first version: folding `أ` `إ` `آ` to `ا` also made one hamza form equal to another, so `أذا` for `إذا` looked listed, which code review caught); **comparing the typed word with the replacement letter by letter: every letter that differs must be a listed form at its place in the word, in its direction (typed against suggested)** | Letter by letter, directional |
| Where a letter is | Positions in the whitespace token (punctuation would hide a word's end); **positions in each run of Arabic letters: its first letter is the start of a word, its last the end, the rest inside** | Letter runs |
| Diacritics and tatweel | Part of the comparison; **ignored when comparing** (normalization is for matching only, CLAUDE.md), so a suggestion that only moves a listed letter under the writer's diacritics is still listed | Ignored |
| A bare letter for a hamza inside a word (`مسول` for `مسؤول`) | Listed with the seats; **not listed**: the owner approved other *seats*, and a missing hamza is a different mistake | Not listed |
| A hamza after a prefix (`والى` for `وإلى`, `الاسلام` for `الإسلام`) or at the end of a word (`شئ` for `شيء`) | Not listed (the first version: the approval named the start of a word and seats inside it); **listed, as the owner added on the PR**. A prefix is a conjunction (`و` `ف`), then a preposition (`ب` `ك` `ل`), then the article `ال`, any left out (`ل` with `ال` is `لل`), or `س` after an optional conjunction; a final hamza is any hamza form for another at the end of a word, a seated `ئ` `ؤ` lining up with a final `يء` `وء` | Listed |
| A bare letter for a hamza at the end of a word (`يقرا` for `يقرأ`) | Listed with the final hamza; **not listed**: like a missing hamza inside a word, it is a missing hamza, not another form of one | Not listed |
| Where suggestions are dropped | In the content script after the answer (the merge has already let a listed suggestion knock out an overlapping one); **in the worker's handler before `merge`**, as the design says, for the fast and the deep check alike | Worker |
| How the setting reaches the worker | A message per session; **a field on each `check`, `mode: "relaxed"`, left out for strict**, so a check without it is strict as in M0 | Per check |
| The extension's setting | **`mode` in `storage.local`, `"strict"` by default; a `set-mode` write from the extension's pages only (AgDR-0027's writer); a choice of two on the options page; a change re-checks every field**, as a word leaving the list does | As Part G's settings |
| Scoring relaxed | **Spec Story 6 scenario 3: a token whose typed form folds to its expected form is not a mistake (not counted as missed), any change to it is a false alarm, and a change that folds to the expected form is a fix** | Story 6 |
| Which runs `--relaxed` adds | Relaxed paragraphs too; **one `relaxed` run per set, one case at a time**, next to the strict runs already there | One run per set |

## Decision

1. **The list** is `docs/relaxed-list.md`, with the owner's approval, the
   examples and what isn't on it. `packages/core/src/relaxed.ts` implements
   it: `isRelaxed(typed, replacement)`, with diacritics and tatweel removed,
   is true when the two have the same length and every letter that differs
   is a typed `ا` for a suggested `أ` `إ` `آ` at the start of a word or
   right after a prefix, `ي` and `ى` either way at its end, a typed `ه` for
   a suggested `ة` at its end, or one hamza form for another inside it or
   at its end (a suggestion's final `يء` or `وء` lines up with a typed `ئ`
   or `ؤ`).
2. **The worker** takes `mode` on `check` and, in relaxed, drops every
   suggestion for which `isRelaxed` is true before `merge`, in the fast and
   deep checks.
3. **The extension** stores `mode`, sends it with each check from the field,
   and the options page offers strict MSA (default) and relaxed, saying what
   relaxed leaves alone.
4. **The evaluation**: `npm run eval -- --relaxed` adds a `relaxed` run of
   every set, through the same handler with `mode: "relaxed"`, scored as
   above with the same `isRelaxed` (the typed or output word against the
   expected one). SC-001 and SC-002 apply to it as to strict.
5. **Seat pairs that are different words** (`سأل` / `سئل`, `مؤمن` / `مأمن`)
   are silenced in relaxed with every other seat change: the approved form
   is any other seat inside a word, and the list says so.

## Part H results (2026-12-13)

`npm run eval -- --relaxed` (Windows, the real models):

| Set | Strict precision | Relaxed precision | Strict errors | Relaxed errors | FA/1000 (both) |
|---|---|---|---|---|---|
| ar-errors | 97.7% | 95.4% | 209 | 85 | 0.00 |
| ar-owner-text | 97.7% | 97.5% | 676 | 630 | 0.00 |
| ar-owner-1000 | 99.1% | 99.1% | 325 | 325 | 0.00 |
| en-errors | 99.2% | 99.2% | 151 | 151 | 0.00 |
| Clean sets (ar-clean, ar-confusables, en-clean) | n/a | n/a | 0 | 0 | 0.00 |

SC-001 (at most 1 false alarm per 1,000 words) and SC-002 (precision at
least 90%) hold in both settings. Relaxed made no change to a listed form
(no false alarm), and its three wrong fixes on ar-errors are the same three
keyboard slips strict gets wrong; its precision is lower only because strict
also counts the listed fixes it gets right. English is the same in both, as
the list touches only Arabic letters.

In the browser (e2e): with relaxed chosen on the options page, the test
page's textarea keeps only `الرياظ` marked (`الى` and `المدرسه` are left
alone); back to strict MSA, all three are marked again without an edit.
Firefox 162 (by hand over WebDriver BiDi): the same in the plain region.

## Left for later

- The playground (M0) has no relaxed setting.

## Review fixes

A re-review of the owner's two additions found nothing blocking; fixed: a
suggestion's final `يء` collapsed to `ئ` also let `شء` and `شأ` pass (a
missing letter), so a collapsed letter now lines up only with that letter
typed. Noted rather than changed: a prefix is matched by its letters alone
(`كاس` for `كأس` reads as `ك` and a stem), which the list says; and a
suggestion's final `يء` and `وء` are seated all or none, which can only
leave a multi-word suggestion flagged.

Before the PR, the first review found one blocking issue:
the first version folded `أ` `إ` `آ` to `ا` at the start of a word, which
also made one hamza form equal to another, so relaxed hid real mistakes
such as `أذا` for `إذا` and `إن` for `أن`. The rules now compare letter by
letter, each listed form in its own direction, which also stops `ة` typed
for `ه` from counting as listed. Its note that a seat change can turn one
real word into another (`سأل` / `سئل`) is now said in the list and above.
