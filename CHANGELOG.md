# Changelog

What changed in ArabicCheck, newest first. Each entry says what you notice
while writing, and names the issue that has the detail. Versions follow
[semver](https://semver.org/).

## [Unreleased]

Merged but not yet released. Each entry moves into the next version's section
when that version ships.

### Arabic: more misspelled words with one clear correction

`هدؤ`, `الاغطيه`, `اغنيه` and `ضحنكا` are now corrected to `هدوء`, `الأغطية`, `أغنية` and `ضحكنا`.
Correct words such as `أسمائنا` and `أبناؤه` are no longer changed. (#109)

### Arabic: `إن` after `قال`

`قال أن الأمر بسيط` and `قالت المعلمة أنها ذكية` are now corrected to `إن` and `إنها`. `أن` stays
where it is right, as in `قال له أن يذهب` and `أعلن أن`. (#107)

### Arabic: the silent `ا` at the end of `كانوا`

`كانو`, `جلسو` and `لم يكتبو` are now corrected to `كانوا`, `جلسوا` and `يكتبوا`. Words that
rightly end in `و` stay: `لاعبو الفريق`, `يدعو`. `كانو` is also a city, so it changes only when
the words beside it show it means "they were". (#105)

### Arabic: "I" verbs get their missing hamza in more places

`طلب مني أن اشغل المحرك` and `لم انم` are now corrected to `أشغل` and `أنم`. They were
left alone because `اشغل` is also a correct command. After words such as `أن`, `لم`,
`لا` or `أنا` it is hardly ever one. Commands elsewhere stay as you typed them. Common
phrases such as `لا اعتقد` and `أريد أن انتظر` are corrected too. (#101, #103)

### Arabic typing slips: about twice as many are caught

A new model reads each Arabic sentence and catches many more wrong letters,
above all letters of the same shape with the wrong dots. In our 1,000-word test
story it now fixes 72% of the mistakes, up from 36%. In correct news and UN
text it adds about one wrong suggestion per 10,000 words. (#79, #81)

### Fewer wrong suggestions in correct Arabic

The new model now also takes back a suggestion when it is sure your own word was
right. In our test on correct news and UN text about half as many words were
underlined wrongly: fewer than 1 in 1,000. Such an underline can still show for a moment in
the sentence you are typing. (#83)

### Arabic: about 270,000 more words are known

Ordinary words such as `عصفورا` (a sparrow), `نافذته` (his window) and `البصاق`
(saliva) were missing from the Arabic dictionary. They are now left alone when
you write them correctly, and offered when you mistype one. In our test on
correct news and UN text this took away about a quarter of the wrong
suggestions that were left, and in our 1,000-word test story the share of
mistakes fixed went from 72% to 74%. (#85)

### Arabic: more typing slips caught, and `ض`/`ظ` mix-ups

The model that finds wrong letters has learned from twice as much text. In our
1,000-word test story it now fixes 77% of the mistakes, up from 74%, with about
as many wrong suggestions as before in correct news and UN text. It has also
learned the mix-up of `ض` and `ظ`: with one such letter swapped in a sentence,
it now fixes 94 of 100 instead of 82. The checkers use about 20 MB more memory,
around 300 MB in all. (#87)

### Arabic: letters that sound alike

The checker now catches words spelled by ear: `ت`/`ط`, `د`/`ض`, `ض`/`ظ`,
`ذ`/`ز`, `س`/`ص`/`ث` and `ق`/`ك`, such as `المتبخ` for `المطبخ`. With one such
letter wrong in a sentence, it now fixes 89 of 100; the quick check alone fixes
66. When the same word also misses its hamza or has `ه` for `ة`, such as
`المزكوره` for `المذكورة`, it gets the whole word right in 86 of 100. Correct
news and UN text gets about as many wrong suggestions as before. (#89, #91)

### Arabic: words to and about women are left alone

Correct forms such as `حددي`, `كتبن` and `انتظرن` were often underlined, with
`حددت`, `كتبت` or `انتظرت` offered instead. In 62 correct sentences to and about
women, 15 words were underlined before, and one is now. A few forms can still be
underlined, such as `احكي` (tell), which is also `أحكي` (I tell) without its
hamza. (#97)

### Arabic: switched letters, and `م` typed for `ن`

The checker now catches many words with two letters in the wrong order, such as
`المدسرة` for `المدرسة`: about half of them in our test, up from 4 in 100.
Before, it often offered a different word instead. It also fixes more words with
`م` typed for `ن` or the other way round, such as `الكلنات` for `الكلمات`: 63 in
100, up from 48. When the wrong order makes another real word, such as `مدنية`
for `مدينة`, it is mostly still missed. (#95)

### Arabic: `الي`, and more missing hamzas, `ة` and `ى`

`الي` is now corrected, to `إلى` (to) or `إلي` (to me), whichever fits the
sentence. Other easy mistakes that were passed over are caught too: `مره` for
`مرة`, `متداخله` for `متداخلة`, `واردت` for `وأردت` and `ويأتى` for `ويأتي`. Words
that only look like them, such as `مجموعه` (its total), `جامعه` (his mosque) and
the command `اكتبها` (write it), are left alone. (#99)

### Underlines no longer blink while you type

A sentence you haven't changed keeps its Arabic underlines. Before, some of them
went away and came back after each pause. (#81)

### Less memory

The checker takes about 55 MB less memory while it runs: roughly 255 MB, down
from 310. It finds the same mistakes, at about the same speed. (#93)

## [0.2.0] — 2026-12-29

M1: the first release of the browser extension, for Chrome, Edge and Firefox
(#42). It underlines Arabic and English mistakes in the text boxes and rich
editors you type in, and a card on each one lets you accept the fix, ignore it
or always ignore the word. You can switch it off for a site or everywhere, keep
your own word list, and choose strict or relaxed Arabic. Everything runs on your
device: nothing you type is sent anywhere.

To install on Chrome or Edge (120 or later), unzip the Chrome zip, open
`chrome://extensions` or `edge://extensions`, turn on developer mode and load
the unzipped folder with "Load unpacked". Keep that folder; the extension runs
from it. On Firefox (140 or later), open the signed `.xpi` file in Firefox.

Known limits:

- On news and official Arabic text, expect a little over one wrong suggestion
  per 1,000 words, by our estimate. Some correct words ending in `ة` are flagged
  when a pronoun is attached, such as `سرعتي`.
- The checkers use about 300 MB of memory while they run.
- In a dialog that locks the rest of the page, plain text boxes get no
  underlines yet. Rich editors there do, but the card opens behind the dialog,
  where you can't use it.
- In Firefox, rich editors built inside a web component (shadow DOM) get no
  underlines yet.
- Google Docs and other editors that draw their own text aren't checked.

The entries below were written as each part was finished, newest first, so the
older ones say some things are still to come that this release already has.

### The licences of the code inside the model runtime now come with it

The part that runs the models has other open-source projects' code built into
it. Their copyright notices and licences now ship with the extension and the
playground, in `ort/ThirdPartyNotices.txt` and `NOTICE`. The playground also has
the `NOTICE` and `LICENSE` files that only the extension had before. (#75)

### No more suggestions with ة in the middle of a word

A correct word such as `أولويتها` or `شريعتنا` could be underlined, with
`أولويةها` or `شريعةنا` offered instead, which aren't words. The Arabic
spelling check no longer makes such suggestions. (#73)

### A box you clicked into while a page was still loading gets checked

If you clicked into a box and out again in the moment before the extension
had read its settings, or before a box inside a frame knew which site it was
on, that box wasn't checked until you clicked back into it. Now it is
checked as soon as the extension is ready. (#70)

### Release builds for Chrome, Edge and Firefox

Each release now comes with a zip to install on Chrome and Edge, and one for
Firefox (signed before the release is published), with their checksums.
(#58)

### Choose strict MSA or relaxed

The settings page now has a choice between **strict MSA**, which suggests
every correction as before and stays the default, and **relaxed**, which
leaves alone forms many people write on purpose: `ي` or `ى` at the end of a
word, a plain `ا` for a hamza at the start of a word or after a prefix
(`الى`, `انا`, `والى`, `الاسلام`), other hamza seats inside a word (`مسئول`
as well as `مسؤول`), a final hamza in another form (`شئ` for `شيء`), and `ه`
for `ة` at the end of a word (`المدرسه`). A word with one of these and another mistake
is still flagged. Switching takes effect at once in every open box. The list
is in `docs/relaxed-list.md`. (#57)

### Switch checking off for a site or everywhere, and keep your own word list

The toolbar button now opens a small panel, in Arabic or English like the
rest of the extension. It says whether the page you're on is checked, with a
switch for that site and one for everywhere: switch either off and the
underlines go at once and nothing more is checked there, in every open tab;
switch it back on and the box you're in is checked again straight away. On a
page the extension can't run on, such as the browser's own pages, the panel
says so (and to reload the page if it's a web page). It also shows whether
the Arabic and English checkers are ready, and if one couldn't load, says
which and why. If the browser hasn't given the extension access to sites, the
panel says so and has a button to ask for it. The settings page now holds
your word list: add a word and it's never flagged, remove it and it's
flagged again at once; words you "always ignore" from a card show up there.
Your settings stay on this device and are never synced. (#56)

### Mistakes are underlined where you type them

Words the checker flags now get a wavy red underline and a faint red
background, right on the word, in text boxes and in rich editors, in Arabic,
English and mixed lines. The marks stay on their words when you scroll the
box or the page, resize it, or zoom, and are cut off where the box or the
page cuts the text. Click a marked word to open its card; the caret still
goes where you clicked. The list under the box from the previous part is
gone. Nothing is added inside the boxes you type in: pages and editors see
the same text and the same elements as before. Boxes inside a dialog that
covers the page get no marks yet. (#55)

### Fix a mistake from a card: accept, ignore, or always ignore

While a box you type in has suggestions, a short list of them sits under it,
each as `typed → replacement`. Clicking one opens a card, in Arabic or
English like the rest of the extension, that shows the word struck through,
the fix, and what kind of mistake it is. **Accept** puts the fix in as if you
had typed it, so Ctrl+Z undoes it, and bold, links and the spaces around the
word stay as they were. **Ignore** stops that word being flagged in that box.
**Always ignore** adds it to your own word list, so it is no longer flagged
in any box or tab, and the list is still there after the browser restarts.
Ctrl+Shift+. (Command+Shift+. on macOS) opens the card for the suggestion at
the caret, with focus in it, so you can do all of this from the keyboard;
Escape closes it and puts you back where you were typing. If an editor
doesn't take a fix the way it should, the card says so (and asks you to check
the text when the editor changed more than the word), and the extension
stops checking that box until you reload the page. Underlines come in the next part and replace the list. (#54)

### The extension checks the boxes you type in, and leaves the rest alone

The extension now checks text boxes, search boxes and rich editors (bold,
links, lists, line breaks) when you type in them, including editors inside
frames, and never reads a box you don't type in. It never sends anything
from password, payment-card, one-time-code, read-only, disabled or
`spellcheck="false"` boxes, or from code editors, and it doesn't change
how those boxes behave. As you type, suggestions already found move with
your text, and a word you change loses its suggestion at once. Text over
2,000 characters is checked a paragraph at a time: the one you are writing
first, the rest in the background. Tabs that were open when you installed or
updated the extension work without a reload. Underlines and the suggestion
card come in the next parts. (#53)

### The extension starts its checkers when you type, once for the whole browser

Clicking into a text box on a page now starts the extension's checkers in the
background, and what you type there is checked, still without underlines,
which come in later parts. The models load once for the whole browser, not
once per tab: about 260 MB in Chrome with both languages loaded. Every model
file is checked against its recorded SHA-256 before use. If one has been
changed, that language turns off on its own and says which file failed; a
changed file of the Arabic deep check turns off only the deep check. Starting
and checking makes no network request. The playground's footer names a deep
check whose files failed instead of marking Arabic as failed. (#52)

### The browser extension installs, but doesn't check yet

`npm run build` now also builds the M1 extension, for Chrome and Edge
(`apps/extension/dist/chrome`) and for Firefox (`apps/extension/dist/firefox`),
each about 46 MB with the models inside, so `npm run fetch-models` now has to
run before `npm run build`. It loads unpacked in Chrome and Edge, and in
Firefox as a temporary add-on, and shows its toolbar popup and settings page
in Arabic or English, following your browser's language. It doesn't underline anything yet: the
checker host, the fields and the suggestion card come in the next parts. The
extension's test page, with every kind of box it will check and every kind it
must leave alone, runs with `npm run test-page -w @arabiccheck/extension`.
(#51)

### `ذهبتي` counts as correct

`هل ذهبتي إلى السوق اليوم؟` was a test sentence expecting `ذهبت`. Nothing in
it says who is asked, and `ذهبتي` is right when asking a woman, so it is no
longer counted as a mistake. The checker already left `ذهبتي` alone. (#46)

### `أنتي` counts as correct

The owner's second read of the Arabic test sentences changed two of them.
`أنتي`, as in `أنتي صديقتي المفضلة`, is now a correct sentence rather than a
mistake to fix, so the test expecting `أنت` is gone; the
checker already left `أنتي` alone. An owl sentence now reads
`وقفت بومة كبيرة على غصن الشجرة`. The checker still changes no word in any
correct sentence. (#44)

## [0.1.0] — 2026-12-07

M0: an offline playground page that checks Arabic and English spelling and
real-word typos on your device, and an evaluation harness that measures how
often the checkers are right. (#3)

### Every Arabic test result now counts

The owner, a native speaker, has read all 425 sentences of the three Arabic
test sets Claude drafted (`ar-errors`, `ar-clean`, `ar-confusables`) and found
them all right. `npm run eval` no longer marks their results "not counted". (#10)

### Two corrected words in the owner's test text

The corrected version of the owner's 1,000-word test text had `أي` where `أن`
is meant in two sentences, such as `قبل أي يتوجه`. A checker that changed them
to `أن` was counted as making a false alarm. They now read `أن`, so the text
has 325 marked mistakes instead of 323. The checker still fixes 118 of them,
with no correct word changed. (#37)

### The deep check leaves names alone and finds more of your typos

The second, slower Arabic check now knows about 55,000 words that Arabic
Wikipedia uses often, such as names, foreign words and less common words, and
leaves them alone. It no longer changes `وإيثرنت` ("and Ethernet") to
`وإنترنت`. That let it look harder at real typos: on the owner's 1,000-word
text it now fixes 118 of the 323 mistakes, up from 111, with one wrong change
and no correct word changed. The first visit downloads up to 0.6 MB more. (#35)

### A deep check finds more Arabic typos a moment later

After the usual instant check, a second, slower check now reads each Arabic
sentence with a small language model. Its extra suggestions appear a moment
later; the footer says "Deep check: running…" until they do, and typing again
stops it. It catches dot typos the first check couldn't settle, such as
`المثساقظة` for `المتساقطة`, `معلومان` for `معلومات` and `غلى` for `على`. On the
owner's 1,000-word text it now fixes 111 of the 323 mistakes, up from
84, with no wrong change and no correct word changed. The model runs on your
device like the others; the first visit downloads about 10 MB more. (#33)

### Typos of names and words your text already uses

When a misspelt Arabic word is close to a word you have written correctly
elsewhere in the same text, the checker now suggests that word, as long as it
also fits the sentence. A name the checker can't know, such as `سامي`, now
corrects its typos `شامن` and `شامث` wherever the text uses `سامي` itself. Your
text's words are only read while it is checked: they are never stored or sent
anywhere. On the owner's texts, checked a paragraph at a time, it fixes 4 and
15 more words with no wrong change. (#28)

### Arabic spelling fixes chosen by the sentence around the word

When a misspelt Arabic word could be corrected to more than one word, or its
only close matches were rare, the checker used to stay silent. Now it reads the
sentence around the word and suggests the correction that fits it. That catches
more words with two dots wrong, such as `الخاقلة` for `الحافلة` and `المسزوع` for
`المشروع`. It still suggests nothing when the sentence doesn't clearly favour one
word. On the owner's 1,000-word text it now fixes 80 of the 323 remaining
mistakes instead of 56, with no wrong change and no correct word changed. (#27)

### More Arabic dot mistakes are caught

The Arabic checker now fixes more of the words where dots went wrong:
- a word with two letters' dots wrong, such as `قكزة` for `فكرة`;
- a typo that happened to look like a short word with a prefix, such as `وهت` for `وهي`;
- a long word whose right spelling is a less common word, such as `يتباذلون` for `يتبادلون`.

On a 1,000-word text where the checker had already fixed everything it could,
it now finds 56 more of the 323 remaining mistakes, without changing any of
its correct words, and the test texts stay free of false alarms. (#24)

### Correct Arabic words ending in the accusative alef are left alone

The Arabic checker no longer "corrects" a correct indefinite accusative such as
`حقولا` (`حقولًا`) into an unrelated word like `كقولا`. It now reads the final alef
as an ending when the word without it is a listed noun, adjective or verb, alone
or after `و` or `ف`, so words like `تقديما` and `تقليلا` stay as you typed them. A misspelt hamza before
the alef is still caught: `شيءا` still becomes `شيئا`. (#23)

### Arabic paragraphs are checked about six times faster

A check of a 100-word Arabic paragraph now takes about 50–70 ms instead of
250–440 ms, so suggestions keep up with your typing. Arabic text is now read one
sentence at a time, the way the checker has always been tested. That also stops
two false alarms that only showed up in whole paragraphs, such as changing the
correct `حظر` to `حذر`. The playground page now runs the models on several
threads; served from a host without its two isolation headers, it still works, on
one thread, at about 90–130 ms. (#21)

### Arabic spelling mistakes in words the model doesn't know

Arabic misspellings that aren't words at all, such as `شركه` for `شركة` or
`تشفيل` for `تشغيل`, now get a fix too. Before, the Arabic checker only judged
words it knew, so these were never marked. A fix is offered only when one
correction clearly wins: a correct word the checker doesn't recognise is left
alone. Each fix says what kind of mistake it is, including the new "dot
mistake" and "neighbouring key". A word you typed with diacritics or tatweel
gets no such fix, so your marks are never dropped. Nothing new is downloaded: the check uses the
word list the Arabic model already has. On the test text, Arabic mistakes caught
rose from 61% to 77%, and on the owner's own text from 7% to 60%, with about 97%
of fixes right and no correct word changed. (#18)

### Arabic results by kind of mistake, on harder test text

`npm run eval` now shows, for each kind of mistake (hamza, taa marbuta, dot
mistakes such as `مب` for `من`, keyboard slips such as `تشفيل` for `تشغيل`,
common written forms such as `لاكن`, …), how many were caught and how often a
fix was right, and how many Arabic mistakes are in words the model doesn't know
at all. New test text: the owner's own 1,000-word text full of typos, 60 new
Arabic sentences with dot mistakes, keyboard slips and written forms, and 30
correct sentences that must stay untouched. They show what the Arabic checker
misses today: no keyboard slips, 4 of 26 dot mistakes, and none of the 59
mistakes in words it doesn't know. (#17)

### The page works offline, and never talks to another site

After the page has loaded once, it keeps working with the network off: the
page, the checkers and the models are kept on your device, and a reload checks
text as before. The first visit downloads them once; a new version of the page
or of a model replaces the old copy by itself. Two automated tests now run on
every change: one reloads the page with the network off and checks a sentence,
the other watches every request the page makes and fails if any goes to another
site, or if checking text makes any request at all. (#9)

### A page to try the checkers

There is now something to try: run `npm run dev -w @arabiccheck/playground`
and type or paste Arabic, English or both. Each mistake is marked in your text,
line by line in its own direction, and listed with its fix and what kind of
mistake it is (for Arabic: hamza, taa marbuta, a sound-alike letter, …). Accept
one, ignore a word for as long as the page is open, or accept them all; only
the marked words change, and diacritics and spacing stay as you typed them.
Checking waits until you pause and runs in the background, so typing never
waits on it. The footer shows how long each model took to load and how long the
last check took. Works at phone width; "Try" buttons fill in sample text. (#8)

### We can measure how often the checkers are right

`npm run eval` scores both checkers on about 600 test sentences written for
ArabicCheck: English and Arabic sentences with typical mistakes, and correct
text to count wrong changes. It reports how many changes were right, how many
mistakes were caught, and how many correct words were wrongly changed per 1,000.
First numbers: about 99% of changes are right in both languages, 83% of English
and 77% of Arabic mistakes are caught, and no correct word was changed. The
Arabic numbers count once a native speaker has reviewed the Arabic sentences.
Research data such as QALB can be scored from your own copy without ever being
added to the project. (#10)

### Both checkers work, off the main thread

Still no page to type into (that's next), but the checking itself works. Mixed
Arabic and English text is split so each checker sees only its own language:
`ذهبت الى المدرسه في الرياظ` gets `إلى`, `المدرسة` and `الرياض`, each labelled with
the kind of mistake (hamza, taa marbuta, a sound-alike letter), and `a letter
form the bank` gets `from`. English runs in its careful mode, which changes
fewer correct words. Both checkers run in a background worker, so typing will
never wait on them; an answer for text you have since changed is thrown away,
and if one language's model fails to load, the other keeps working and you are
told which file failed. (#7)

### The checking models download once, checked, from pinned sources

Still nothing to try in a browser. `npm run fetch-models` downloads the English
and Arabic models (about 18 MB) from exact, pinned versions and refuses any
file that doesn't match its recorded fingerprint, so what you run is exactly
what was reviewed. The runtime that executes the models is served from the
page's own address, never from a third-party site. Every shipped file and its
licence is listed in `NOTICE`. (#6)

### Groundwork for checking mixed Arabic and English text

Still nothing to try. The core every checker will share is built and tested:
it splits text into Arabic and English parts (diacritics, tatweel and
Arabic-Indic digits stay with the Arabic), gives each checker only its own
language, and makes sure accepting a fix changes only the word it was meant
for, and nothing at all if you have since edited that word. (#5)

### The project exists

The repository is set up with its README, licence (MIT) and conventions. There
is nothing to install yet. (#1)
