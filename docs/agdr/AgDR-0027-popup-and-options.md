# AgDR-0027: How Part G switches checking off, writes settings, and builds the popup and options page

**Status**: Proposed · **Date**: 2026-12-12 · **Decided by**: Claude; the owner asked for Part G after merging Part F (2026-12-12) · **Issue**: #56

## Context

The design ("Settings, popup and options") settles the shape: settings in
`storage.local`, written through the background; content scripts that
listen to `storage.onChanged`; a popup with the two switches, the host's
status, a message on pages extensions can't run on, and site access; an
options page with the word list. Part B left `enabled` and
`disabledHosts` in the schema with nothing that reads them, and Part E
added the word list's writer for content scripts only (AgDR-0025). Part G
(#56) has to settle:

- what a content script does when its site, or everything, is switched off,
  and how a frame on another origin knows its site before it checks;
- who may write which setting, and through what;
- how the popup finds the page it is about, and what it shows;
- how a removed word is flagged again;
- how the popup is tested end to end, since a test can't click the toolbar.

## Options

| Choice | Options | Picked |
|---|---|---|
| Off in a content script | Unload the content script (it can't unload itself, and must still answer the popup's ping); **keep it running but paused: every field dropped, the card closed, the underlines and the extension's element removed, nothing read or sent; on again, the focused field is checked at once and the others on their next focus or edit** | Paused |
| A frame's site | `location.ancestorOrigins` (Chromium only); **the top frame's own `location.hostname`, and in a frame the host's `site` message (Part D), asked for on the frame's first focused field; until it arrives the frame checks nothing** | Own host, then the host's |
| Before settings are read | Check with the defaults; **check nothing until `storage.local` has answered** (one read at start, a few milliseconds) | Wait |
| Who writes | Popup and options write `storage.local` themselves (two read-modify-write writers can lose each other's change); **every write is a message to the background, which applies it in one queue**: `add-word` from content scripts and extension pages, `remove-word`, `set-enabled` and `set-site` from extension pages only (the sender's URL is this extension's) | Background queue |
| Reply | Each message its own shape; **`{ changed }` for every write** (Part E's `{ added }` is renamed) | `{ changed }` |
| The page the popup is about | `tabs.query` for its URL (needs the `tabs` permission on Firefox when site access is withheld); **`tabs.query({ active, currentWindow })` for the tab's id, then a ping to its top frame (`frameId: 0`), whose pong carries the top frame's host name**; no pong means a page extensions can't run on, or one open since before the extension | Ping with host |
| Status | **The host's `status` reply (Part C)**: each language ready, loading, or failed with the worker's reason; no reply means nothing has started yet | Host status |
| Site access | **`permissions.contains({ origins: ["<all_urls>"] })`; when withheld, a message and a button that calls `permissions.request` first thing in the click** (Firefox requires the request inside the gesture) | As designed |
| A removed word | Wait for the next edit; **re-check every field at once: its stretches count as unchecked, so a long text's sweep goes over it again** | Re-check |
| The mode control | **Not in Part G**: `mode` and its control come with Part H's relaxed rules, as the issue allows ("shown only if Part H ships") | Part H |
| Testing the popup end to end | A test-only query parameter naming the tab; **the real popup, opened from the service worker with `action.openPopup()` (Chrome 127+), on the test page's window**; the rest in unit tests of a pure view model | `openPopup()` |

## Decision

1. **Settings** stay `{ enabled, disabledHosts, words }`, read and
   validated by `parseSettings`. Pure helpers build each change
   (`addWord`, `removeWord`, `withSite`) and return nothing when nothing
   would change. Nothing goes to `storage.sync`; the typings don't declare
   it.
2. **The background's settings writer** (`background/settings.ts`, replacing
   Part E's `words.ts`) takes the four writes in one queue and answers
   `{ changed }`.
3. **The content script** reads all settings at start and on every change.
   Checking is on when settings are read, the site is known and
   `isCheckedOn(settings, site)`. Turning off pauses it as above; turning on
   resumes it. A removed word re-checks every field.
4. **The popup** shows, top to bottom: the page's state (checked, off here,
   off everywhere; or, when its content script didn't answer, no site access
   if the browser withholds it, else can't run here), a switch for this site
   (by host name, absent on a page without one), a switch for everywhere,
   each language's status, a link to the word list, and the privacy line.
   Its text comes from a pure view model (`popup-model.ts`); `popup.ts`
   only gathers the facts and draws.
5. **The options page** holds the word list: a field and an Add button, the
   words newest first with a Remove button each, the count, and a message
   when a word can't be added. It follows `storage.onChanged`, so a word
   added from a card shows at once.
6. Both pages take `lang` and `dir` from the messages the browser picked
   (Part B), and use logical CSS properties only.

## Part G results (2026-12-13)

- **Chromium** (Playwright 1.65's `chromium`, the e2e suite): the real
  popup, opened by `action.openPopup()` and driven over the DevTools
  protocol (Playwright doesn't list a popup as a page), switches a site off
  and everywhere off across two tabs; the marks and the extension's element
  go at once, the host receives no check while typing there, and switching
  on checks the focused field again. On `chrome://version` the popup says
  the extension can't run there. A model file with a changed hash makes the
  popup say "English: couldn't load", with the reason. A word added on the
  options page is no longer marked, and is marked again when removed.
  `storage.sync` stays empty. The popup and options page are in Arabic,
  right to left, with an Arabic UI.
- **Firefox 162** (headless, over WebDriver BiDi): the top frame's pong
  carries `127.0.0.1`; `permissions.contains` for all sites is true; the
  site switch removes the marks at once, no check is sent while typing, and
  switching on marks again; the `srcdoc` frame learns its site from the host
  and is marked, and switching everything off clears it too; adding and
  removing a word hides and brings back its mark; `storage.sync` is empty.

## Review fixes

Claude's code-reviewer agent found nothing blocking; four of its low points
are fixed:

- A frame whose field had focus before the settings were read, or while
  everything was off, now asks for its site when checking can start,
  without waiting for the field to be focused again.
- The host sends no `site` when the browser doesn't show it the tab's URL
  (site access withheld for that tab), so a frame there stays paused
  instead of being checked on a site that may be switched off.
- A settings change heard before the content script's first read answers is
  laid over that read, and a failed read on a live copy is logged.
- A check already in flight when a word leaves the list no longer counts as
  checking its stretch, so a long text's sweep goes over that paragraph
  again.

Two stay as they are: a check posted just before the pause can still reach
the host (on the device, and its answer is dropped), and whether Chrome's
`permissions.request` re-grants all sites after the writer withheld them is
left to the manual QA (Part I), since a test can't withhold site access.

## Left for later

- **`mode`** (strict MSA / relaxed) and its control on the options page:
  Part H, with the relaxed rules.
- **Access to some sites only** (Chrome's "on specific sites"): a page
  whose content script answers is shown as usual, with its switch, and the
  button for all sites stays; asking for this one site alone would need the
  tab's URL.
- **A popup opened before anything checked** says the checkers start with
  the first check and doesn't update until it is opened again.
- **Private windows** are in the manual QA before release (Part I).

## Later fix (#70, 2026-12-13)

Waiting for the settings (and, in a frame, for the site) left a gap: a box
focused and left before then wasn't checked until it got focus again, and
the e2e suite was flaky because of it. The content script now remembers the
elements that got focus while it waited, and checks them once the settings
and site are known and checking is on; when checking is off they are
forgotten. A frame asks for its site for those elements too, not only for
the one with focus; and nothing is remembered while checking is switched
off everywhere. The e2e helper that focuses boxes quickly also waits until the
page's content script answers a ping, since `page.goto` can return before
the content script runs.
