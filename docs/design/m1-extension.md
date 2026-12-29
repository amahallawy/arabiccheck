# Tech Design: M1 — browser extension

**Spec**: [`docs/specs/m1-extension.md`](../specs/m1-extension.md) · **Parent issue**: #42
**Status**: Approved (PR #49, 2026-12-07)
**Decisions**: AgDR-0018 (where the checkers run), AgDR-0019 (how
suggestions are drawn), AgDR-0020 (how an accepted fix reaches the field),
AgDR-0021 (build, browser APIs and packaging), AgDR-0022 (Part B: the
skeleton's layout, ids and tests), AgDR-0023 (Part C: the host, sessions
and verified fetches), AgDR-0024 (Part D: fields, text maps,
long text and open tabs), AgDR-0025 (Part E: the card, applying fixes and
the word list), AgDR-0026 (Part F: drawing,
following and clicking the underlines), AgDR-0027 (Part G: pausing on a
switched-off site, the settings writer, the popup and options page),
AgDR-0028 (Part H: the relaxed list's rules, the relaxed drop, scoring both
settings), AgDR-0029 (Part I: the release workflow, the measuring script and
the QA record)

The work is split into Parts A to I (end of this document), so that "Story"
always means a story of the spec.

## Shape

```
apps/extension/
  manifest.base.json        shared Manifest V3 fields; the build adds per-browser keys (AgDR-0021)
  _locales/{ar,en}/         UI strings for chrome.i18n
  src/
    background/             Chrome/Edge: service worker (opens the offscreen host, settings writes, commands)
                            Firefox: event page = background + host (AgDR-0018)
    host/                   the checker host: one module worker, ports, sessions, status
    content/                content script: fields, text maps, port client, underlines, card, applying fixes
    popup/                  toolbar popup: on/off for the site and everywhere, status, site access
    options/                settings page: word list, strict MSA / relaxed
    shared/                 settings schema, message types, browser API typings (AgDR-0021)
  test-page/                local test page for the e2e tests and manual QA (spec FR-015)
  scripts/build.ts          builds dist/chrome and dist/firefox from one source
packages/worker/            gains sessions, a fast-before-deep queue, the relaxed drop and verified fetches
packages/core/              gains the relaxed rules
```

Edge installs the Chrome build. The checkers, the deep check and `core`'s
runs, masking and merging are used as they are (spec FR-001).

## Data flow

```
field (textarea / input / contenteditable)
  │ input ─► text map (plain text ↔ DOM positions); shift or drop shown suggestions at once
  │ debounce 250 ms (as in M0); skip while an IME composition is open
  ▼
content script ─ ensure-host ─► background (Chrome/Edge: creates the offscreen document once)
  │
  └─ runtime Port "check" ─► checker host ──► module worker (M0 checkers)
       { field, version, text, ignored, mode }   host stamps session = port id + field
  ▲                                              fast checks before deep checks
  └── result / deep-result (stale versions dropped per session) ◄──┘
  │
  ├─► underlines: overlay (text boxes) or CSS highlights (contenteditable)   AgDR-0019
  └─► card ─► accept ─► select span ─► execCommand("insertText") ─► read back  AgDR-0020
```

Nothing in this flow leaves the browser: ports and messages are the
browser's own extension messaging, and every file the host loads is inside
the package.

## Key pieces

### Checker host (AgDR-0018)

- **Chrome and Edge**: the host is an offscreen document (`reasons:
  ["WORKERS"]`). It isn't stopped with the service worker, so the models stay
  loaded while the browser runs. An offscreen document can use only
  `chrome.runtime`, so the host never reads settings or storage: everything
  it needs comes in the messages.
- **Firefox**: there are no offscreen documents; the event page is the host.
  It unloads after about 30 seconds without extension events. While a
  supported field in a visible tab has focus, the content script posts
  `{ type: "keep-alive" }` on its port every 20 seconds, so the models stay
  loaded while someone writes. Part A confirmed that port messages reset
  Firefox's idle timer (AgDR-0018). The event page's scripts share one
  global scope, so it is built as one bundle.
- **Connecting** (Chrome / Edge): a content script first sends
  `{ type: "ensure-host" }` with `runtime.sendMessage`. The service worker
  answers once the offscreen document exists, creating it if
  `runtime.getContexts` finds none, with one creation in flight at a time.
  Only then does the content script `runtime.connect`. The service worker
  has no `onConnect` listener, so it never receives check traffic. Both the
  service worker and the offscreen document receive `runtime.sendMessage`,
  so each answers only its own messages: the service worker `ensure-host`,
  the host `status`. On Firefox the event page answers both.
- **Laziness**: a content script connects only when a supported field first
  gets focus. The host loads the models on the first port that sends a
  check, never on start, so Firefox's event page waking for a settings
  change or a page load costs nothing.
- **Reconnecting**: when a port disconnects (the event page unloaded, the
  offscreen document crashed or was closed, the page went into the
  back-forward cache), the content script forgets its pending checks; on the
  next input or focus it runs `ensure-host`, reconnects and re-sends the
  field's current text. The writer sees at most a short delay (spec edge
  case).
