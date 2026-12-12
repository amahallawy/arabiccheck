# The relaxed list

What ArabicCheck's **relaxed** setting leaves alone (spec Story 6, FR-011).
**Strict MSA**, the default, suggests every correction the checkers make;
relaxed suggests the same ones except those that change nothing but the
forms below. The list is the owner's: approved on 2026-12-13 (issue #57),
with a hamza after a prefix and a final hamza added the same day (PR #66).
The code that applies it is `packages/core/src/relaxed.ts`
([AgDR-0028](agdr/AgDR-0028-relaxed.md)); a change to this list needs the
owner's approval and a change to that file.

| Form | Relaxed leaves alone | Still suggested in relaxed |
|---|---|---|
| Final `ي` / `ى`, either way | `علي` for `على`, `فى` for `في`, `مستشفي` for `مستشفى` | `ي` / `ى` anywhere but the end of a word |
| A bare alef for a hamza at the start of a word, or of its stem after a prefix | `الى` for `إلى`, `انا` for `أنا`, `اخر` for `آخر`; after `و` `ف`, `ب` `ك` `ل`, the article `ال` (`ل` with it is `لل`), or `س`, alone or together: `والى` for `وإلى`, `الاسلام` for `الإسلام`, `بالامس` for `بالأمس`, `ساكتب` for `سأكتب` | one hamza form for another: `أذا` for `إذا`, `إن` for `أن`; a bare alef after letters that aren't a prefix: `مسالة` for `مسألة` |
| Another hamza seat inside a word | `مسئول` for `مسؤول`, `شئون` for `شؤون`, `يقرءون` for `يقرؤون`; also where the two seats make different words (`سئل` for `سأل`, `مأمن` for `مؤمن`) | a missing hamza inside a word: `مسول` for `مسؤول` |
| A final hamza in another form | `شئ` for `شيء`, `بطئ` for `بطء`, `شيئ` for `شيء`, `هدوؤ` for `هدوء` | a missing final hamza: `يقرا` for `يقرأ`, `شي` for `شيء` |
| Final `ه` for `ة` | `المدرسه` for `المدرسة`, `جميله` for `جميلة` | `ة` for `ه` (`كتابة` for `كتابه`); `ة` inside a word |

How a suggestion is matched: the typed word and the suggested one are
compared letter by letter, with diacritics and tatweel ignored. If every
letter that differs is one of the forms above, at its place in the word and
in its direction (what was typed against what is suggested; a final `يء` or
`وء` lines up with a typed `ئ` or `ؤ`), relaxed drops
the suggestion. A word with a listed difference *and* another mistake
(`المدرصه` for `المدرسة`) is still suggested.

A prefix is matched by its letters alone, not by the word's meaning: a stem
that starts with one of those letters reads as prefix and stem, so `كاس` for
`كأس` and `سال` for `سأل` are left alone in relaxed too.

Not part of this list, and true in both settings: `أنتي` and `ذهبتي` are
correct and never flagged (#44, #46).
