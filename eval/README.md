# Evaluation

How often ArabicCheck's checkers are right, measured on real text with the real
models. The method is in [AgDR-0004](../docs/agdr/AgDR-0004-evaluation.md).

```sh
npm run fetch-models                              # once: the models the runner loads
npm run eval                                      # score the seed sets below
npm run eval -- --set eval/local/qalb-dev.jsonl   # also score a local set (never committed)
npm run eval -- --json other-report.json          # write the report somewhere else
npm run eval -- --relaxed                         # also score every set in the relaxed setting
```

`npm run eval` builds the packages, then runs every case through the same worker
handler the playground uses (each checker sees only its own language, then the
results are merged). English sets run twice: `careful`, which ships, and
`balanced`, for comparison. Arabic sets run twice too:
- one case at a time;
- as `paragraphs`: consecutive cases joined by a space into paragraphs of about 100 words, each checked whole and then scored per case.

With `--relaxed`, every set also runs once in the relaxed setting (spec Story 6, [AgDR-0028](../docs/agdr/AgDR-0028-relaxed.md)), one case at a time, as config `relaxed`. A mistake whose fix changes only forms on the relaxed list ([`docs/relaxed-list.md`](../docs/relaxed-list.md)) isn't counted as a mistake there, any change to such a word counts as a false alarm, and a change that differs from the expected word only by listed forms counts as a fix.

The page checks a whole paragraph at once, and the Arabic model reads each sentence of it in a shared batch, so the paragraph run measures what the writer gets ([AgDR-0011](../docs/agdr/AgDR-0011-check-speed.md)). The runner prints a table and writes `eval/report.json`
(gitignored); record the table in the PR that changes a checker.

## What the numbers mean

Scoring is per whitespace-separated token. A token is an **error** if its typed
form differs from the expected one, and **changed** if the checker's output
differs from what was typed.

| Metric | Is | Target |
|---|---|---|
| Precision | correct fixes / changes | at least 90% on error sets (spec SC-002) |
| Recall | correct fixes / errors | reported, no target in M0 |
| False alarms per 1,000 | changes to correct tokens / correct tokens × 1,000 | at most 1 on clean sets (SC-001) |

Below the table the runner lists every false alarm, wrong fix and miss with its
case id; `report.json` also has the correct fixes.

### Per kind of mistake

Each error set also gets a table by kind of mistake ([AgDR-0009](../docs/agdr/AgDR-0009-error-kinds.md)).
The kind comes from the typed and expected letters: `hamza`, `taa-marbuta`,
`alef-maqsura`, `sound-alike` (س / ص, ت / ط, …), `dots` (letters of one shape
that differ only in dots: ب ت ث ن ي, ج ح خ, ف ق, …), `keyboard` (neighbouring
keys, such as ف / غ), `letter`, `swap`, `extra-letter`, `missing-letter`,
`mixed` (letters of different kinds in one word) and `other`. Dots are checked
before keyboard, so neighbouring keys of one shape (ع / غ, ف / ق) count as
`dots`. A case may declare its `"kind"`; the loader rejects it if a word in it
is of another kind. `written-form` (`لاكن` for `لكن`) can't be seen in the
letters, so it is only ever declared, on a case with exactly one mistake.

Precision per kind is fixed / (fixed + wrong fixes). A change to a correct word
has no kind, so false alarms are counted per set only, on the clean sets.

For Arabic sets the runner also looks each typed mistake up in the Arabic
model's `vocab.txt`: the model only judges words it knows, so the line
"Words the Arabic model doesn't know" shows how many mistakes are outside its
vocabulary, and how many of those were fixed. Those fixes come from the Arabic
checker's speller (AgDR-0010, #18), which suggests a correction for an unknown
word only when one candidate clearly wins; before #18 the count was always 0.

## Sets

Each line of a `.jsonl` set is one case:

