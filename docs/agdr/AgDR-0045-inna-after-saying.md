# AgDR-0045: Write `إن` after `قال`

**Status**: Proposed · **Date**: 2027-01-02 · **Decided by**: Claude · **Issue**: #107 · **Extends**: AgDR-0042

## Context

After a verb of saying, `إن` is the correct form: `قال إن الأمر بسيط`. `قال أن` is a
common mistake. The models fixed some, mostly when the hamza was missing too
(`قالت انها`), and left most of `قال أن` as typed.

`أن` is right before a verb (`قال له أن يذهب`), after other verbs (`أعلن أن`), and when it
belongs to a word inside the speech (`قال المهم أن الجميع بخير`).

## Options

| Option | For | Against |
|---|---|---|
| Ask tinyfix-ar with a lower lead | No list of words | It already sees both words and mostly keeps `أن`; other sentences would change too |
| Any word may stand between `قال` and `أن` | Finds the most | Changes `قال المهم أن`, `قال الحقيقة أن` |
| **A rule with a list of people** | Each change can be explained | Misses speakers who aren't on the list |

## Decision

A step in the speller, in `inna.ts`. `أن` or `ان`, alone or with a pronoun, becomes `إن` when:

- **A verb of saying stands before it**: `قال`, `يقولون`, `قلت`, `قيل`, `قائلا` and their other
  forms. Not `قل`, which may mean "rarely" (`قل أن تجد`), and not `القول`.
- **Only the speaker or the listener stands between them**: a person from a list
  (`المدير`, `أبي`, `محمد`) and a word such as `له`. Only spaces may separate the words.
- **The verb isn't inside a longer sentence**: none of the five words before it is `كما`, `ما`,
  `فيما`, `الذي` or the like. In `والسبب كما قال الوزير أن الأسعار ارتفعت`, `أن` belongs to
  `السبب`; `أقل ما يمكن أن يقال أنه رائع` is allowed too.
- **A statement follows, when it has no pronoun**: a word with `ال`, or one from a list such as
  `هذا`, `هناك`, `كل`, `في` or a name. `أن التزم` and `أن العب` stay, since `يلتزم` and `يلعب`
  are words. After `له` and the like `كل` and `من` stay too, as they may be commands.

## Results

| | Before | Now |
|---|---|---|
| 23 such mistakes in Claude's sentences | 6 | 22 |
| 38 correct sentences by Claude, words changed | 0 | 0 |
| Marked sets and the owner's three test texts | | the same |
| News and UN text, 271,369 words | | 1 new suggestion, right: `قيل أنه` |

The sentences were written along with the rule, so they aren't a fair test of it.

An independent review blocked the first version, which looked for `ما` only right before the
verb and changed `والسبب كما قال الوزير أن`. Of the review's 118 correct sentences this
version changes 3, all of which can be read as right or open to debate
(`قال له المعلم أن على الطلاب الحضور`). It fixes 26 of the review's 42 mistakes, up from 6.

## Consequences

- A speaker not on the list is missed: `قال فيلدرز أن`. So is a noun without `ال` after
  `أن`, unless it is listed.
- After `كما` or `ما` a real mistake is missed: `كما قال المدير أن العمل انتهى`.
- Punctuation stops the rule: `قال: أن الأمر بسيط` stays as typed.
- An aside without commas is read as the speech: `والمهم قال المدير أن الجميع بخير`.
- `قال أن الحق معه` stays, since `يلحق` is a word.
- The id becomes `arabiccheck-spell@9`.
