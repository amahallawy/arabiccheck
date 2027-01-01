# AgDR-0043: Look up to three words back for "I" verbs

**Status**: Proposed · **Date**: 2027-01-01 · **Decided by**: Claude · **Issue**: #103 · **Extends**: AgDR-0042

## Context

AgDR-0042 looks at the word before, and at one more in two cases. Its review left three
gaps. `لا اعتقد` stayed as typed, though it is very common, and so did `أريد أن انتظر`,
since both look like past verbs. A command quoted after `أن` was changed when `إلى` and a
name came before it. And the rule for `كنت` also applied after `سكنت`.

## Options

| Option | For | Against |
|---|---|---|
| Allow past-looking verbs after every `أن` | Most fixes | `بعد أن انتظر` is right, and was changed in the first version of AgDR-0042 |
| **Look at what stands before `أن`** | `أريد أن` and `بعد أن` differ just there | Short lists, chosen by hand |

## Decision

The rule now gets up to three words, as far as only spaces stand between them.

| Case | Now |
|---|---|
| `أريد أن`, `يمكنني أن`, `طلب مني أن`, `قبل أن` and about 20 like them | only the present can follow, so `انتظر` and `اتصل` get their hamza |
| `لا اعتقد` and `لا احتاج` | always an "I" verb. `ولا احتاج` stays: `ما طلب ولا احتاج` |
| a form no past verb has: `استطيع` (he could is `استطاع`), `اشتري` (he bought is `اشترى`) | an "I" verb after `أن` and `لا` too. Not after `بعد أن`, `منذ أن` and `حتى`, where `اشتري` is mostly a slip for `اشترى` |
| `إلى` and one word, or `له`, `لها` and the like, then `أن` | nothing is changed: `أوحينا إلى موسى أن اضرب` |
| a command to several women after `أن`: `اخرجن` | nothing is changed |
| `أين ما كنت` | like `أينما كنت` |
| `سكنت`, `تمكنت` | no longer taken for `كنت` |

## Results

| | Before | Now |
|---|---|---|
| The owner's fourth test text, 340 mistakes | 270 (79.4%) | 271 (79.7%) |
| The owner's second and third test texts, marked sets, false alarms on them | | the same |
| News and UN text, 271,369 words | | no new suggestion |
| 16 new sentences with one such mistake each, by Claude | 8 fixed | 16 fixed |
| The reviewer's correct sentences for AgDR-0042, words flagged | 122 | 116 |

Claude wrote the 16 sentences for these cases, so they aren't a fair test. Many of the
flags in the reviewer's sentences are real slips left in on purpose.

## Consequences

- `قلت له أن اترك` stays as typed, even when "I leave" is meant.
- `لا باع ولا اشتري`, typed for `اشترى`, becomes `أشتري`, which is wrong.
- A command after `أن` with other words before it is still changed: `ناديته أن اركب`.
- The id becomes `arabiccheck-spell@7`.
