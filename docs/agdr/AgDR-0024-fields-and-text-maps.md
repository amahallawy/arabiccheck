# AgDR-0024: How Part D finds fields, maps their text and keeps suggestions in step with edits

**Status**: Proposed · **Date**: 2026-12-08 · **Decided by**: Claude; the owner asked for Part D after merging Part C (2026-12-08) · **Issue**: #53

## Context

The design (Fields and text maps) settles which fields are checked, that
discovery is lazy, that the content script runs in every frame, how a
`contenteditable` region's text is built, how shown suggestions follow
typing, how long text is split, and that ignoring is per field. Part D
(#53) turns that into code and has to settle what the design left open:
how the pieces are split so they can be tested without a browser, how a
result that arrives after more typing is placed, how a sweep knows which
paragraphs still need checking, how a test counts checks, whether to inject
into tabs that were open when the extension was installed (design, Risks),
and how SC-003's "no task over 50 ms" is measured.

## Options

| Choice | Options | Picked |
|---|---|---|
| Testing DOM code | Add jsdom or happy-dom to Vitest; **write the walk and the field test over small interfaces (a node's type, name, text, children; an element's computed `display`), so unit tests use plain objects and `content.ts` passes the real DOM** | Small interfaces, no dependency |
| Block elements in a text map | A list of block tag names; **the computed `display` (anything not `inline*`, `ruby*` or `contents` ends a line), as the design says, so `display: none` is skipped and a styled `<span>` block counts** | Computed `display` |
| Where a span's ends go in the DOM | Only text nodes; **a text node when the offset is inside or at the edge of one (start prefers the following text, end the preceding text), otherwise the boundary before or after a `<br>`, a block or an island** | Text first, then boundaries |
| A result that arrives after more typing | Drop it and wait for the next; **replay the edits made since that check was sent: suggestions after an edit shift, those touching it drop**, so a slow deep result still lands | Replay edits |
| Text that reads as more than one edit ("ذهبت المدرسه" to "ذهبت الى المدرسه": an insertion before "المدرسه" or inside it, since both begin "ال") | Common start first, always; **the caret after the edit as a hint: the common end is matched first, up to the caret, then the common start**, so typing before a word never drops the word's suggestion | Caret hint |
| Typing right next to a suggestion | Any touching edit drops it; **a touching edit drops it only if the word itself changes: it is kept when the character now beside it is not a letter, mark or digit** (typing a space after a word keeps the word's suggestion) | Word boundary test |
| Long text (over 2,000 characters) | Check by paragraph in one session; **the paragraph being edited (or holding the caret) on the field's session, the others on the field's `background` session one at a time, as the design says** | Two sessions |
| Which paragraphs the sweep still owes | A set of paragraph texts already checked (duplicates get no marks); **checked ranges, shifted by edits like suggestions and dropped when an edit touches them; a paragraph is owed while no checked range equals it** | Checked ranges |
| The tab's top-level host in a frame | Each frame reads `window.top.location` (fails across origins); **the hub sends `{ type: "site", host }` on each port when it connects, from the port's `sender.tab.url`** | Hub sends it |
| Counting checks in a test (FR-006 AC) | A hook in the content script for tests; **`checks` in the host's status reply: how many checks the hub has received (no text)** | Status count |
| Tabs open at install or update | Leave them until reloaded (Part G's popup says so); **inject `content.js` into every frame of every http, https and file tab on `runtime.onInstalled` (install and update), with the `scripting` permission, which adds no install warning beyond the existing site access** | Inject |
| A field that already had focus when the copy started (injected at install or update) | Wait for the next `focusin`; take the focused element at start (but that reads a field the page autofocused, which the writer never touched); **adopt the focused element on its first `input`, asking the field test once** | First input |
| Two copies in one frame (an injected one and a declared one, or an orphan from before an update) | Let both run; **one marker per frame: a copy whose extension is still alive keeps the frame and a later copy steps aside; a copy whose extension is gone (orphaned by an update) removes its listeners and observers** | One marker |
| Google Docs' hidden input frame | Skip every frame on `docs.google.com/document`; **skip a frame whose own `<iframe>` element has the class `docs-texteventtarget-iframe`** | That frame only |
| Testing injection in e2e | Reload the extension with `runtime.reload()` (a command-line extension doesn't come back in Chromium: its pages are then blocked); **start Chromium without the extension, open the test page, then install it over the DevTools protocol (`Extensions.loadUnpacked`, with `--enable-unsafe-extension-debugging`) through the browser's endpoint, with Node's built-in WebSocket** | Install over DevTools |
| SC-003 while typing | Timing the content script's handlers; **a `PerformanceObserver` for `longtask` in the test page's main world, buffered, while the e2e test types into a short and a long text box and a formatted region: any entry fails** (the content script shares the page's main thread) | Long-task observer |

## Decision

- **`content/fields.ts`** gains `visible` (at least 8 × 8 px and not
  `visibility: hidden`) and `docsInputFrame` in the description, read by
  `content.ts`; `isSupportedField` stays one pure function.
- **`content/text-map.ts`**: `buildTextMap(root, { display })` walks a
  region: text nodes as they are, `<br>` and the edges of block elements as
  one `\n` (never two in a row), `contenteditable="false"` islands as one
  U+FFFC, `display: none`, `<script>`, `<style>` and `<template>` skipped.
  Each piece of text is a segment with its start, so `pointsOf(map, start,
  end)` gives a `Range`'s two ends and `offsetOf(map, node, offset)` turns
  the caret into a text offset. Text boxes need no map: their text is their
  `value`.
- **`content/edits.ts`**: `diff(old, new, caret)` finds the one edit between
  two texts by their common end (up to the caret) and common start;
  `shift(items, edit, text)` moves the items after it and drops those it
  touches, by the word-boundary test above; `follow(range, edit)` keeps a
  checked stretch over the same writing.
- **`content/paragraphs.ts`**: `LONG_TEXT = 2000`; `paragraphs(text)`
  splits on `\n` and leaves out blank lines.
- **`content/field-checks.ts`**: one object per field holds its last text,
  its shown suggestions, its ignored words, its checks in flight with the
  edit each was sent after, and its checked ranges. `update(text, caret)`
  applies an edit at once and drops any suggestion whose span no longer
  holds its word; `check(caret)` builds the field's next check; `sweep()`
  the next background one, if any and none is in flight; `receive(answer)`
  replays edits, then replaces the shown suggestions inside the checked
  range; `ignore(word)` drops the word; `reset()` stops waiting for checks
  lost with the connection.
- **`content/content.ts`** wires these to the page: `focusin`, `input`,
  `compositionend` and a `MutationObserver` per touched region feed
  `update`; a check goes 250 ms after the last edit; a field re-sends on its
  next focus after a reconnect; a focused field the copy never saw get focus
  is adopted on its first `input`. A field's eligibility is asked again on
  every focus, edit and send (attributes only while typing, size on focus),
  so a box that becomes a password, read-only or disabled is dropped at once.
  Fields and their observers are held weakly, so an editor the page discards
  goes with it. An orphaned copy stops at its first event. Parts E and F read
  the shown suggestions and the map.
- **Host** (`host/hub.ts`): sends `site` on connect, counts checks for the
  status reply, and sends `checks-lost` to every port when the worker fails,
  so no field (a long text's sweep above all) waits for an answer that won't
  come.
- **Background** (`background/inject.ts`): `injectIntoOpenTabs` on install
  and update, every frame, skipping discarded tabs and pages a browser
  doesn't let extensions script.
- **Tests**: unit tests for every pure module; e2e for the excluded fields
  (no check counted, page left as it was), a region in a frame, long text
  (at least one check per paragraph), a tab open before install, and
  SC-003's long tasks.

## Consequences

- No new dependency.
- A region's text is rebuilt on every `input`, which reads each element's
  computed `display`; the browser has the style ready after the edit, and
  the SC-003 test watches the cost on the test page's longest region.
- Text hidden with `visibility: hidden` inside a region is still read (only
  `display: none` is skipped); the checkers treat it as any other text.
- After an update, an orphaned copy stays inert in tabs it was in, and the
  injected copy takes over without a reload. A page the browser doesn't let
  extensions script (a store page, a discarded tab) still needs a reload.
- The status reply's `checks` is a count only; no text leaves the hub.
- An update can't be rehearsed in e2e (see above); install runs the same
  code with `reason: "install"`, and the unit tests cover `"update"`.

## Results (2026-12-08)

- **Chrome** (Playwright's Chromium, Windows, and Linux in
  `mcr.microsoft.com/playwright:v1.65.0-noble`): all 18 extension e2e tests
  pass on both. Typing in each excluded field of the test page (password,
  `cc-name`, `one-time-code`, `new-password`, read-only, disabled,
  `spellcheck="false"` on the field and on an ancestor, the code editor)
  starts no host and sends no check; no element or attribute changes and
  no event is stopped. A region in a `srcdoc` frame is checked. The 26
  paragraphs of the long region get at least one check each. A page opened
  before the extension was installed is checked without a reload.
  No long task (over 50 ms) while typing in a text box, a text input, the
  formatted region and the long region (SC-003), in every run: 4 on Linux,
  3 on Windows.
- **Firefox 161** (WebDriver BiDi, headless): installs with the `scripting`
  permission; typing on the test page reaches the host (`checks: 2`, the
  focus and the edit), with no error logged. With the page open before the
  install, the same: one live copy (two would have sent 4 checks).
- **Unit tests**: 664 pass; coverage 98.75 % of lines overall, 98.2 % in
  `content/`.
