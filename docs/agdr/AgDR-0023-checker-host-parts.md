# AgDR-0023: How Part C builds the checker host, the worker's sessions and the verified fetches

**Status**: Proposed · **Date**: 2026-12-07 · **Decided by**: Claude; the owner asked for Part C after merging Part B (2026-12-07) · **Issue**: #52

## Context

AgDR-0018 settled where the checkers run (one host per browser: the
offscreen document on Chrome and Edge, the event page on Firefox), how a
content script reaches it (`ensure-host`, then a port), the worker's
sessions and queue order, and that model files are checked against the
packaged lock file. Part C (#52) turns that into code and has to settle the
smaller choices it left open: the shape of the new messages, how a broken
deep-check file is reported, where the fetch check is installed, how much of
the content script lands before Part D, and how CI proves SC-005.

## Options

| Choice | Options | Picked |
|---|---|---|
| Ending a session | `close` with a list of sessions; `close` for every session that starts with a port's id; **one `close { session }` per session the port used** | One per session |
| Background checks | The worker guesses from the session's name; **an explicit optional `background: true` on `check`, set by the host** | Explicit flag |
| A broken deep-check file (FR-016) | Every deep check fails and says so in `deep-result`; **the checker exposes `deepReady`, and the worker reports `load-error` with `part: "deep"` once and stops asking for deep checks in that language** | `deepReady` + `part` |
| Queue | Keep the one promise chain; **four queues (foreground fast, foreground deep, background fast, background deep) and one loop that takes the first live job** | Four queues |
| An interrupted deep check | Start over later at the back; **back to the head of its deep queue, while its session is still current** | Head of queue |
| Where `fetch` is replaced | Inside `packages/worker/src/worker.ts` for every page; **a function in `packages/worker` (`installVerifiedFetch`), called by the extension's own worker entry before the worker starts; the playground is unchanged** | Extension entry |
| Reading the lock in the worker | Passed in `init`; **fetched once, on the first model file, from `models/lock.json` in the package** | Fetched once |
| Extension URLs | Compare `URL.origin` (it is `"null"` for `chrome-extension:` in some engines); **compare against the package's root URL as a prefix** | Prefix |
| Content script in Part C | Only the host client, with no field; **the host client plus a minimal field hook (focus, input, 250 ms debounce, FR-006 exclusions), which Part D replaces with field discovery and text maps** | Minimal hook |
| SC-005 in CI | Playwright's request events (miss the offscreen document and its worker); **a small recording proxy in the e2e fixtures (Node `http`, no dependency), Chromium started with `--proxy-server` and `--proxy-bypass-list=<-loopback>`** | Recording proxy |
| Network from extension pages | The worker's fetch check alone; **the fetch check, plus `connect-src 'self'` in the extension pages' CSP, so the browser itself refuses XHR, WebSocket, EventSource and beacons to anywhere else** | Both |
| A changed model file in e2e | Unit tests only; **unit tests, plus an e2e copy of `dist/chrome` with one byte changed in an English file and in the Arabic known-words list** | Both |

## Decision

- **Protocol** (`packages/worker/src/protocol.ts`), every addition optional
  so the playground is unchanged: `check` gains `session` and `background`;
  a new `close { session }` drops that session's queued work and its latest
  version; `result` and `deep-result` echo `session`; `load-error` gains
  `part: "deep"` for a deep check's files.
- **`Checker.deepReady`** (`packages/core`): a promise that settles when the
  deep check's files have loaded and rejects with the reason when they
  can't. `checker-ar` sets it from the deep model it already loads alongside
  the fast check.
- **Handler**: the latest version per session (`""` without one), four
  queues served in the order AgDR-0018 gives, a running deep check
  abandoned when foreground work waits (a foreground deep check yields only
  to a foreground fast check) and requeued at the head while its session is
  current. `handle()` still resolves when the work a message started has
  finished.
- **Verified fetch** (`packages/worker/src/verified-fetch.ts`): files under
  the package's `models/` must be in `models/lock.json` with the same size
  and SHA-256, and are returned as a new `Response` of the checked bytes;
  the lock itself and the rest of the package (`ort/`) pass through; any
  other URL is refused. The error reads "couldn't load *file* from *set*: …",
  so the worker's `load-error` names the file as M0's do.
- **Host** (`apps/extension/src/host/hub.ts`, wired by `host.ts`): accepts
  ports named `check`, starts the worker and sends `init` on the first check,
  stamps `session = <port>/<field>` (`#sweep` added for background checks),
  sends results back with the field instead of the session, keeps each
  language's last status (and its deep part's) and replays them to new
  ports, sends `close` for a port's sessions when it disconnects, and
  answers the popup's `status`. A worker that fails is reported as a
  `load-error` for both languages and started again on the next check.
