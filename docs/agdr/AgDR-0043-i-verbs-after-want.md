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
| `أريد أن`, `أردت أن`, `أحب أن`, `أحاول أن`, `قررت أن`, `يمكنني أن` and the like, `طلب مني أن`, `يجب علي أن` | taken for an "I" verb, even if it looks like a past one: `انتظر`. Not when it ends in `ى` |
| `لا اعتقد`, and `لا احتاج` | taken for an "I" verb. `ولا احتاج` stays: `ما طلب ولا احتاج` |
| `إلى` and one word, or `له`, `لها` and the like, then `أن` | nothing is changed: `أوحينا إلى موسى أن اضرب` |
| a command to several women after `أن`: `اخرجن` | nothing is changed |
| `أين ما كنت` | like `أينما كنت` |
| `سكنت`, `تمكنت` | no longer taken for `كنت` |

**Review found the first version wrong.** It also took `قبل أن`, `علي أن` and every form in
`ي` such as `اشتري` for certain. But writers do put a past verb after `قبل أن`, `علي` is
often `على` or a name, and a past verb is often typed with `ي` for `ى`: `إلى أن انتهي
الوقت`. Passives end in `ي` too: `استدعي الطبيب`. Of 120 new correct sentences by the
reviewer it changed 51 words that the merged version left right. Now it changes 8.

## Results

| | Before | Now |
|---|---|---|
| The owner's second, third and fourth test texts | 299 of 368, 278 of 333, 270 of 340 | the same |
| Marked sets, and false alarms on them | | the same |
| News and UN text, 271,369 words | | no new suggestion |
| 49 mistyped sentences by the reviewer, words flagged | 25 | 36, the 11 new ones right |
| The reviewer's correct sentences for AgDR-0042, words flagged | 122 | 116 |
| The reviewer's 120 new ones | 41 | 45: 8 new, 4 gone |

The reviewer's sentences led to parts of the rule, so they are no longer a fair test.

## Consequences

- `قلت له أن اترك` stays as typed, even when "I leave" is meant.
- `لا اعتقد ولا آمن` and `لا احتاج ولا افتقر` (he neither believed, nor needed) are
  changed, which is wrong. They are rare, and `لا اعتقد` for "I don't think" is common.
- `قبل أن انتقل` and `علي أن انتهي` stay as typed.
- A command after `أن` with other words before it is still changed: `ناديته أن اركب`.
- The id becomes `arabiccheck-spell@7`.
