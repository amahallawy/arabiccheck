# M1 release QA (0.2.0)

The manual QA pass for the first release of the browser extension (#58,
spec Story 8 and SC-003, SC-004, SC-005, SC-007; design, Tests;
[AgDR-0029](../agdr/AgDR-0029-release.md)). Each row is filled in with the
date, the browser and its version, the result (**pass**, **fail** or
**n/a**) and a note. A failure gets an issue before the release goes out.

Run it on a build from `main` (`npm run fetch-models && npm run build`, then
load `apps/extension/dist/chrome` or `dist/firefox`), and check the
release's own files in section A once the tag has made the draft release.
The figures marked *measured* come from `npm run measure -w
@arabiccheck/extension`.

Who does what: rows that need a signed-in account (Gmail, WordPress), Edge,
private windows and Firefox signing are the owner's; the rest can be run by
Claude in Playwright's Chromium or Firefox over WebDriver BiDi, and are
marked so.

## A. Release files (after the tag)

Made by `.github/workflows/release.yml` from the tag on the release PR's
merged commit; see section G.

| Check | Chrome | Edge | Firefox | Note |
|---|---|---|---|---|
| The draft release has `arabiccheck-chrome-0.2.0.zip`, `arabiccheck-firefox-0.2.0.zip` and `SHA256SUMS`, and the checksums match | | — | | |
| The Chrome zip, unzipped, loads unpacked (developer mode) with no error | | | — | |
| The Firefox zip signs on addons.mozilla.org (unlisted, self-distribution) | — | — | | owner |
| The signed `.xpi` installs from the file and runs | — | — | | owner |

## B. Story 8: install and the test page

On each browser, from the build: install, then on the test page
(`npm run test-page -w @arabiccheck/extension`, http://127.0.0.1:4180).

| Check | Chrome | Edge | Firefox | Note |
|---|---|---|---|---|
| Installs with no step beyond the browser's own (and developer mode for unpacked) | | | | |
| Runs on all sites; if the browser asks to allow all sites once, the popup says so and its button works | | | | |
| If site access was taken away in the browser's settings, "Allow on all sites" in the popup gives it back (left open in Part G) | | | | |
| Story 1: Arabic in the textarea, input and search box is underlined; the card opens by click and by Ctrl+Shift+. | | | | |
| Story 1 and Story 2 on the test page's rich text boxes (plain and formatted `contenteditable`, the long text, the box in a frame): underlined; accept keeps the bold and the link; Ctrl+Z undoes | | | | |
| Story 3: English and mixed lines are underlined in the right places | | | | |
| Story 4: accept (and Ctrl+Z), ignore, always ignore | | | | |
| Story 5: the popup's site and everywhere switches remove the underlines at once and checking resumes | | | | |
| Story 6: relaxed on the options page leaves `الى` and `المدرسه` alone and keeps `الرياظ`; strict marks them again | | | | |
| The popup on a browser page says the extension can't run there | | | | |

The Chromium e2e suite covers every row of this table but the first three
on each commit (SC-006); this pass is for Edge and Firefox and the real
install.

## C. Must-pass sites (SC-007)

With a test account set up for QA. Story 2 scenarios 1 to 3: underlines,
accept keeps the formatting (bold, a link, a list), undo restores the word,
and the saved text has the change when read back.

| Check | Chrome | Firefox | Note |
|---|---|---|---|
| Gmail compose: underlines in the body, Arabic and English | | | |
| Gmail compose: accept next to bold and a link keeps them; Ctrl+Z undoes | | | |
| Gmail compose: the sent message, read back, has the accepted word | | | |
| WordPress block editor: underlines in a paragraph block | | | |
| WordPress block editor: accept keeps bold and a link; Ctrl+Z undoes | | | |
| WordPress block editor: the saved post, reloaded, has the accepted word | | | |
| A GitHub comment box and X's post box (the manual checklist; Story 2 scenario 4 allowed) | | | |

## D. Offline and private (Story 7, SC-005)

| Check | Chrome | Edge | Firefox | Note |
|---|---|---|---|---|
| Installed with the network off, the test page is checked | | | | |
| SC-005: no request leaves the browser while starting and checking | pass | | | Chromium, e2e on every commit (recording proxy) |
| Private window: with the extension allowed there, the test page is checked and the word list is the same one | | | | owner |

## E. Speed after a start (SC-003)

The first underlines within 3 seconds of the first keystroke.

| Check | Chrome | Edge | Firefox | Note |
|---|---|---|---|---|
| After the browser starts, with the extension installed | measured: 1,097 / 872 / 860 ms | | | Playwright's Chromium, Windows, main at 2b849b1, from focusing the box (before the first keystroke) |
| After the background part stopped (Chrome: the checker host closed; Firefox: the event page unloaded after 30 s idle) | measured: 838 / 789 / 802 ms | | | as above |
| No main-thread task over 50 ms while typing | pass | | | Chromium, e2e on every commit |

## F. Size and memory (SC-004)

| Check | Result | Note |
|---|---|---|
| Unpacked size under 50 MB | measured: 46.5 MB (Chrome and Firefox builds) | main at 2b849b1 |
| The background part under 300 MB with both languages and the deep check loaded, as the browser's task manager shows | measured: 297 / 297 / 307 MB private memory, at the target and once over it; **accepted by the owner for 0.2.0 (2026-12-13)** | Playwright's Chromium, Windows, main at 2b849b1: the extension process holding the checker host, after checking every field on the test page (the long text and the deep check included), read from Windows' process counters as in Part C, which read 264 MB with fewer fields (AgDR-0023). The 300 MB target stays for later releases; read again in the task manager on the release build |

## G. The release

| Check | Result | Note |
|---|---|---|
| Release PR merged: version bumped in `package.json`, `## [Unreleased]` renamed to `## [0.2.0] — date`, this checklist filled in | | |
| CI passed on the merged commit, then the tag `v0.2.0` pushed (with the owner's OK) | | |
| The release workflow's run drafted the release (section A) | | link to the run |
| The signed Firefox `.xpi` attached and the release published | | owner |
