# AgDR-0021: The extension is built with Vite from one source into a Chrome / Edge build and a Firefox build, with its own browser API typings

**Status**: Proposed · **Date**: 2026-12-07 · **Decided by**: Claude; the owner asked for the design (2026-12-07) · **Issue**: #42

## Context

M1 must work on Chrome, Edge and Firefox from one code base, as Manifest V3
(spec FR-012), make no network request with every model in the package
(FR-008), and ship `NOTICE` (FR-017). The repo already builds the playground
with Vite 8 and fetches and verifies the models with `npm run fetch-models`
(AgDR-0003, AgDR-0005). The manifests differ by browser: Chrome and Edge use
a background service worker and `chrome.offscreen`; Firefox uses an event
page and needs `browser_specific_settings.gecko`. Content scripts can't be ES
modules. Firefox supports the `chrome` namespace with promises in Manifest
V3, and `browser` everywhere.

## Options

| Choice | Options | Picked |
|---|---|---|
| Bundler | An extension framework (WXT, Plasmo, CRXJS: new dependencies and their conventions); **Vite, already in the repo, one build per entry** | Vite |
| Manifests | Two hand-kept files; **one base file plus a per-browser patch applied by the build** | Base + patch |
| Browser APIs | `webextension-polyfill` (new dependency); `@types/chrome` (new dev dependency, covering far more than both browsers share); **`globalThis.browser ?? chrome`, typed by our own small declaration file** | Own typings |
| Models in the package | Download on first run from pinned URLs; **copied from the verified `fetch-models` output at build** | Copied |
| Packaging | `web-ext` for Firefox (new dev dependency; signing needs the owner's API keys in CI); **zip both builds in the release workflow; the owner signs the Firefox zip on addons.mozilla.org** | Zip + manual signing |

## Decision

- `apps/extension/scripts/build.ts` runs Vite once per entry: the content
  script as one classic script; background, host, popup, options and the
  checker worker as ES modules (`background.type: "module"` in both
  manifests). Output is not minified, so addons.mozilla.org's reviewers can
  read it as built. It then copies `models/`, the packaged lock file, `ort/`
  (onnxruntime's `.mjs` and `.wasm`), `_locales/` and `NOTICE`, and writes
  `dist/chrome/manifest.json` and `dist/firefox/manifest.json` from
  `manifest.base.json` and a unit-tested patch function.
- The Chrome / Edge manifest has a fixed `key`, so an unpacked install keeps
  the same id, and with it the settings and word list, across reinstalls.
  The Firefox manifest has a fixed add-on id, `strict_min_version: "140.0"`
  and `data_collection_permissions: { required: ["none"] }`.
- The extension pages' CSP is `script-src 'self' 'wasm-unsafe-eval';
  object-src 'self'`.
- `src/shared/browser.d.ts` declares only the calls the extension uses, each
  with the contexts allowed to call it:
  - **any context**: `runtime` ports, messages and `getURL`;
  - **background**: `offscreen` (Chrome / Edge only), `runtime.getContexts`,
    `commands.onCommand`, `tabs.sendMessage`;
  - **background, popup, options and content scripts**: `storage.local` and
    `storage.onChanged`, `i18n`;
  - **popup**: `tabs.query`, `tabs.sendMessage`, `permissions.contains`,
    `permissions.request`.

  The offscreen document uses only `runtime`. A call outside this file is
  added there first, after checking both browsers support it in that context.
- No new runtime or dev dependency.
- The release workflow zips both builds and attaches them to the GitHub
  release. The owner signs the Firefox zip for self-distribution on
  addons.mozilla.org (spec Assumptions).

## Consequences

- The extension is built and tested with the tools already in CI.
- The typings are ours to maintain, a few dozen lines, and they document
  exactly which browser APIs the extension depends on, and where.
- The unpacked extension is about 46 MB (31.2 MB of models, 14.9 MB of
  onnxruntime); the design changes SC-004 to 50 MB for the owner to accept.
- Firefox signing is a manual step for the owner at each release until
  store publishing is decided.
