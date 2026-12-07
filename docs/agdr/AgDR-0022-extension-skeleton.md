# AgDR-0022: How Part B lays out, builds and tests the extension skeleton

**Status**: Proposed · **Date**: 2026-12-07 · **Decided by**: Claude; the owner asked for Part B (2026-12-07) · **Issue**: #51

## Context

AgDR-0021 settled the big choices: Vite with one build per entry, one base
manifest with a per-browser patch, our own browser typings, models copied
from the verified `fetch-models` output, no new dependency. Part B (#51)
turns that into files and has to settle the smaller choices it left open: how
the build calls Vite, which file each entry is, the ids that stay fixed, the
oldest browsers we accept, how the test page is served and how CI loads the
extension.

## Options

| Choice | Options | Picked |
|---|---|---|
| Calling Vite | A `vite.config.ts` per entry; **Vite's `build()` from `scripts/build.ts`, one call per entry and browser, with the config written there** | `build()` calls |
| Firefox's event page | Two background scripts (`background.js`, `host.js`) in one global scope; **one entry (`background/firefox.ts`) that imports the background and the host, built as one bundle** | One entry |
| Checker worker | Emitted by the host's `new Worker(new URL(...))`; **its own entry, `checker-worker.js`, so both hosts load the same file by `runtime.getURL`** | Own entry |
| Packaged models | Copied as they are; **each file's SHA-256 checked against `models.lock.json` while copying, the build failing on a mismatch** | Checked |
| Size | Measured by hand; **the build adds up each folder and fails at 50,000,000 bytes or more (SC-004)** | Build fails |
| Chrome / Edge id | Whatever id an unpacked install gets; **a fixed `key`: a public key made for this, whose private key was never kept, giving id `jaiodmfgbehlcljnjcgijedmljenpdaa`** | Fixed key |
| Firefox add-on id | A GUID; **`arabiccheck@amahallawy.github.io`** (an id can't change once addons.mozilla.org signs it; the owner confirmed it on 2026-12-07) | Email-style id |
| Oldest Chrome / Edge | None; **`minimum_chrome_version: "120"`** (`runtime.getContexts` is in 116, `match_origin_as_fallback` in 119) | 120 |
| Fallback UI language | Arabic; **English (`default_locale: "en"`)**, for writers whose browser is in neither language | English |
| Test page server | Vite's preview; **a small Node static server in `scripts/lib/static-server.ts`, used by the e2e tests and by `npm run test-page`** | Node server |
| Extension e2e in CI | A separate job; **a second Playwright config run by the same `npm run test:e2e` step, so the required `Typecheck, test, build` check covers it** | Same job |

## Decision

- `apps/extension/scripts/build.ts` calls Vite's `build()` per entry and per
  browser into `dist/chrome` and `dist/firefox`, unminified, without
  `publicDir`, with the playground's resolve conditions (the runtime build
  that loads `ort/` from `wasmPaths`). Pages (`popup`, `options`, Chrome's
  `host`) are HTML entries; `background.js` and `checker-worker.js` are ES
  modules; `content.js` is one classic script (IIFE).
- Chrome / Edge's `background.js` is `src/background/background.ts`.
  Firefox's is `src/background/firefox.ts`, which imports that file and
  `src/host/host.ts`, the same host code Chrome's offscreen page runs.
- The build then copies `models/` (checking every file against the lock),
  `models.lock.json` as `models/lock.json`, `ort/`, `_locales/` and `NOTICE`,
  writes `manifest.json` from `manifest.base.json` and the tested patch in
  `scripts/lib/manifest.ts`, prints each folder's size, and fails if one is
  50,000,000 bytes or more. It also fails if a file the manifest, an entry
  or a built page names is missing from the folder: the only check of the
  Firefox package that runs in CI.
- The fixed ids and the oldest browser versions above live in
  `scripts/lib/manifest.ts`.
- The test page is plain HTML and CSS in `apps/extension/test-page/`, served
  on `127.0.0.1` by `scripts/lib/static-server.ts`.
- `apps/extension/playwright.config.ts` loads `dist/chrome` with Playwright's
  `chromium` channel in a persistent context. `npm run test:e2e` runs the
  playground's tests and then the extension's.

## Consequences

- No new dependency: the extension workspace names `vite` 8.3.8 and
  `onnxruntime-web` 1.31.1, both already in the lock file.
- A model that differs from the lock can't reach a package, and a package
  that outgrows SC-004 fails the build rather than the release.
- Chrome's `key` gives every unpacked install the same id, so settings and
  the word list survive a reinstall. If the extension later goes to the
  Chrome Web Store, the store assigns its own key and the manifest patch
  drops this one for that build.
- Firefox is not loaded in CI (Playwright's Firefox can't install add-ons);
  it is checked by hand, and by WebDriver BiDi locally, as in Part A.
