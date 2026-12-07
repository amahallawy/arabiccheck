# AgDR-0019: Underlines use CSS highlights in rich editors and a mirrored overlay in text boxes

**Status**: Proposed · **Date**: 2026-12-07 · **Decided by**: Claude; the owner asked for the design (2026-12-07) · **Issue**: #42

## Context

The M1 spec asks for underlines on the right characters in RTL, LTR and mixed
text, that follow the field when it scrolls, resizes or moves and when the
page is zoomed (FR-002), without changing anything in the page's editors
(FR-005, FR-014), and for a card reachable by click and from the keyboard
(FR-003). There are two kinds of field:

- `<textarea>` and `<input>`: the page can't style or measure single
  characters inside them, and `caretPositionFromPoint` doesn't give usable
  offsets inside a `<textarea>` in Chrome.
- `contenteditable` editors: their text is in the DOM, so a `Range` can point
  at any word; but the editor owns its DOM, and changing it (wrapping a word
  in a `<span>`) can corrupt the editor's model, its undo or what it saves.

The CSS Custom Highlight API styles `Range`s without touching the DOM: Chrome
and Edge since 105, Firefox since 140 (June 2025, listed as partial).
Keyboard commands (`commands`) fire only in the background, never in content
scripts.

## Options

| Option | Rich editors | Text boxes |
|---|---|---|
| Wrap each word in a `<span>` | Corrupts editors' DOM: rejected | Impossible |
| **CSS Custom Highlight API for rich editors** | The browser draws on the right characters through every reflow, scroll and zoom; no DOM change | Doesn't apply |
| An overlay from `Range.getClientRects()` for rich editors too | Works, but must track every reflow itself | — |
| **A mirror element for text boxes**: copy the text and layout styles into a hidden element over the field, measure with `Range.getClientRects()`, draw the underlines in an overlay | — | The only way to locate characters in a text box; RTL and bidi come out right because the browser lays out the mirror the same way |

## Decision

- **Rich editors**: one `Highlight` named `arabiccheck` holds every
  suggestion's `Range`; an injected style draws `::highlight(arabiccheck)` as
  a wavy underline plus a faint background, so it still shows where a
  browser draws no decorations on highlights. `strict_min_version` for
  Firefox is 140.
- **Text boxes**: a mirror and an overlay in the extension's single closed
  shadow root, on a host element attached to `<html>`, or inside an open
  `<dialog>` when the field is in one. The mirror copies the computed styles
  that affect layout (the width without the scrollbar) and the field's scroll
  position; underlines are drawn from its rects and clipped to the visible
  part of the field. A `ResizeObserver`, scroll listeners and a throttled
  `requestAnimationFrame` check of the field's rect while it has focus keep
  them in place.
- **While typing**: shown suggestions after an edit shift by its length
  change, and those overlapping it are removed at once, until the next result
  arrives.
- **Clicks**: in a text box, tested against the overlay's own boxes; in a
  rich editor, mapped to an offset with `caretPositionFromPoint` /
  `caretRangeFromPoint`. Only a click on a suggestion opens the card.
- **Keyboard**: a manifest command (suggested `Ctrl+Shift+Period`, not an
  `Alt+Shift` chord, which bilingual writers use to switch keyboard layouts)
  fires in the background, which relays it with `tabs.sendMessage`; the frame
  whose document has focus opens the card for the suggestion at the caret.

## Consequences

- Rich editors need no position tracking; this is where an extension most
  often breaks pages, and here nothing is added to them.
- The overlay is the costliest piece of M1 (Part F). Its failure mode is
  drift, and the test page carries styled RTL fields to catch it.
- Firefox may show the mark only as a faint background in rich editors.
  Accepted; checked in the manual pass.
