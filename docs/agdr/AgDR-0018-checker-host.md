# AgDR-0018: The checkers run once per browser, in an offscreen document on Chrome and Edge and in the event page on Firefox

**Status**: Proposed · **Date**: 2026-12-07 · **Decided by**: Claude; the owner asked for the design (2026-12-07) · **Issue**: #42

## Context

The M1 spec asks for checking off the page's main thread, with the models
loaded once for the whole browser, not once per tab (FR-007, SC-004's 300 MB
memory target). The first underlines must appear within 3 seconds of the
first keystroke after the browser starts or stops the extension's background
part (SC-003), and a check of the paragraph being edited within 600 ms of the
last keystroke. Manifest V3 gives each browser a different background:

- **Chrome and Edge** run the background as a service worker. It stops after
  about 30 seconds without events and can't start a Web Worker. An offscreen
  document (`chrome.offscreen`, reason `WORKERS`) is a hidden extension page
  that can start workers and isn't stopped with the service worker, but it
  can use only `chrome.runtime`: no storage, no tabs.
- **Firefox** has no offscreen documents. Its background is an event page: a
  hidden page with a DOM that can start workers, and unloads after about 30
  seconds without extension events. Reports differ on whether an open port
  alone keeps it alive; messages on the port are reported to.

M0's measured load time for both checkers is under a second (608 ms Arabic,
884 ms English, from the disk cache). One worker serves every tab, so the
worker's queue, which today lets a newer check cancel the deep check of an
older one, has to tell tabs and fields apart.

## Options

| Option | Models loaded | Fit |
|---|---|---|
| **A. One host per browser: the offscreen document on Chrome / Edge, the event page on Firefox, each running M0's module worker** | Once | Meets FR-007; two small background entry points around one shared host |
| B. A worker per tab, started from an extension iframe injected into each page | Once per tab | Breaks FR-007 and the memory target; the iframe is visible to the page |
| C. Run the checkers in the Chrome service worker | Lost every 30 s idle | Can't start a worker or use onnxruntime's threads; reloading on every pause breaks SC-003 |
| D. Run the checkers in the content script | Once per frame | The page's CSP can block WebAssembly; the page's main thread does the work |

| Connecting to the Chrome host | Problem | Picked |
|---|---|---|
| Content script `connect`s; the service worker opens the document on that connection | The first port stays attached to the service worker, and every later port reaches it too: it would receive every check's text | No |
| **Content script asks `ensure-host` by message; the service worker answers once the document exists; then the content script connects** | The service worker has no `onConnect` and sees no text | Yes |

| Firefox unloading | Effect | Picked |
|---|---|---|
| Let it unload; reload on the next check | About a second after every 30 s pause while writing | No |
| An alarm every 20 s, always | Models stay in memory when nobody writes | No |
| **Keep-alive port messages only while a supported field in a visible tab has focus** | Loaded while someone writes, released when nobody does | Yes |

## Decision

- **Option A**, connected by `ensure-host` then `runtime.connect`, with
  `runtime.getContexts` guarding against a second offscreen document and one
  creation in flight at a time. Content scripts connect only when a
  supported field first gets focus; the host loads the models on the first
  check, never on start.
- **The host never reads storage**: the mode and the word list come with
  each check, so the same host code runs in the offscreen document and the
  event page.
- **Sessions**: the host stamps each check with a session made of the port's
  id and the field's id, and a second, background session when a field's
  long text is swept. The worker judges stale versions per session and
  serves foreground fast checks, then foreground deep checks, then
  background work only when no foreground work waits. A running deep check
  is abandoned when a foreground fast check arrives and returns to the head
  of the deep queue. A `close` message, sent when a port disconnects, drops
  that port's sessions. A check without a session is the
  playground's single session, unchanged.
- **Reconnecting**: on disconnect the content script forgets pending checks,
  and on the next input or focus runs `ensure-host`, reconnects and re-sends
  the field's text. The host replays each language's last status to every
  new port.
- **Firefox keep-alive**: while a supported field in a visible tab has focus,
  its content script posts `{ type: "keep-alive" }` every 20 seconds.
  Part A (the spike) confirmed this resets the idle timer, so the
  `runtime.sendMessage` fallback isn't needed.
- **Threads**: the Chrome / Edge manifest asks for cross-origin isolation
  (`cross_origin_embedder_policy: { value: "require-corp" }`,
  `cross_origin_opener_policy: { value: "same-origin" }`), so onnxruntime
  can use threads (AgDR-0011); Part A confirmed the offscreen document and
  its worker are `crossOriginIsolated`. Firefox doesn't support those keys
  and runs on one thread, with the same scores.
- **Integrity**: tinyfix and tinyfix-ar call the global `fetch` and take no
  fetch option, so the worker replaces `globalThis.fetch` before any checker
  loads. For model files it checks the SHA-256 against the packaged lock file
  and passes on those same bytes; other extension files (`ort/`) pass through;
  any URL outside the extension's own origin is refused. A mismatch is that
  language's load error (the deep check's files only turn off the deep
  check).
- **Who answers what** on Chrome / Edge: `runtime.sendMessage` reaches both
  the service worker and the offscreen document, so the service worker
  answers only `ensure-host` and the host only `status`.

## Part A results (2026-12-07, #50)

The throwaway spike checked the decision on Chrome and Firefox 161, on a
test page, the WordPress block editor (WordPress Playground) and Gmail's
compose box.

- **`ensure-host` then `connect`** works on both. On Chrome two tabs shared
  one offscreen document.
- **Threads**: on Chrome the offscreen document and its worker are
  `crossOriginIsolated`, with `SharedArrayBuffer` and shared WebAssembly
  memory, so onnxruntime can use threads. On Firefox both are missing, as
  expected: one thread.
- **Firefox keep-alive**: with a port message every 20 seconds the event page
  stayed loaded for the whole 75-second test, with no restart. With the
  messages off, the port closed 30 seconds after the last one. In Gmail it
  closed 30 seconds after the field lost focus, as designed. Reconnecting is
  therefore an everyday path on Firefox, not an edge case.
- **Firefox background scripts share one global scope**: the event page's
  scripts are classic scripts, so two files declaring the same top-level
  name stop the second one from loading. Part B builds the event page as one
  bundle.

## Consequences

- Two thin background entry points and one shared host, tested once.
- Chrome keeps the models loaded while the browser runs; Firefox loads them
  when someone writes and frees them about 30 seconds after the last focused
  field loses focus.
- The worker protocol grows `session`, `mode` and `close`, all optional; the
  playground is unaffected.
- On Firefox a 100-word fast check takes about 110 ms on one thread, and
  deep checks, which wait behind fast ones, take longer; both stay inside
  SC-003's targets for the field being edited.