- **Status**: the host keeps each language's last status (`ready`,
  `load-error`) and sends it to every port that connects later, and answers
  the popup's `{ type: "status" }`. Before the host exists, the popup shows
  "starts when you type in a supported box".
- **Threads**: the Chrome / Edge manifest has
  `"cross_origin_embedder_policy": { "value": "require-corp" }` and
  `"cross_origin_opener_policy": { "value": "same-origin" }`, so the
  offscreen document can be cross-origin isolated and onnxruntime uses up to
  4 threads (AgDR-0011). Part A confirmed the offscreen document and its
  worker are `crossOriginIsolated`. Firefox doesn't support those keys, so it
  runs on one thread: the same scores, about 110 ms per 100-word fast check.

### Worker changes (`packages/worker`)

- **Sessions**: `check`, `result` and `deep-result` gain an optional
  `session` string. The handler's single `latest` version becomes a map keyed
  by session (`""` when absent, so the playground is unchanged): a newer
  version makes only its own session's older checks and deep check stale.
  A `close` message (sent by the host when a port disconnects) drops that
  session's queued work and its entry. `isToWorker` / `isFromWorker` accept
  the new fields.
- **Queue order**: a check is foreground (the field being edited) or
  background (the long-text sweep, flagged by the host from its session).
  The worker serves, in order: foreground fast checks, foreground deep
  checks, then background work, which runs only when no foreground work is
  waiting. A running deep check whose session is still current is abandoned
  when a foreground fast check arrives and returns to the head of the deep
  queue, so a writer's fast check never waits for a deep check (SC-003, one
  thread on Firefox) and the caret paragraph's deep check never waits behind
  the sweep.
- **Relaxed drop** (Part H, spec Story 6): `check` gains `mode: "strict" |
  "relaxed"`. In relaxed mode the handler drops suggestions matching a rule
  in `packages/core/src/relaxed.ts` before merging, so a dropped suggestion
  never knocks out an overlapping one. `npm run eval -- --relaxed` applies
  the same rules and spec Story 6 scenario 3's scoring. Part H (AgDR-0028):
  the owner approved the list on 2026-12-13 (`docs/relaxed-list.md`); a
  suggestion is relaxed when every letter that differs between the typed
  and suggested words is a listed form at its place, in its direction, so a
  listed difference with another mistake is still suggested.
- **Verified fetches**: tinyfix and tinyfix-ar call the global `fetch`
  themselves and take no fetch option, so the worker replaces
  `globalThis.fetch` before any checker loads, the way `fixThreads` pins the
  thread count. For files under the models folders it reads the bytes, checks
  their SHA-256 against the packaged lock file (`models/lock.json`, from
  `models.lock.json`) and returns those same bytes in a new `Response`; a
  mismatch throws with the file name. Other files of the extension (`ort/`)
  pass through unchanged; any URL outside the extension's own origin is
  refused. A failure in `ar` or `en` is that language's `load-error`: that
  language isn't checked and nothing from it is underlined, while the other
  language works. This reads spec FR-016 ("nothing is underlined") per
  language, as the owner confirmed on PR #49 (2026-12-07). A failure in `ar-slips` or
  `ar-pieces` turns off only the deep check, reported in the popup. A failure in
  `ar-words` turns off Arabic, like one in `ar` (AgDR-0034).
- `client.ts` stays the playground's client. The extension has its own port
  client in the content script (no `init`, `runtime.Port` events, per-field
  versions); the host sends `init` to the worker once.