```json
{"id": "en-errors-001", "lang": "en", "text": "a letter form the bank", "expected": "a letter from the bank", "source": "seed-v1"}
```

M0's checkers only substitute words, so `text` and `expected` must have the same
number of tokens; the loader rejects any case that doesn't, and any case in a
clean set whose `expected` differs from its `text`.

| Set | What | Size |
|---|---|---|
| `en-errors` | misspellings and real-word errors, one or two per sentence | 151 sentences, 1,224 words |
| `en-clean` | correct English, many sentences using commonly confused words correctly | 150 sentences, 1,216 words |
| `ar-errors` | hamza, taa marbuta, alef maqsura, sound-alike letters, letter swaps; some with English words inside (seed-v1). Dot mistakes, keyboard slips and common written forms such as `لاكن`, most in words the model doesn't know (seed-v2) | 208 sentences, 1,176 words |
| `ar-clean` | correct MSA: names such as علي, words like ظل / ضل and سورة / صورة, diacritics, tatweel, Arabic-Indic digits, English words inside (seed-v1). Correct words one dot or key away from another word, and rare forms the model doesn't know, such as `وبالشركة` (seed-v2) | 180 sentences, 1,013 words |
| `ar-owner-text` | the owner's text: 18 sentences, each typed about four times with heavy typos (nearly all dots) | 72 sentences, 984 words |
| `ar-owner-1000` | the owner's 1,000-word story after one round of the checker's fixes: the 325 words still wrong, marked by the owner (nearly all dots), among 679 correct ones. Before #37 two references read `أي` where `أن` is meant, so earlier results count 323 | 62 sentences, 1,004 words |
| `ar-confusables` | correct sentences that use the rarer word of a pair one dot or letter apart, such as `غلى الماء`, `وقفت بومة كبيرة` and `الحديد` as iron: any change is a false alarm (#33) | 35 sentences, 237 words |

The first four, and `ar-confusables`, were written for ArabicCheck (MIT); nothing is copied from another
corpus. `ar-owner-text` and `ar-owner-1000` were provided by the owner for ArabicCheck. `sets.json`
lists them with their source and licence. `إنشاء الله` for `إن شاء الله` can't be
a case yet: it changes the number of words, which the M0 scorer doesn't handle.

### Review of the Arabic sets

The Arabic sets were drafted by Claude, so **their numbers don't count until the
owner, a native speaker, has reviewed them** (spec, Assumptions). Until then the
table marks them "not counted". After review, the set's entry in `sets.json`
gets `"reviewed": { "by": "<name>", "on": "YYYY-MM-DD" }`.

Every Arabic set is now reviewed. The owner read every sentence of
`ar-errors`, `ar-clean` and `ar-confusables` on 2026-12-07 and found every
correction and every correct sentence right (#10). A second read the same
day changed two sentences (#44): `ar-clean-172` now says `أنتي`, which the
owner counts as correct, so `ar-errors-209`, which corrected `أنتي` to `أنت`,
was removed; and `ar-confusables-017` now reads `وقفت بومة كبيرة`. Like `ar-errors-209`,
`ar-errors-210` (`ذهبتي` corrected to `ذهبت`) was a correct sentence and was
removed: `ذهبتي` is right when asking a woman, and the sentence doesn't say who
is asked (#46). The three sets now hold
423 sentences. The owner's own texts,
`ar-owner-text` and `ar-owner-1000`, were marked by the owner from the start.

## External sets

Research-licensed sets such as QALB or ZAEBUC are scored from a local path in
the same JSONL format and are **never committed or used for training**
(CLAUDE.md, Licence hygiene). Keep them in `eval/local/`, which git ignores, or
anywhere outside the repository. The report quotes their tokens, so keep a report
written with `--json` out of the repository too; the default `eval/report.json`
is ignored. A set whose cases all expect no change is scored as a clean set; any
other as an error set. English in a set gets both runs, `careful` and `balanced`.
