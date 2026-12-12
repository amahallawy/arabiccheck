# AgDR-0026: How Part F draws underlines, keeps them in place and opens the card by click

**Status**: Proposed · **Date**: 2026-12-12 · **Decided by**: Claude; the owner asked for Part F after merging Part E (2026-12-12) · **Issue**: #55

## Context

AgDR-0019 settles the approach: CSS highlights in rich editors, a mirror and
an overlay for text boxes, a click tested against the suggestions, and the
keyboard command (built in Part E, AgDR-0025). Part F (#55) turns it into
code and replaces Part E's stand-in list. It has to settle what AgDR-0019
left open:

- how the highlight's style reaches the page without adding an element;
- what the overlay is made of, and what it copies from the field;
- which fields are drawn: the focused one, or every field with suggestions;
- what moves the drawing, and how often it is measured;
- how a click finds a suggestion;
- how this is tested, since "on the right characters" is about pixels.

A probe on 2026-12-12 (Chromium from Playwright 1.65 and Firefox 162, an
unpacked extension's content script) showed that a content script can add a
constructed style sheet to `document.adoptedStyleSheets` and register a
`Highlight` in `CSS.highlights`, both seen by the page's own world, and that
both browsers draw `::highlight()` with a wavy underline and a background.

## Options

| Choice | Options | Picked |
|---|---|---|
| The highlight's style | A `<style>` element (the page sees an element); the manifest's content-script `css` (every page gets it, even with nothing to draw, and a new build step); **a constructed sheet in `document.adoptedStyleSheets`, added on the first draw and added back if the page replaces the list** | Adopted sheet |
| The overlay for a text box | Underline boxes positioned from the mirror's `Range.getClientRects()`; **the mirror itself: an element over the field's padding box with the field's text in transparent ink, each suggestion's text in its own `<span>` drawn with the same underline and background as the highlight**, so the browser places the marks with the same layout that places the glyphs | The mirror |
| What the mirror copies | Every computed property; **the properties that place text: font (family, size, weight, style, stretch, variant, feature and variation settings, kerning, optical sizing), letter and word spacing, text transform, indent and alignment, line height, tab size, direction, unicode-bidi, writing mode, white space, word break, overflow wrap, hyphens, and padding**. Its box is the field's padding box (`clientLeft`, `clientTop`, `clientWidth`, `clientHeight`, so the scrollbar's side and width are left out in RTL and LTR), and its scroll offsets are the field's. A single-line input centres its line: the mirror's line height is the content height | Text properties |
| Which fields | The focused one; **every field with shown suggestions that is still checked, connected and has a box**: a highlight costs nothing to keep, and a text box's mirror is cheap until it moves | Every field |
| What moves it | A timer alone; **a scroll anywhere (one capture listener on the document), a window or visual-viewport resize (page zoom), a `ResizeObserver` on each drawn text box, a check of the focused one's box and scroll offsets on each animation frame, and of every drawn one's four times a second while the page shows (content above a field can grow with no event)**; each redraws only what moved. Content (text, suggestions) and placement are redrawn separately: scrolling never rebuilds a mirror, and a mirror whose text and spans are unchanged keeps its nodes | Events and checks |
| Clipping | None; **the mirror clips its own text (`overflow: hidden`), and is cut to the part of the field the page shows: its box intersected with every scrolling or clipping ancestor's and the window's (`clip-path: inset()`)**. A field scrolled out of view draws nothing | Clipped |
| A click | `caretPositionFromPoint` / `caretRangeFromPoint` mapped to an offset (AgDR-0019); **the point tested against each shown suggestion's client rects (the mirror's spans, the region's ranges)**: one test for both kinds of field, only the marked glyphs count, and a textarea's offsets never have to come from a point | Rects |
| What a click on a mark does | Takes the click from the page; **nothing to the page's own handling: the caret goes where the writer clicked, and the card opens under the mark without taking focus**. Clicking a mark of the card's own suggestion leaves it open | Card only |
| Part E's list | Keep it as well; **remove it**: underlines and the shortcut reach every suggestion | Removed |
| The card's place in a text box | Under the field (Part E); **under the span, from the mirror** | Span |
| Fields in a modal `<dialog>` | **Not yet**: the host stays on `<html>`, so a modal dialog's top layer covers the marks. Left for later | Later |

## Decision

1. **Rich editors**: one `Highlight` named `arabiccheck` holds every shown
   suggestion's `Range` in this frame's checked regions. Its style is
   `::highlight(arabiccheck)`: a wavy underline and a faint background,
   which Firefox draws even where it would skip the underline. The sheet is
   the only thing added to the page's document, and it adds no element.
2. **Text boxes**: one mirror per drawn text box, in the extension's closed
   shadow root on `<arabiccheck-ui>` (the card's host). It ignores pointer
   events, is never focusable, and carries `aria-hidden`.
3. **Drawing**: after each edit or result (once per frame at most) the
   content is redrawn: the highlight's ranges, and each mirror's text and
   spans. Before a suggestion is drawn its typed text must still be at its
   span, as the text map reads it. Placement follows the events above.
4. **Clicks**: a `click` in a field with marks is tested against them; a hit
   opens the card under that mark. Nothing else changes for the page.
5. **The keyboard command** is Part E's, unchanged.

## Part F results (2026-12-12)

- **An `<input>`'s client metrics are its inner editor's in Chromium.** `clientLeft` and `clientWidth` of a text
  input describe its content box, not its padding box, so a mirror placed from them got the padding twice and sat
  12 px off. An input's padding box comes from its border widths instead (it has no scrollbar); a textarea's from its
  client metrics, which leave out a scrollbar on either side.
- **An input cuts its text at its content box**, a textarea at its padding box. A mirror over a long input showed a
  few pixels of the cut word in the padding; an input's mirror, and the marks a click is tested against, are cut to
  its content box.
- **The mirror needs the field's language.** The shadow host's `all: initial` drops the language Chromium uses to
  pick fonts and shaping; the mirror gets the field's own `lang`.
- **The pixel test.** The field's own text can be drawn with subpixel (coloured) anti-aliasing while the mirror's is
  grey, and the browser snaps each layer's text to the pixel grid its own way, so the same glyphs can land up to a
  pixel apart (snapping the mirror's content box to whole pixels fixed one field and broke the others). The e2e tests
  count the text pixels of either screenshot with no text within a pixel in the other: 0 in place, under 1% one pixel
  off, 21% or more two pixels off on the test page's five text boxes; they allow 10%. A mirror moved 2 px on purpose
  fails (43%).
- **Firefox 162** (WebDriver BiDi, the built extension): the highlight and the mirrors sit on the right glyphs in the
  plain, styled and overflowing fields, with the wavy underline and the background in both kinds of field.

- **Review fixes.** No mirror over a field the page hides (`display: none` on it or an ancestor, `visibility`,
  `opacity: 0` on it or an ancestor; spelled out, as `checkVisibility`'s option names changed after Chrome 120) or
  draws scaled or turned (its box differs from its layout size, or `currentCSSZoom` isn't 1), since
  the mirror can't follow those and a wrong mark costs more than a missing one. The mirror also copies the line-breaking
  properties a page can set on `body` and its text boxes inherit (`text-wrap-mode`, `text-wrap-style`, `line-break`,
  and more). A region whose editor replaced its nodes with the same text is redrawn; a removed field's mirror goes on
  the next check; the page's removal of the sheet or highlight is undone on the next check, not only on the next draw.
- **Left for later.** Every field with marks is redrawn on each change to any of them, and the focused text box is
  measured on every frame; fine on the test page (no task over 50 ms), not yet measured on pages with dozens of
  fields. A field covered by the page's own overlay, a modal dialog's fields, and editors inside shadow roots get no
  special handling.

## Consequences

- No element is ever added inside a field, and the only element the page can
  find is `<arabiccheck-ui>` itself, as in Part E.
- The page can read the `arabiccheck` highlight's ranges, as it could read
  the text it holds anyway.
- Drift in a text box is a mirror that lays text out differently from the
  field. The e2e tests compare pixels: the field's own text against the
  mirror's text in the same ink, in the test page's plain and styled RTL,
  LTR and mixed fields, before and after scrolling, resizing and moving.
- A field in a modal dialog, and a region inside a shadow root (where the
  document's sheet doesn't reach), get no marks yet.