### Fields and text maps (content script)

- **Which fields** (spec FR-001, FR-006, FR-014): a field is checked when it
  is a `<textarea>`, an `<input>` of type `text` or `search`, or the root of
  a `contenteditable` region, and all of these hold:
  - visible (at least 8 × 8 px, not `visibility: hidden`);
  - not read-only or disabled;
  - the nearest `spellcheck` attribute on it or an ancestor isn't `false`;
  - no `autocomplete` of `cc-*`, `one-time-code`, `current-password` or
    `new-password`, and not `type="password"`;
  - not inside a known code editor (`.cm-editor`, `.CodeMirror`,
    `.monaco-editor`, `.ace_editor`), and not in Google Docs'
    (`docs.google.com/document`) hidden input frame.

  The test is one pure function over a description of the element,
  unit-tested.
- **Discovery** is lazy: `focusin` and `input` listeners on the document
  (capture phase) take the real target from `composedPath()[0]`, so fields
  inside open shadow roots count. Nothing is read from fields the writer
  never touches.
- **Frames**: the content script runs in every frame (`all_frames`,
  `match_about_blank`, and `match_origin_as_fallback` where the browser
  supports it), so editors in iframes are fields of their own frame. The
  per-site switch uses the tab's top-level host name, which the host passes
  to each frame on connect (from the port's sender). In Part A the content
  script ran and applied fixes in the WordPress block editor's canvas frame
  and in a `srcdoc` frame, on both browsers.
- **Text map**: a text box's text is its `value`. For a `contenteditable`
  region, a walk over its nodes builds the plain text: text nodes as they
  are (no whitespace collapsing, `&nbsp;` kept), block elements and `<br>`
  as `\n`, `contenteditable="false"` islands as one U+FFFC (never
  checked), nodes with `display: none` skipped. A table from each text node
  to its start offset maps every span back to a `Range`.
- **While typing**: on `input`, the edit's range is found by comparing old
  and new text (common prefix and suffix); shown suggestions after it shift
  by the change in length, and those overlapping it are removed at once.
  The new result then replaces them (spec Story 1 scenario 4).
- **Text changed by the page** (script setting `value`, an editor
  re-rendering, collaborative edits) fires no `input`. So before every draw,
  and on each tick of the position check (and a `MutationObserver` on a
  `contenteditable` region), every shown suggestion's span is checked to
  still hold its typed text, and dropped if not; a changed text also
  schedules a new check (spec edge case).
- **Long text**: up to 2,000 characters, the whole field is one check, as in
  the playground. Longer, the paragraph around the caret is its own session
  and is checked first; a second session sweeps the other paragraphs one at
  a time while the writer is idle, sending the next only after the previous
  one's final message (`result` with no deep check pending, or
  `deep-result`). Each paragraph's offsets are shifted by its start. Shown
  sweep suggestions follow edits like any other (shifted, or dropped when an
  edit overlaps them); a sweep result that arrives after an edit to its own
  paragraph is dropped, and that paragraph is swept again.
- **Ignore** (spec Story 4) adds the typed word to that field's ignored
  set. **Always ignore** asks the background to add it to the word list, so
  one context does every read-modify-write of storage. Both travel with each
  check as M0's `ignored`, matched exactly as typed.

### Underlines (AgDR-0019)

- **`contenteditable`**: CSS Custom Highlight API. Each suggestion's `Range`
  goes into a `Highlight` named `arabiccheck`; an injected style draws
  `::highlight(arabiccheck)` as a wavy underline with a faint background, so
  it shows where a browser draws no decorations on highlights (Firefox's
  support is partial). The editor's DOM is never touched, and the browser
  keeps the marks on the right characters through scrolling, wrapping and
  zoom.
