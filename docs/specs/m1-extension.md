# Feature Specification: M1 — browser extension

**Parent issue**: #42
**Created**: 2026-12-07
**Status**: Approved (PR #48, 2026-12-07)
**Due**: 2026-12-31
**Input**: Owner decisions in Company ADR-0004 (offline-only, Arabic and
English, MIT) and on #42 (an extension for Chrome, Edge and Firefox, due
2026-12-31). M0 (#3, released as 0.1.0) supplies the checkers, the deep check
and the worker that runs them.

## Purpose

M1 brings ArabicCheck to the places people write: text boxes and rich editors
on any web page. A writer installs the extension, types Arabic or English
where they already work, and sees the same suggestions the playground gives,
underlined in place, with nothing leaving the device.

M0 asked how good offline checking is. M1 asks whether it is **pleasant and
safe to use every day**: no false alarms in real writing, no broken editors,
no slowdown, no network.

M1 adds no new checking ability. The checkers, their numbers and the rule of
precision over recall carry over unchanged; grammar rules are M2.

## User Scenarios & Testing

All "test page" steps below use the extension's own test page (FR-015).

### User Story 1 — Check Arabic where I write (Priority: P1)

A writer types Arabic in a text box on any site (a comment form, a contact
form, a `<textarea>`) and sees each word the checker would change underlined.
Clicking the word shows the suggested replacement.

**Why this priority**: Arabic is the project's reason to exist, and the plain
text box is the most common place people write.

**Independent Test**: with the extension installed and the network off, open
the test page, type `ذهبت الى المدرسه في الرياظ` in its `<textarea>`, and see
`الى`, `المدرسه` and `الرياظ` underlined, with `إلى`, `المدرسة` and `الرياض`
offered.

**Acceptance Scenarios**:

1. **Given** a focused text box, **When** I type Arabic with known errors and
   pause, **Then** each error is underlined under the right characters, in RTL
   text, within the time in SC-003.
2. **Given** an underlined word, **When** I click it (or reach it from the
   keyboard, FR-003), **Then** a small card
   shows the replacement and lets me accept, ignore or always ignore it.
3. **Given** correct Arabic, **When** I type it, **Then** nothing is
   underlined.
4. **Given** I keep typing, **When** the underlined text changes, **Then** the
   underline moves with its word or disappears; it never sits on the wrong
   characters.

### User Story 2 — Check in rich editors (Priority: P1)

The same in editors built on `contenteditable`: webmail compose boxes, blog
and CMS editors, chat boxes.

**Why this priority**: much real writing happens in these editors, and they
are where an extension most easily breaks a page.

**Independent Test**: the test page's `contenteditable` box behaves like the
`<textarea>` in Story 1. On the must-pass sites (SC-007), errors are
underlined and accepting one leaves the editor working.

**Acceptance Scenarios**:

1. **Given** a rich editor with bold, links or lists, **When** I accept a
   suggestion, **Then** only that word's characters change, and the
   formatting around them stays.
2. **Given** I accepted a suggestion, **When** I press the editor's undo,
   **Then** the word goes back to what I typed.
3. **Given** I accepted a suggestion, **When** the editor saves or sends the
   text, **Then** the saved text has the change.
4. **Given** an editor the extension doesn't support (FR-014), **Then** it
   shows nothing there and leaves the editor's text and behaviour exactly as
   without the extension.

### User Story 3 — English and mixed text (Priority: P1)

English is checked the same way, and a box that mixes Arabic and English,
line by line or inside one sentence, sends each part to its own checker, as
in the playground.

**Independent Test**: type `I got a letter form the bank and recieve it` in
the test page's text box and see `from` and `receive` offered.

**Acceptance Scenarios**:

1. **Given** English text with errors, **Then** each is underlined and its
   card says spelling or real-word.
2. **Given** an Arabic sentence with an English product name inside, **Then**
   Arabic runs go to the Arabic checker and Latin runs to the English checker,
   and underlines sit on the right characters in the mixed line.
3. **Given** code, URLs or email addresses in the text, **Then** they are not
   underlined.

### User Story 4 — Accept, ignore, always ignore (Priority: P1)

From the suggestion card I can accept the change, ignore it for now, or tell
the extension never to flag this word again.

**Why this priority**: names, dialect and jargon will be flagged sometimes;
without a way to say "this is right", every false alarm repeats forever.

**Acceptance Scenarios**:

1. **Given** a suggestion, **When** I accept it, **Then** only its span
   changes, and only if the span still holds the typed text.
2. **Given** a suggestion, **When** I ignore it, **Then** it disappears for
   that box until the page reloads.
3. **Given** a suggestion, **When** I choose "always ignore", **Then** the
   word, exactly as typed, is added to my word list and is never flagged
   again, on any site, after a browser restart too. Other spellings of it are
   still checked (ignoring `الى` doesn't ignore `إلى`).
4. **Given** my word list, **When** I open the extension's settings, **Then**
   I can see it and remove words from it.

### User Story 5 — Turn it off (Priority: P1)

From the toolbar button I can pause checking on the current site or
everywhere, and see whether it is on.

**Acceptance Scenarios**:

1. **Given** a site where I don't want checking, **When** I turn it off for
   that site (by host name, such as `mail.example.com`), **Then** underlines
   disappear from its open tabs at once, and no box on it is checked on later
   visits until I turn it back on.
2. **Given** I turn it off everywhere, **Then** no page is checked until I
   turn it back on.
3. **Given** a page the browser doesn't let extensions run on (its own
   settings, extension stores, the PDF viewer), **Then** the toolbar popup
   says checking isn't available there.

### User Story 6 — Strict MSA or relaxed (Priority: P2)

A setting chooses between **strict MSA**, which suggests every correction
the checkers make (M0's behaviour, and the default), and **relaxed**, which
leaves alone the forms on an owner-approved list of conventions and accepted
spellings.

**Why this priority**: the project rule says style conventions sit behind
this setting instead of always firing (for example final `ي` / `ى`). It is
P2 because the list needs the owner's ruling first, and it is the first thing
cut if the date is at risk.

**Acceptance Scenarios**:

1. **Given** relaxed, **When** I type a form on the relaxed list, **Then** it
   is not underlined.
2. **Given** strict MSA, **When** I type the same form, **Then** it is
   suggested as in M0.
3. **Given** the evaluation run in relaxed, **Then** an error-set mistake
   whose fix is on the relaxed list is left out of that run's mistakes (not
   counted as missed), and any change the checker makes to a listed form
   counts as a false alarm. Both settings are reported.

### User Story 7 — It really is offline and private (Priority: P1)

**Independent Test**: install the extension, turn the network off, restart
the browser, and type in the test page: checking works. Watching the network
while starting and typing shows no request from the extension.

**Acceptance Scenarios**:

1. **Given** the extension is installed, **Then** it makes no network request,
   ever: models and word lists ship inside the extension package.
2. **Given** a password field, a payment-card field, a one-time-code field, a
   read-only or disabled box, or a box that sets `spellcheck="false"`,
   **Then** the extension never sends its text to a checker.
3. **Given** my settings and word list, **Then** they are stored on this
   device only, never synced through the browser's account.
4. **Given** a private window, **Then** the extension runs there only if I
   have allowed it in the browser, and then uses the same settings and word
   list.

### User Story 8 — Install it on Chrome, Edge and Firefox (Priority: P1)

A tester can install the extension from a release build on each of the three
browsers and get the same behaviour.

**Acceptance Scenarios**:

1. **Given** the release's build for each browser, **When** I install it on
   current Chrome, Edge and Firefox, **Then** it installs with no step beyond
   the browser's own (and the developer-mode switch for an unpacked build),
   and runs on all sites. If a browser needs the writer to allow all sites
   once after installing, the toolbar popup says so and offers the button.
2. **Given** each browser, **Then** Stories 1, 3, 4 and 5 pass on the test
   page, and Story 2 passes on the must-pass sites.

### Edge Cases

- Editors that draw their own text instead of using a text box or
  `contenteditable` (Google Docs, editors on `<canvas>`): not supported
  (FR-014).
- Code editors built on `contenteditable` (CodeMirror, Monaco): left alone;
  they usually set `spellcheck="false"`, and code isn't prose.
- Boxes inside iframes, including iframes from another site: checked when the
  extension runs in that frame, and handled like boxes on the page; a frame it
  can't run in is left alone, never half-checked.
- Very long text (a 10,000-word article): the paragraph being edited is
  underlined within SC-003's time however long the text is; typing never
  stutters (SC-003).
- The page changes the text itself (autosave, collaborative editing, a
  framework re-rendering the box): suggestions that no longer match are
  dropped, never applied to the wrong characters.
- A box that scrolls, resizes or moves (sticky headers, animations, page
  zoom): underlines follow it (FR-002).
- Text with full diacritics, tatweel, Arabic-Indic digits, emoji: as in M0;
  accepting keeps the writer's own diacritics outside the corrected word.
- The browser stops the extension's background part to save memory, which
  can happen at any time: the next check starts it again within SC-003's
  restart time, and the writer never sees an error.
- The models fail to load (corrupt package): FR-016.

## Requirements

### Functional Requirements

- **FR-001**: The extension MUST check text boxes (`<textarea>`, and
  `<input>` of type `text` and `search`) and `contenteditable` editors on web
  pages, using M0's checkers, deep check and language runs unchanged.
- **FR-002**: Suggestions MUST be shown as underlines on the right characters
  in RTL, LTR and mixed text, and MUST stay on those characters when the box
  scrolls, resizes or moves and when the page is zoomed.
- **FR-003**: Each suggestion MUST open a card with its replacement, its kind,
  and accept, ignore and always-ignore. The card MUST follow the direction of
  the text it is about, and MUST be reachable and usable from the keyboard as
  well as by clicking.
- **FR-004**: Accepting MUST change only the suggestion's span, and only if
  the span still holds the typed text; in rich editors the change MUST reach
  the editor as the writer's own edit would, so the editor's undo and its
  saved text both see it.
- **FR-005**: The extension MUST NOT change any text unless the writer accepts
  a suggestion. Nothing is auto-applied in M1.
- **FR-006**: The extension MUST NOT send to a checker the text of password
  fields, payment-card fields (`autocomplete="cc-*"`), one-time-code fields
  (`autocomplete="one-time-code"`), read-only or disabled boxes, or boxes with
  `spellcheck="false"`.
- **FR-007**: Checking MUST run off the page's main thread, and the models
  MUST be loaded once for the whole browser, not once per tab.
- **FR-008**: The extension MUST make no network request. Models and word
  lists MUST ship inside the package and be verified against their recorded
  SHA-256 hashes before use.
- **FR-009**: Settings and the writer's word list MUST be stored on the device
  only (never in browser sync).
- **FR-010**: The toolbar button MUST show whether checking is on for the
  current site, MUST let the writer turn it off for the site (by host name) or
  everywhere, and MUST say when the current page is one extensions can't run
  on.
- **FR-011**: A setting MUST choose strict MSA (the default) or relaxed. The
  forms relaxed leaves alone MUST be a listed, owner-approved set in the repo,
  and the evaluation MUST report both settings, scored as in Story 6.
- **FR-012**: The extension MUST work on current Chrome, Edge and Firefox,
  from one code base, as Manifest V3.
- **FR-013**: The extension's own pages (settings, toolbar popup) and the
  suggestion card MUST be usable in Arabic and English, RTL and LTR.
- **FR-014**: The extension MUST check only fields it supports (FR-001, minus
  FR-006, minus editors the design lists as unsupported), and MUST leave every
  other field untouched: no underlines, no changes, no altered behaviour.
- **FR-015**: The repo MUST include a test page for the extension, served
  locally, with a `<textarea>`, an `<input type="text">`, a plain
  `contenteditable` box, one with bold and a link, an excluded field of each
  FR-006 kind, and the sample sentences these stories use.
- **FR-016**: If the models fail to load or fail their hash check, the toolbar
  MUST say that checking is unavailable and why, and nothing is underlined.
- **FR-017**: Every third-party model and word list in the package MUST be in
  `NOTICE`, and the package MUST include it.

### Key Entities

- **Field**: a text box or rich editor on a page that the extension checks.
- **Suggestion**: as in M0 (span, typed text, replacement, kind, confidence,
  checker), plus where it is drawn on screen.
- **Word list**: the writer's own words, exactly as typed, never to flag; on
  this device only.
- **Settings**: on or off everywhere, the host names where it is off, strict
  MSA or relaxed.
- **Relaxed list**: the owner-approved forms relaxed leaves alone.

## Success Criteria

- **SC-001**: On the clean-text sets, false alarms stay **at most 1 per 1,000
  words** per language in both strict MSA and relaxed (0.00 at 0.1.0).
  `ar-confusables` has its own limit of **at most 1 false alarm**: it has 237
  words, so one already counts as 4 per 1,000 (owner decision, 2026-12-29).
- **SC-002**: On the error sets, precision stays **at least 90%** per language
  in both settings.
- **SC-003**: Speed, on a mid-range laptop:
  - once the models are loaded, the paragraph being edited (about 100 words)
    is underlined **within 600 ms of the last keystroke** (waiting at most
    500 ms to see that the writer paused, plus a check under 100 ms, as in
    M0). The Arabic deep check runs after that and adds its suggestions when
    it finishes, as in the playground;
  - after the browser starts, or after it stopped the background part, the
    first underlines appear **within 3 seconds of the first keystroke**,
    checked by hand in the QA pass;
  - typing never stutters: while typing in the test page, the extension adds
    **no main-thread task longer than 50 ms**, measured by the automated test.
- **SC-004**: The installed (unpacked) extension is **under 50 MB**, and its
  background part uses **under 300 MB** of memory with the models loaded, as
  the browser's task manager shows. (The memory figure is a first target for
  the design to confirm. 40 MB until the design measured 31.2 MB of models and
  14.8 MB of onnxruntime `.wasm`; owner decision, PR #49, 2026-12-07.)
- **SC-005**: An automated test in Chromium shows **zero network requests**
  from the extension's own pages, its background part and its content scripts
  while starting and checking on the test page. Installing with the network
  off is checked by hand.
- **SC-006**: Automated tests on the test page cover the `<textarea>`,
  `<input>`, plain and formatted `contenteditable` cases and the excluded
  fields, in Chromium. Firefox and Edge are covered by a manual QA pass of
  Story 8 before release.
- **SC-007**: **Must-pass sites**: Gmail compose and the WordPress block
  editor, on Chrome and Firefox, as of the release date, using a test
  account set up for QA. On each, Story 2's
  scenarios 1 to 3 pass (saved text checked by sending or saving and reading
  it back). Other sites in the manual checklist may instead fall under Story
  2 scenario 4, recorded in the QA notes.

Recall is reported as in M0 and has no target.

## Priorities and cut line

Everything P1 is M1. If 2026-12-31 is at risk, these go first, in order:
Story 6 (strict MSA / relaxed), then any checklist site beyond the must-pass
ones, then Edge's manual pass (Edge runs the same build as Chrome).

If Story 6 is cut, FR-011 moves to the next milestone with it, the extension
runs strict MSA only, and SC-001 and SC-002 are measured in strict MSA alone.

## Out of Scope (later milestones)

- Publishing to the Chrome Web Store, Microsoft Edge Add-ons and Firefox
  Add-ons (a listing, screenshots, privacy page and store review). M1 ships
  installable builds with its GitHub release; store publishing follows once
  the owner decides on it.
- Editors that draw their own text (Google Docs and similar).
- Safari and mobile browsers.
- Grammar rules (M2), neural grammar models (M3), tone or rewriting.
- Auto-applying fixes without the writer accepting them.
- A full Arabic lexicon (Ayaspell / Hunspell or similar), which M0 named as
  an M1 candidate: it still waits on an owner decision on its licence, so it
  moves to a later milestone.

## Assumptions

The owner confirmed these on 2026-12-07 (PR #48).

- **Distribution**: on 2026-12-31 the extension is used by the owner and
  testers, installed from release builds: unpacked on Chrome and Edge, and on
  Firefox as an add-on signed for self-distribution. Signing needs the
  owner's Firefox Add-ons account, so the Firefox QA pass depends on it.
  Store listings are a later step.
- **No download step**: the models ship inside the package, so the extension
  is offline from the first run. The offline rule would also allow a one-time
  download from pinned, hash-checked URLs; the design records the choice in an
  AgDR.
- **Sites**: the extension asks to run on all sites, so it can check any text
  box without a click first; the browser says so when it is installed. The
  per-site switch is the way to exclude a site.
- **Manual checklist**: the must-pass sites (SC-007), plus a GitHub comment
  box and X / Twitter's post box. The design may add sites.
- **Relaxed list**: which forms relaxed leaves alone is the owner's call, made
  before Story 6 is built. The starting point is the conventions named in the
  project rules (final `ي` / `ى`). The owner's ruling that `أنتي` and `ذهبتي`
  are correct (#44, #46) already holds in both settings.
- Story issues are opened from this spec once it is approved. The design and
  AgDRs for the key choices (where the models run on each browser, how
  underlines are drawn in text boxes, how accepted fixes reach rich editors)
  come before any code.
