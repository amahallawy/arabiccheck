# AgDR-0020: An accepted fix is typed into the field with `execCommand("insertText")`, then the whole field is read back

**Status**: Proposed · **Date**: 2026-12-07 · **Decided by**: Claude; the owner asked for the design (2026-12-07) · **Issue**: #42

## Context

The M1 spec asks that accepting a suggestion changes only its span, only if
the span still holds the typed text, and that in rich editors the change
reaches the editor as the writer's own edit would, so the editor's undo and
its saved text both see it (FR-004, FR-005, Story 2, SC-007).

Editors such as Gmail's compose box and WordPress's block editor keep their
own model of the text and rebuild the DOM from it, sometimes a moment later.
A change made behind their back is lost, undone or saved wrongly. Chrome
fires no `beforeinput` for `execCommand`, so an editor driven only by
`beforeinput` may not see it.

## Options

| Option | Undo | Rich editors see it |
|---|---|---|
| Set `value` / edit the DOM directly, then fire an `input` event | Lost in text boxes; editors ignore or revert DOM edits | No |
| Dispatch a synthetic `beforeinput` / `InputEvent` | — | Untrusted events are ignored by many editors |
| Paste through the clipboard | Kept | Yes, but overwrites the writer's clipboard: rejected |
| **Select the span, then `document.execCommand("insertText", false, replacement)`** | Kept: the browser records it as typing | In most editors; deprecated, but supported in Chrome, Edge and Firefox (in text boxes since Firefox 89) |

## Decision

1. Check the span still holds the typed text; keep the whole field's text as
   `before`.
2. Focus the field and select the span (`setSelectionRange` in a text box,
   the mapped `Range` in a rich editor). If the character right after the
   span is a space (U+0020) or a no-break space (U+00A0), even at the start
   of the next text node, the selection takes it too and the inserted text
   ends with that same character. Firefox otherwise deletes a space that
   starts the next text node (see Part A results). The card's buttons cancel
   `mousedown`, so a click never takes focus or the selection from the field.
3. `execCommand("insertText", false, replacement)`; the caret ends after the
   replacement, as when typing.
4. After two animation frames and a task, read the whole field and compare it
   with `before` with only the span replaced, watching for trusted `input`
   events and DOM changes in between. The comparison counts U+0020 and
   U+00A0 as the same character, because editors swap one for the other to
   keep spaces visible, which changes nothing the writer sees. Every other
   character outside the span must match exactly.
5. Equal: done. If the writer typed in between: nothing more; the next check
   sees the field as it is. Back to `before`: "couldn't apply this here".
   Anything else: the card tells the writer the editor changed more than
   expected and to check and undo. The extension never undoes anything
   itself: an undo can also remove the writer's own text, undo more than the
   inserted word where the history merges edits, or change the DOM behind an
   editor's back. In both failure cases the field is marked unsupported (spec
   FR-014) and its underlines removed. The extension never retries with a
   direct edit.

## Part A results (2026-12-07, #50)

The throwaway spike applied fixes on Chrome and Firefox 161 in a text box, a
plain and a formatted `contenteditable` (bold and a link kept), an iframe,
the WordPress block editor (WordPress Playground) and Gmail's compose box.

- **`insertText` reaches every one of them**, Ctrl+Z undoes it, and the
  change was still there a second later. In the block editor it reached the
  editor's own content and the saved draft. (Headless Firefox can't send
  keys into the block editor's frame, so there the test used the editor's
  own undo, which is what Ctrl+Z calls.) Chrome fires only `input`;
  Firefox fires `beforeinput` and `input`.
- **Firefox deleted a space in Gmail** (seen by the owner). The likely
  cause, reproduced on a test page: when the text is stored as two text
  nodes and the second starts with a space (`"انا"`, `" ذهبت"`), replacing
  the first word also removes that space: `أناذهبت`. Chrome keeps it.
  The spike's read-back missed it because it only counted the corrected
  word, which is why step 4 now compares every character outside the span.
- **Taking the following space into the selection** (step 2) kept the space
  in all ten DOM shapes tried and in text boxes, on both browsers, and one
  undo restored the original text each time.
- **Firefox swaps spaces and no-break spaces** next to an edit (for example
  `انا&nbsp;ذهبت` becomes `أنا ذهبت`), which is why step 4 counts them as
  the same.

## Consequences

- The writer's undo works in text boxes and in editors that handle
  `insertText`, as with the browsers' own spelling menus.
- A failure is detected and the writer is told; the extension can detect a
  misbehaving editor but not always prevent it, and it never risks the
  writer's own text trying to repair one.
- `execCommand` is deprecated with no replacement for this; if a browser
  drops it, this AgDR is revisited.