- **Chrome's service worker** answers `ensure-host` by creating
  `host/host.html` (reason `WORKERS`) when `runtime.getContexts` finds none,
  one creation at a time. **Firefox's event page** answers it at once.
- **Content script**: `content/host-client.ts` connects on the first focus of
  a supported field, reconnects after a disconnect on the next input or
  focus, re-sending the field's text, and posts `keep-alive` every 20 s
  while a supported field in a visible tab has focus. The field hook is
  deliberately small; Parts E and F use the answers it receives.
- **CSP**: `extension_pages` becomes `script-src 'self' 'wasm-unsafe-eval';
  object-src 'self'; connect-src 'self'`. It covers the offscreen host, its
  worker and Firefox's event page, so the offline rule doesn't rest on the
  fetch replacement alone.
- **Entries**: Chrome / Edge's `background.js` is now built from
  `src/background/chrome.ts`, which imports the shared `background.ts` and
  adds the offscreen `ensure-host`; Firefox's `firefox.ts` imports the same
  `background.ts` and the host. Firefox never reaches the offscreen code, even
  if it gains an `offscreen` API (AgDR-0022 named `background.ts` as Chrome's
  entry).
- **SC-005's browser flags**: Chromium asks `content-autofill.googleapis.com`
  about a page's form fields when one gets focus, with or without the
  extension. The recorded run turns that off with
  `--disable-features=AutofillServerCommunication`; Chromium keeps only the
  last `--disable-features`, so the fixture repeats Playwright 1.65.0's own
  list with it, to be compared when Playwright is upgraded. On Linux (CI)
  Chromium also downloads its Hunspell spell-check dictionary
  (`redirector.gvt1.com/edgedl/chrome/dict/en-us-10-2.bdic`), with or
  without the extension; Windows and macOS use the system's spell-checker.
  Turning spell-checking off doesn't stop it: the download follows the
  dictionary list, and Chromium fills an empty list from its older
  one-dictionary pref, which defaults to the UI language. So the recorded
  run's profile empties both (`spellcheck.dictionaries: []` and
  `spellcheck.dictionary: ""`), checked in Playwright's Linux image
  (`mcr.microsoft.com/playwright:v1.65.0-noble`) with a net-log.

## Results (2026-12-07)

- **Chrome** (Playwright's Chromium, Windows): two pages share one offscreen
  host and one worker; each language reports ready once; each field gets its
  own latest answer. A copy of the package with one byte changed in
  `en/words.txt` and `ar-known/known-words.txt` reports English and the
  Arabic deep check as unavailable, naming each file, while Arabic's fast
  check still answers. With every request through the recording proxy,
  typing on the test page makes no request but the test page's own.
- **Memory** (SC-004, target under 300 MB): with both languages and the
  Arabic deep check loaded, after fast and deep checks, the extension process
  that holds the offscreen host and its worker uses 264 MB of private memory
  (what Chrome's task manager shows as its memory footprint on Windows) and a
  293 MB working set; the service worker's process adds 22 MB. Read from
  Windows' process counters while Chromium ran the extension.
- **Firefox 161** (WebDriver BiDi, headless): typing on the test page
  starts the event-page host (Arabic loaded in 490 ms, English in 836 ms);
  a port gets the fast and then the deep answer; no errors logged.
- **Eval**: the same table as `main`, 0 false alarms per 1,000 words on
  every set.

## Consequences

- No new dependency: the proxy and the hashing use Node's `http` and
  WebCrypto.
- The playground still runs one session with the same results; its status
  line shows a broken deep-check file as "deep check unavailable" rather
  than as Arabic failing.
- A model file that differs from the lock can't reach the checkers even if
  the installed package is changed after the build.
- SC-005 is checked on every CI run for Chrome. Firefox is checked by hand
  and by WebDriver BiDi locally (AgDR-0022).