- **Text boxes**: an overlay. One closed shadow root on a host element
  attached to `<html>` holds, for each text box with suggestions, a mirror
  element whose text is transparent and whose marks are drawn on the same
  glyphs (AgDR-0026; a field in a modal `<dialog>`, in the top layer, isn't
  marked yet). The mirror copies the field's text and the computed styles
  that affect layout (font, size, letter and word spacing, padding, border,
  direction, `white-space`, and the width without the scrollbar) and its
  scroll position. `Range.getClientRects()` on the mirror gives each
  suggestion's boxes, one per line, so RTL and mixed lines come out right.
  The overlay is clipped to the visible part of the field (its rect
  intersected with its scrolling ancestors', and an input's content box,
  where it cuts its text). A `ResizeObserver`, scroll and resize listeners,
  a `requestAnimationFrame` check of the focused field's rect, and a check
  of every drawn one four times a second keep it in place. An input's
  padding box comes from its borders: Chromium gives its client metrics
  against its inner editor (AgDR-0026, Part F results).
- **Opening the card**: a click in a field is tested against its marks'
  boxes: the mirror's spans in a text box, the suggestions' `Range`s in a
  `contenteditable` (AgDR-0026). A hit opens the card under the mark without
  taking focus; the page's own handling of the click is untouched.
- **From the keyboard** (spec FR-003): a manifest command (suggested
  `Ctrl+Shift+Period`, `Command+Shift+Period` on macOS, changeable in the
  browser's shortcut settings) fires in the background, which relays it with
  `tabs.sendMessage` to the tab; the frame whose document has focus opens the
  card for the suggestion at the caret.

### The card and applying fixes (AgDR-0020)

- **The card** lives in the same shadow root. It shows the replacement, the
  kind (spelling or real-word, and the Arabic edit kind such as hamza), and
  accept, ignore and always ignore. Its direction follows the suggestion's
  text; labels come from `chrome.i18n`. Its buttons cancel `mousedown`, so
  clicking them never takes focus or the selection from the field. Opened
  from the keyboard, the card takes focus; Tab moves between its buttons,
  Escape closes it, and either way focus returns to the field.
- **Accepting**:
  1. Check that the field's text still has the typed word at the span (spec
     FR-004) and remember the whole text as `before`.
  2. Focus the field and select only the part of the span that differs
     from the replacement: the characters both share at the start and the
     end stay, so `الى` → `إلى` selects `ا` alone. Each end moves out to a
     whole grapheme cluster, so a letter is never split from its diacritics
     (`setSelectionRange` in a text box, the mapped `Range` in a
     `contenteditable`). If that part ends where the span does and the
     character right after it is a space or a no-break space in the same
     run of text (the same text node, or the next one with no element ending
     in between), the selection takes it too and the inserted text ends with
     that same character: Firefox otherwise can delete it (AgDR-0020). Across
     the end of an element the space is left alone, as taking it drops a link
     or moves the space into a bold word (AgDR-0025, Part E results).
  3. `document.execCommand("insertText", false, text)` with that part's
     replacement. The caret ends after it, as when typing.
  4. Read the field at once (`after`), then again once the editor has had
     time to re-render (two animation frames, then a task), watching for
     trusted `input` events and, in a `contenteditable`, DOM changes in
     between.
  5. The field equals `before` with only the span replaced, counting a
     space and a no-break space as the same character: done. Otherwise,
     if the writer typed in the meantime, nothing more is done: the next
     check sees the field as it is. If the field is back to `before` (the
     editor ignored or reverted the edit): "couldn't apply this here". In
     any other case the extension does **not** undo anything itself, since
     an undo could also remove the writer's own text or more than the
     inserted word: the card says the editor changed more than expected and
     asks the writer to check and undo. In both failure cases the field is
     marked unsupported for the page's lifetime (spec FR-014) and its
     underlines removed.

### Settings, popup and options

- `chrome.storage.local` holds `{ enabled, disabledHosts[], mode: "strict" |
  "relaxed", words[] }`, validated on read by one schema function. Content
  scripts read it and listen to `storage.onChanged`, so turning a site off
  removes its underlines at once (spec Story 5 scenario 1); they send `mode`
  and the word list with each check. Writes go through the background.
  Part G (AgDR-0027): a content script on a switched-off site stays loaded
  but paused (nothing read or sent, nothing drawn) and answers the popup;
  a frame learns its site from the host's `site` message before it checks;
  every write (`add-word`, `remove-word`, `set-enabled`, `set-site`) is
  applied by the background in one queue, and only `add-word` is taken from
  a content script; a word taken off the list re-checks every field. `mode`
  comes with Part H.
