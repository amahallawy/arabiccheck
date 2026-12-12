# AgDR-0025: How Part E shows the card, applies a fix, and keeps the word list

**Status**: Proposed · **Date**: 2026-12-08 · **Decided by**: Claude; the owner asked for Part E after merging Part D (2026-12-08) · **Issue**: #54

## Context

The design (The card and applying fixes) and AgDR-0020 settle what the card
shows and how an accepted fix is typed into the field and read back. Part E
(#54) turns that into code before Part F draws underlines. It has to settle
what the design left open:

- how the writer reaches the card before there are underlines, by mouse and
  by keyboard (#54 asks for the card to be usable by keyboard alone);
- how the accept flow is split so it can be tested without a browser;
- where the word list lives, how "always ignore" reaches every open field,
  and how a test shows it survives a browser restart;
- how a field that failed an accept is treated afterwards;
- what the card says for each kind of suggestion, in which direction.

## Options

| Choice | Options | Picked |
|---|---|---|
| Opening the card before Part F | Wait for Part F's underlines; **a plain list under the focused field, one button per suggestion (typed → replacement), shown only while that field has focus and has suggestions** (the issue's own stopgap). Part F replaces the list with underlines | Plain list |
| The keyboard | Tab into the list (its host is at the end of `<html>`, so Tab would cross the whole page first); **the manifest's `open-card` command, moved here from Part F: the background relays it to the tab, and the frame whose document has focus opens the card for the suggestion at the caret, else the next one after it, else the first** | Command, now |
| Focus | Never take it; **the card takes focus only when opened from the keyboard (its first button), as the design says; opened by mouse it doesn't, and its buttons cancel `mousedown` so the field keeps focus and selection**. Tab and Shift+Tab stay inside the card; Escape closes it and gives focus, and a region's selection, back to the field | As designed |
| Building the card | A UI library; **plain DOM in the closed shadow root the design names, styles in its own `<style>`**: the page's CSS can't reach it, and no dependency | Plain DOM |
| Where the card sits | Measure the span in a text box (a mirror element is Part F's); **under the span's own box in a `contenteditable` (`Range.getBoundingClientRect`), under the field in a text box**, flipped above when there is no room below, kept inside the window. Part F moves text boxes onto the span | Span, or field |
| Testing the accept flow | Drive only the browser; **the flow in `apply.ts` over a small interface (read the field, select a span, insert text, wait for the editor, count the writer's input events), with the steps of AgDR-0020 unit-tested on fakes; `content.ts` passes the DOM, and e2e tests run it in a text box and the formatted region** | Interface |
| Words the writer always ignores | Kept in the content script of each tab; **`words` in `storage.local`, written only by the background (one queue, so two tabs adding at once lose nothing), read by every content script at start and on `storage.onChanged`, and sent with each check in `ignored` with the field's own ignored words** | `storage.local` |
| A word the background is asked to add | Any string; **one to 64 UTF-16 code units, with no line break or control character; at most 5,000 words: once full, no more are added**. A message from anything other than this extension's own content scripts is refused | Checked |
| Matching ignored words | Case-folded; **exact, as the worker's `ignored` already matches**. "Teh" and "teh" are two entries. Arabic gets no folding either, since folding is what the checker corrects | Exact |
| A field where an accept failed | Retry; **mark it unsupported until the page is reloaded (FR-014): no more checks, list or card for it, and the card says why** | Unsupported |
| The card's direction | The UI language's; **the suggestion's: `dir="rtl"` and `lang="ar"` for Arabic suggestions, `ltr` and `en` for English, in both UI languages; each label carries the UI language's own `lang` and `dir`**, so an Arabic label in an English card still reads right to left | Suggestion's |

## Decision

1. **The list and the card** live in one closed shadow root on a host element
   attached to `<html>`, created the first time either is shown and removed
   when the content script stops. The list shows the focused field's
   suggestions under it. Clicking an entry opens the card for that
   suggestion without moving focus. The list and card close when the field
   loses focus to anything but the card, or the field has no suggestions.
2. **The card** shows the typed word struck through, the replacement, the
   kind (a spelling mistake, or a real word that doesn't fit here) and, for
   Arabic, the edit kind the checker gave (hamza, taa marbuta, alif maqsura,
   similar-sounding letters, typo; an unknown kind shows no label). Its
   buttons are Accept, Ignore and Always ignore. Labels come from
   `i18n.getMessage`. After a failed accept the card shows the failure and a
   Close button instead.
3. **The keyboard command** (`open-card`, suggested Ctrl+Shift+Period,
   Command+Shift+Period on macOS) fires `commands.onCommand` in the
   background, which sends `{ type: "open-card" }` to every frame of that
   tab. Only a frame whose document has focus and whose focused field has
   suggestions acts.
4. **Accept** follows AgDR-0020: the field is read and reconciled first, and
   the suggestion must still be shown with its typed text at its span. Only
   the part of the span that differs from the replacement is selected (the
   characters typed and replacement share at the start and the end are left
   alone), widened to whole grapheme clusters so a letter is never split
   from its diacritics (see Part E results), and a space or no-break space
   right after it when it ends where the span does and joins it;
   `execCommand("insertText")` replaces it; after two animation frames and
   a task the field is read again. Equal to the expected text (a space and a
   no-break space counting as one): done, and when only the start of the
   word was replaced the caret moves to the end of the whole replacement, as
   typing it would leave it. A trusted `input` event after the
   insert means the writer typed: nothing more. Back to the text before:
   "couldn't apply this here". Anything else: "the editor changed more than
   expected; check the text, and undo if needed". Both failures mark the
   field unsupported. The extension never undoes anything itself. While an
   accept runs, neither the shortcut nor the list opens another card, so
   its outcome is always judged.
5. **Ignore** hides the word in that field and sends it with the field's
   later checks (Part D). **Always ignore** does the same at once, and sends
   `{ type: "add-word", word }` to the background, which adds it to `words`
   in `storage.local`. Every content script hears the change and hides that
   word in all its fields.

## Part E results (2026-12-08)

- **The space after the span, across the end of an element.** AgDR-0020 step 2 takes a space right after the span into
  the selection. In Chrome, when the span fills a link (`<a>المدرسه</a> في`), replacing the link's text and the
  space drops the link and turns the space before it into a no-break space; when the span fills a bold word, the
  space moves inside the `<b>`. The read-back compares text only, so it saw neither. The space is now taken only
  when it continues the same run of text as the span (the same text node, or the next one with no element ending in
  between), which is the two-text-node case Firefox deleted a space in. Probed in Chromium with each shape; the e2e
  tests check the formatted region's exact markup after accepting the bold word and the link word.
- **Firefox deletes the space after an element whose whole text is replaced (2026-12-12).** Checked in headless
  Firefox 162 over WebDriver BiDi with the built extension: the card opens from `open-card`, Enter accepts and
  Ctrl+Z undoes in the text box, Escape gives focus and the caret back, and always ignore writes `words`. But accepting
  `الى` → `إلى` in `<b>الى</b> <a>المدرسه</a>` turned it into `<b>إلى</b><a>المدرسه</a>`: the space went. A probe of
  `insertText` shapes in Firefox 162 and Chromium showed the cause and the fix:
  - replacing the whole text of a bold word or a link loses the following space in Firefox (`teh` → `the` in
    `<b>teh</b> cat` too); taking the space as well moves it into the bold word as a no-break space, and drops the
    link in both browsers;
  - replacing only the characters that differ (`ا` → `إ`, `ه` → `ة`) keeps the space, the bold and the link in both;
  - an empty `insertText` over a selection deletes it, and one at a collapsed caret inserts, in both;
  - a selection boundary between a letter and its diacritic corrupts the text: Chromium dropped the tanween of
    `مدرسهٌ` and Firefox the fatha of `كَتب`. Boundaries are moved out to whole grapheme clusters
    (`Intl.Segmenter`), in the typed text and in the replacement.

  So accept now selects only the differing part. When the first and last characters both differ and the span fills
  a whole element in Firefox, the space can still go; the read-back reports it as "changed" and the writer is asked to
  check and undo. Left for later.
- **The read-back sees text, not formatting.** A change an editor makes to formatting alone isn't detected.

- **Review fixes (2026-12-12).** The code review of this part found no critical or high issue. Fixed from it and from
  the Firefox check: the caret after a narrowed accept (above), the shortcut or list replacing a card whose accept was
  still running (its failure then went unreported and the field stayed checked), a failed accept whose card was
  closed meanwhile (Escape, a click elsewhere) now still marks its field unsupported, an accept that throws no longer
  leaves the card busy, and always ignore no longer adding
  the word to the tab's list before the background has stored it: every field takes it from `storage.onChanged`,
  and a word the list refuses (too long, the list full) stays ignored in its own field only. The list's buttons are
  out of the Tab order (`tabindex="-1"`), so from the keyboard the card is reached by the shortcut alone until Part F.

## Consequences

- The keyboard path works in Part E, so the card's keyboard behaviour is
  tested here. Part F keeps the command and adds the underlines and
  opening by click.
- Until Part F, a card opened for a text box sits under the field rather
  than under the word.
- The word list can be edited only by adding to it until Part G's options
  page lists the words with remove buttons.
- e2e tests can't press a browser-level shortcut. They send `open-card`
  from the service worker with `tabs.sendMessage`, so the relay from
  `commands.onCommand` is covered by a unit test only.
