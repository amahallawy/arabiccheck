# AgDR-0037: Read a corrected word again when it may still have `ه` for `ة`

**Status**: Proposed · **Date**: 2026-12-31 · **Decided by**: Claude; the owner asked for work on the open points of #89 on 2026-12-31 · **Issue**: #91 · **Extends**: AgDR-0033, AgDR-0036

## Context

A word with a letter swapped by ear and a missing hamza or `ة` was often only
half fixed: `المزكوره` became `المذكوره`, not `المذكورة`. In 380 held-out
Wikipedia sentences with such a word, the checker got the whole word right in
248 (65%) and suggested a word that was still wrong in 104 (AgDR-0036).

Nothing looked at the word after its letter was fixed. The fast check is good at
`ه`/`ة`, but it had read the word with the wrong letter in it.

## Decision

### Let the fast check read the corrected sentence

| Option | For | Against |
|---|---|---|
| Train the model on more such words | One pass | Hours of training, a new model to publish, and it can cost other kinds |
| Always write `ة` when both forms are words | Simple | Wrong for `كتابه` (his book): it needs the sentence |
| **Run the fast check again on the corrected sentence** | No training, no download; it already decides this in context | A second reading of some sentences |

It is part of the deep check, after the model has added and dropped changes.

### Only `ه` to `ة`, and only in a word already changed

A first trial took any change the fast check made to a corrected word. Of the 87
right ones on the made sentences and marked sets, all but a few were a last `ه`
that became `ة`; none was a hamza. So the rule is narrow:

- A sentence is read again only if a word suggested in it ends in `ه`, is in the
  dictionary with `ة`, and wasn't typed that way.
- The only thing taken from that reading is `ة` for that `ه`.

So it **can't flag a word that had no suggestion**, and it can't choose another
word. Taking every change would have fixed 3 more of the 380.

The result is remembered with the sentence, so an underline's suggestion doesn't
change back while the user types elsewhere (AgDR-0032). A newer check stops it
between groups of 8 sentences.

## Results

| Set | Before | Now |
|---|---|---|
| 380 words with both mistakes: whole word right | 248 (65%) | **331 (87%)** |
| — suggested another word that is still wrong | 104 | 21 |
| — left alone | 28 | 28 |
| 1,170 sentences with one letter swapped by ear | 1,046 | 1,046 |
| `ar-owner-1000`, `ar-owner-text`, `ar-errors` | 254, 612, 173 | 254, 612, 173 |
| The used-up final test text | 331 of 389 | 333 |
| False alarms on the marked sets | 1, 0, 0 | the same |

**News and UN text**, 271,400 used-up words: 2 suggestions changed, both for the
better (`الاصليه` to `الأصلية`, not `الأصليه`), and none came or went. No fresh
text was drawn, because the rule can't add a false alarm.

The 380 sentences are the ones that showed the problem. The rule wasn't tuned on
single words of them, but a new text is still needed for a fair figure.

**Time**, medians of two runs side by side, in Node:

| Deep check, 100 words | Before | Now |
|---|---|---|
| News text | 162–180 ms | 157–184 ms |
| The owner's text, many mistakes | 154–170 ms | 154–162 ms |
| Worst case: a word with both mistakes in every sentence | 156–171 ms | 184–206 ms |

The limit is 206 ms. The computer was about half as fast as when AgDR-0036
measured 83–88 ms, so these columns compare only with each other.

No new model or file, so the download is the same and memory was not measured
again.

## Consequences

- The suggestion's `checker` stays the one that found the word.
- Of the 49 still not right, 28 get no suggestion. Many of them are words with a
  hamza in the middle, such as `الماخز` for `المآخذ`.