- **Popup**: on or off for this host name, on or off everywhere, the host's
  status, and:
  - **pages extensions can't run on**: the popup pings the active tab's
    top frame with `tabs.sendMessage` (`frameId: 0`), whose answer carries
    its host name for the site switch; no answer means the page is one
    extensions can't run on, or was open before the extension was
    installed, and the popup says so (reload the page, if it is a web page);
  - **site access** (spec Story 8 scenario 1): `permissions.contains` for all
    sites; if the browser hasn't granted it (Firefox lets the writer withhold
    or revoke it), the popup says so and offers a button that calls
    `permissions.request`.
- **Options**: the word list with remove buttons, and strict MSA / relaxed.
  Both pages are plain TypeScript and CSS, like the playground, with `dir`
  from the UI language.
- **Private windows** (spec Story 7 scenario 4): Chrome and Edge use the
  default `incognito: "spanning"`, so a private window shares the settings
  and word list once the writer allows the extension there; Firefox runs in
  private windows only when the writer allows it. Both are in the manual QA.

### Build and packaging (AgDR-0021)

- `scripts/build.ts` runs Vite once per entry: the content script as one
  classic script (content scripts can't be ES modules); the background, host,
  popup and options pages and the checker worker as ES modules. Output is not
  minified, so it can be read as built (addons.mozilla.org reviews it). No new
  runtime or dev dependency.
- `manifest.base.json` (with `default_locale`, `_locales`, `commands`, the
  content script, `host_permissions: ["<all_urls>"]`, `permissions:
  ["storage"]`) plus a per-browser patch:
  - Chrome / Edge: `background: { service_worker, type: "module" }`, the
    `offscreen` permission, `match_origin_as_fallback`, the two isolation
    keys, and a fixed `key` so an unpacked install keeps the same id (and the
    word list) across reinstalls;
  - Firefox: `background: { scripts: [...], type: "module" }`,
    `browser_specific_settings.gecko` with the add-on id,
    `strict_min_version: "140.0"` (CSS highlights) and
    `data_collection_permissions: { required: ["none"] }`.
- The extension pages' CSP is `script-src 'self' 'wasm-unsafe-eval';
  object-src 'self'`.
- The models, the packaged lock file, `onnxruntime-web`'s `.mjs` and `.wasm`
  (`ort/`) and `NOTICE` are copied into each build from the same verified
  files the playground uses (`npm run fetch-models`).
- Browser APIs go through `const api = globalThis.browser ?? chrome`, typed
  by our own declaration file that lists only the calls we use and which
  context may use them (AgDR-0021).
- The release workflow zips `dist/chrome` and `dist/firefox` and attaches
  them to the GitHub release; the owner signs the Firefox zip for
  self-distribution on addons.mozilla.org.

### Tests

- **Unit** (Vitest, as now): field selection, text maps, span ↔ range,
  shifting suggestions on edit, the settings schema, sessions, fast-before-deep
  and `close` in the handler, verified fetches, the relaxed rules, the
  manifest patch.
- **End to end** (Playwright with its `chromium` channel, which still loads
  unpacked extensions, in a persistent context): on the test page, fields are
  underlined; accept, ignore and always ignore work; accept in the formatted
  `contenteditable` keeps the bold and the link and undoes with Ctrl+Z;
  excluded fields stay untouched; no main-thread task over 50 ms while typing
  (`longtask` entries, SC-003). **SC-005**: the browser runs with a local
  recording proxy for every request, loopback included
  (`--proxy-bypass-list=<-loopback>`); the test fails on any request except
  the test page's own. This catches the offscreen document and its worker,
  which Playwright's page events don't. These tests run in CI from Part B on.
- **Manual QA** before release: Story 8 on Chrome, Edge and Firefox; the
  must-pass sites (SC-007) on Chrome and Firefox; installing with the
  network off; the 3-second start after a browser restart and after Firefox
  unloads the event page; private windows.

## Spec change (owner decision, PR #49, 2026-12-07)

**SC-004** says the installed extension is under 40 MB. The models are
31.2 MB and onnxruntime's `.mjs` and `.wasm` are 14.9 MB, so the unpacked
extension is about 46 MB. Getting under 40 MB would need a custom onnxruntime
build with only the operators our models use, which is a project of its own.
SC-004 is now **under 50 MB unpacked**, which the owner accepted on PR #49. The memory target
(300 MB) stands, measured in Part C.

## Risks

| Risk | Mitigation |
|---|---|
| A rich editor ignores or reverts `execCommand("insertText")` (Chrome fires no `beforeinput` for it) | Part A: works in Gmail and the WordPress block editor on Chrome and Firefox; the read-back still turns a failure elsewhere into an unsupported field |
| The browser changes text next to the fix (Firefox deleted a space in Gmail, and after a bold word or link whose whole text was replaced) | Part A: the selection takes a following space in the same run of text and puts it back (AgDR-0020). Part E: only the characters that differ are replaced, so a bold word or link keeps its own text node and the space after it (AgDR-0025). The read-back compares every character outside the span |
| Tabs already open when the extension is installed or updated have no content script on Chrome (Gmail needed a reload in Part A) | Part D injects the content script into every frame of open tabs on install and update, with the `scripting` permission; a copy orphaned by an update steps aside (AgDR-0024). A tab a browser won't let extensions script still needs a reload, which Part G's popup says. Firefox, with the page open before install: checked without a reload |
| Firefox draws highlights without the underline | The faint background, which Firefox does draw |
| The overlay drifts from a text box's text | The mirror copies every layout property; the test page has styled RTL fields; drift is a bug with a test |
| The page's scripts see the extension's elements | One closed shadow root on one host element; nothing added inside fields |
| `execCommand` is deprecated | Still the only edit browsers and editors treat as typing; revisit if one drops it |

## Parts

**Part A — Spike (throwaway, days 1–3).** A minimal extension that, on Chrome
and Firefox: connects through `ensure-host`; keeps Firefox's event page alive
with port messages; reports `crossOriginIsolated` in the offscreen document's
worker; applies a fix with `insertText` in Gmail and the WordPress block
editor; and injects into the block editor's canvas frame on Firefox. Results
go into these AgDRs; the code is discarded. **Done 2026-12-07**: every check
ran on both browsers; the results and the two findings (a space Firefox
deletes, tabs open before install on Chrome) are in AgDR-0018, AgDR-0020 and
the risks above.

**Part B — Skeleton, build and test page.** `apps/extension`, both
manifests, the Vite build of every entry, models, lock file, `ort/` and
NOTICE copied, CSP, `_locales`, the browser typings, the settings schema
with `enabled` / `disabledHosts`, the test page, and the extension e2e job in
CI; loads in Chrome and Firefox.

**Part C — Checker host.** Offscreen document and event page, `ensure-host`,
ports, reconnecting, keep-alive, status replay; the worker's sessions,
`close`, fast-before-deep and verified fetches; the SC-005 proxy test;
memory measured.

**Part D — Fields and text maps.** Field selection, discovery, frames and
the top-level host, text maps, shifting on edit, long text, ignore; whether
to inject into tabs already open at install.

**Part E — Card and applying fixes.** The card in Arabic and English, accept
with the read-back, ignore, always ignore through the background; e2e for
accept and undo. Opened from a plain list of suggestions until Part F draws
underlines, and by the keyboard command, moved here from Part F so the card
can be tested from the keyboard (AgDR-0025).

**Part F — Underlines.** Highlights, the overlay, clipping and following,
RTL and mixed lines, opening the card by click; the keyboard command, from
Part E, keeps working. Part E's list is removed (AgDR-0026).

**Part G — Popup and options.** Per-site and global switch, status, pages
extensions can't run on, site access, the word list. The mode control moves
to Part H with `mode` itself (AgDR-0027).

**Part H — Strict MSA or relaxed** (spec Story 6, P2, needs the owner's
relaxed list). The rules, the worker's relaxed drop, `npm run eval --
--relaxed`, and `mode` with its control on the options page (moved from
Part G, AgDR-0027).

**Part I — Release.** Both builds zipped by the release workflow, the manual
QA pass, Firefox signing by the owner. The workflow (`release.yml`) runs on a
pushed tag and drafts the release; the QA pass is recorded in
`docs/qa/m1-release.md` (AgDR-0029).

Order: A → B → C → D → E → F, with G after C, H after C once the owner's
list exists, I last. About 18 working days remain to 2026-12-31 and these
parts need about 20, so Part H is likely cut under the spec's cut line;
Part A found nothing else that threatens the schedule.
