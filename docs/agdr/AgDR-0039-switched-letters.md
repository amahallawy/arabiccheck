# AgDR-0039: Read the sentence again with switched letters put right

**Status**: Proposed · **Date**: 2026-12-31 · **Decided by**: Claude; the owner asked for work on switched letters and `م`/`ن` on 2026-12-31 · **Issue**: #95 · **Extends**: AgDR-0032, AgDR-0036

## Context

Two ordinary typing slips were mostly missed. With two neighbouring letters
switched (`المدسرة` for `المدرسة`), 4% of 600 held-out words were fixed, and 19%
got another, wrong word. With `م` typed for `ن` or the other way round, 48% of
300 were fixed.

The typing-slips model was never trained on either. Asked letter by letter, it
strongly prefers the switched letters as typed: `العلم` never looks like `العمل`.

## Decision

### Ask the model about the whole word, in its sentence

| Option | For | Against |
|---|---|---|
| Train the model on these slips | One reading | About six hours, a new model to publish, and it can cost other kinds |
| Offer the only dictionary word one switch away | No model | In news text it changes names and rare words, and it can't use the sentence |
| **Put the letters back, read the words around again, and compare** | No training, no download; the model judges a word it knows how to read | A second, short reading |

The model says how likely a word's own letters are. A word that belongs in its
sentence scores close to 0. So the typed word's score is compared with the score
of the other word read in the same place. The difference is the lead.

### Which words are asked about

`switched.ts` puts back each pair of neighbours (4 letters or more) and each
`م`/`ن` (3 or more), also with a missing `ة` or
one hamza missing from an alef. It takes the
dictionary word that needs the fewest changes, then the most common. It asks
nothing about:

- a word of the vocabulary. So `مدنية` for `مدينة` is still missed: of 812 such
  words in news text, the model was wrong too often;
- a word that only lacks a hamza, `ة` or `ى` (`الكبري` is `الكبرى`);
- a feminine form of a known verb or noun, for one woman (`تقرري`, `اصنعي`,
  `تعمليه`, `كتابكي`) or several (`معكن`, `بيوتهن`, `اجلبن`), also after the `أ` of
  a question, and a command to two people without a pronoun (`احملا`, but not
  `احملاه`). These are correct, but few
  are in the word list, and many are one slip away from a common word (`تقرير`,
  `معكم`, `الجبن`). Earlier versions flagged such words; review found them. Of 27,827 forms made from the
  vocabulary's own words, none is asked about now;
- the `ن` that starts a known verb (`نعامل` is not `معامل`);
- a short word, when the other word is rare: 10 right against 7 wrong.

### The leads

| The typed word | Lead needed |
|---|---|
| Short, and the other word is common (first 20,000) | 0.1 |
| Six letters or more, and the other word is common | 0.05 |
| Six letters or more, and the other word is rare | 0.25 |
| Known with a clitic, or missing from the vocabulary (AgDR-0034) | 0.5 |

### When there already is another suggestion

`الدخمة` can be `الخدمة` or `الضخمة`, and the model finds both equally likely. The
other suggestion stays unless the switched word is at least 4 times as common,
the ratio the speller already uses. At 2 times, 3 fixes on `ar-owner-text` were
lost. A single word that isn't in the vocabulary counts as very rare, even when
its stem is common: counting the stem kept 5 more fixes among the 380 below, but
lost 22 of the 600 switched words. A suggestion of two words always stays.

### Only four words on each side

Reading whole sentences again took 263 ms per 100 words when every sentence had
a switched word. With 4 words on each side it takes 184 ms, and the answers are
nearly the same: 2 of 900 practice words changed. All possible switches in those
words, and the other suggestions, are put in for that one reading, so one can
affect another. The typed word's score comes from the first reading, with the
sentence as typed.

## Results

The held-out sentences are Wikipedia sentences the model never saw, and were not
used to set the leads. They did decide two rules: leaving short, rare words
alone, and how a suggestion outside the vocabulary is ranked.

| Set | Before | Now |
|---|---|---|
| 600 held-out words, two letters switched | 22 (4%) | **306 (51%)** |
| — another word suggested, still wrong | 112 | 56 |
| 300 held-out words, `م`/`ن` | 145 (48%) | **191 (64%)** |
| — another word suggested, still wrong | 25 | 19 |
| `ar-owner-1000`, `ar-owner-text`, `ar-errors` | 254, 612, 173 | 254, 612, 174 |
| Precision on them | 95.5%, 97.5%, 97.7% | 95.5%, 97.0%, 97.2% |
| False alarms on them, and on the clean sets | 1, 0, 0; 0, 0 | the same |
| 1,170 words with one letter swapped by ear | 1,046 | 1,043 |
| 380 of them with a missing hamza or `ة` too | 331 (87%) | 325 (86%) |
| The owner's last test text, 367 mistakes | 259 (70.6%) | 285 (77.7%) |

The last test text is what showed this problem, so its new figure is
flattering. A new text is needed for a fair one.

**News and UN text.** On 54,020 new words, run once after the levels were set, it
added 2 suggestions: a name (`شولا`) and a word already broken in the source. On
271,369 used-up words it added 13 and removed none. 6 of the 13 put right a
real slip in the text (`عسركية`, `الصدراة`, `الخميسن`); 6 are wrong, and 1 changes a
real slip into the wrong word. Claude judged these, not a native reader.

**Time**, medians in Node, side by side, per 100 words:

| Deep check | Before | Now |
|---|---|---|
| News text | 165 ms | 165 ms |
| `ar-owner-text`, many mistakes | 144 ms | 153 ms |
| A switched word in every sentence | 149 ms | 184 ms |
| The owner's last test text, where nearly half the words are wrong | 177 ms | 234 ms |

The limit of 206 ms was set on the first two. The last text is above it: nearly
every sentence there is read again.

No new model or file.

## Consequences

- With `ي`, `ن` or `ا` at the end, a slip can look like a feminine form of a verb.
  Then it is left alone, such as `الحكن` for `الحكم`: a missed slip costs less than
  a flagged correct word.
- The typed word is compared only with one other word. If that is the wrong one,
  the right one is never asked about.
- Suggestions made this way carry the deep check's id, `arabiccheck-slips@7`.
- Switched letters that make another real word, such as `العلم` for `العمل`,
  still need a trained model.
- Memory is unchanged: 251–258 MB for the checker's process in the extension.
