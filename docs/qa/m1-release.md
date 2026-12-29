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

The owner's rows, dated 2026-12-29, are the owner's report ("All passed") on a
0.2.0 build of this branch (6311987), on Windows. The versions are the ones
installed that day: Chrome 159, Edge 159 and Firefox 162. "Not tested" marks an
Edge cell that pass didn't cover; Edge loads the same build as Chrome.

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
| Installs with no step beyond the browser's own (and developer mode for unpacked) | 2026-12-13, Chromium 158: **pass**, unpacked | 2026-12-29: **pass**, unpacked (installed for the test-page checks) | 2026-12-13, Firefox 162: **pass**, as a temporary add-on from `dist/firefox` | The signed `.xpi` install is section A |
| Runs on all sites; if the browser asks to allow all sites once, the popup says so and its button works | **pass**: access granted at install, no button | not tested | **pass**: access granted at install, no button | Both popups read "Checking on 127.0.0.1." |
| If site access was taken away in the browser's settings, "Allow on all sites" in the popup gives it back (left open in Part G) | partly: with access set to "On click" (as chrome://extensions sets it), the popup says it has no access to the site and shows the button; the button opens Chrome's own permission dialog, which a script can't accept. Owner, 2026-12-29: clicked it and accepted, **pass** | not tested | partly: after `permissions.remove`, the popup shows the button, and a real click gives access back with Firefox's own prompt turned off by a test preference. Owner, 2026-12-29: did it with Firefox's own prompt, **pass** | |
| Story 1: Arabic in the textarea, input and search box is underlined; the card opens by click and by Ctrl+Shift+. | partly: underlines and the click **pass** (e2e); the e2e tests send the shortcut's message, not the key. Owner, 2026-12-29: Ctrl+Shift+. opens the card, **pass** | 2026-12-29: **pass** for the underlines and the click; the shortcut not tested | partly: underlines in all three **pass**; the card opens from the shortcut's message, and by a click on a mark in the textarea (2026-12-28, b2ff010). Owner, 2026-12-29: Ctrl+Shift+. opens the card, **pass** | A script can't press a browser shortcut |
| Story 1 and Story 2 on the test page's rich text boxes (plain and formatted `contenteditable`, the long text, the box in a frame): underlined; accept keeps the bold and the link; Ctrl+Z undoes | **pass** (e2e), and the long text by a separate script (2026-12-28, Chromium 158, b2ff010) | not tested | **pass**: the bold and the link words, the markup otherwise exactly the original, and Ctrl+Z restores it; the long text and the box in the frame underlined; on 2026-12-28 (b2ff010), the plain box too, and the long text again | No e2e test looks at the long text's underlines. The script read them in both browsers: the 21 paragraphs with mistakes are underlined, the 5 correct ones aren't; Chromium's also seen on a screenshot |
| Story 3: English and mixed lines are underlined in the right places | **pass** (e2e) | not tested | **pass**: `form` and `recieve` in the English input, `المدرسه` in the mixed search box | |
| Story 4: accept (and Ctrl+Z), ignore, always ignore | **pass** (e2e) | 2026-12-29: **pass** for accept, ignore and always ignore; Ctrl+Z not tested | **pass**: accept and Ctrl+Z in the textarea; ignore clears both `الى` in its box and keeps `المدرسه` (seen on a screenshot); always ignore stores `المدرسه`; on 2026-12-28 (b2ff010), always ignoring `الى` from the card removed its underlines in the plain, formatted and textarea boxes and left the other words' | After a page reload `الى` still had none, in the plain, formatted and `ignore` boxes. A browser restart was tested only in Chromium (e2e) |
| Story 5: the popup's site and everywhere switches remove the underlines at once and checking resumes | **pass** (e2e) | 2026-12-29: **pass** | partly: gone within 3 s, the frame's too, and back when switched on. Owner, 2026-12-29: the popup's two switches, **pass** | Firefox: through the background's settings messages, as the popup sends them |
| Story 6: relaxed on the options page leaves `الى` and `المدرسه` alone and keeps `الرياظ`; strict marks them again | **pass** (e2e) | 2026-12-29: **pass** | partly: both settings work. Owner, 2026-12-29: switched them on the options page, **pass** | Firefox: through the set-mode message, as the options page sends it |
| The popup on a browser page says the extension can't run there | **pass** (e2e) | not tested | **pass**: on about:support, "ArabicCheck can't run on this page. If it's a web page, reload it." | With site access withheld, Chrome's popup says "doesn't have access" on a browser page too: it can't tell the two apart without the tab's address, by design (AgDR-0027) |

The Chromium e2e suite covers every row of this table but the first three,
except the real key press of the shortcut and the long text's underlines, on
each commit (SC-006); this pass is for Edge and Firefox and the real install.
The e2e results above are the full run on `main` at c782e6c (4 + 43 passed).
The Firefox column is a headless Firefox 162 driven over WebDriver BiDi on a
build of that commit, except where a cell names another.

Two merges since then change what ships: #74 (which Arabic suggestions are
offered) and #76 (the runtime's notices in the package). At b2ff010 the e2e
suite passed again (4 + 43), and the cells dated 2026-12-28 and the size were
checked again. The other Firefox rows, the offline install, the speed and the
memory were not repeated.

## C. Must-pass sites (SC-007)

With a test account set up for QA. Story 2 scenarios 1 to 3: underlines,
accept keeps the formatting (bold, a link, a list), undo restores the word,
and the saved text has the change when read back.

| Check | Chrome | Firefox | Note |
|---|---|---|---|
| Gmail compose: underlines in the body, Arabic and English | 2026-12-29: **pass** | 2026-12-29: **pass** | |
| Gmail compose: accept next to bold and a link keeps them; Ctrl+Z undoes | 2026-12-29: **pass** | 2026-12-29: **pass** | |
| Gmail compose: the sent message, read back, has the accepted word | 2026-12-29: **pass** | 2026-12-29: **pass** | |
| WordPress block editor: underlines in a paragraph block | 2026-12-29: **pass** | 2026-12-29: **pass** | |
| WordPress block editor: accept keeps bold and a link; Ctrl+Z undoes | 2026-12-29: **pass** | 2026-12-29: **pass** | |
| WordPress block editor: the saved post, reloaded, has the accepted word | 2026-12-29: **pass** | 2026-12-29: **pass** | |
| A GitHub comment box and X's post box (the manual checklist; Story 2 scenario 4 allowed) | 2026-12-29: **pass** | 2026-12-29: **pass** | |

## D. Offline and private (Story 7, SC-005)

| Check | Chrome | Edge | Firefox | Note |
|---|---|---|---|---|
| Installed with the network off, the test page is checked | 2026-12-13, Chromium 158: **pass**, first underline 1.1–1.5 s | not tested | 2026-12-13, Firefox 162: **pass** | Every address but loopback sent to a proxy nobody listens on, from before the install |
| SC-005: no request leaves the browser while starting and checking | pass | not tested | **pass**: every request recorded over BiDi; none from the extension | Chromium, e2e on every commit (recording proxy). On this machine the only outside requests were the antivirus's own script (Kaspersky), which it writes into every page it serves, in both browsers |
| Private window: with the extension allowed there, the test page is checked and the word list is the same one | 2026-12-29: **pass** | 2026-12-29: **pass** | 2026-12-29: **pass** | owner |

## E. Speed after a start (SC-003)

The first underlines within 3 seconds of the first keystroke.

| Check | Chrome | Edge | Firefox | Note |
|---|---|---|---|---|
| After the browser starts, with the extension installed | measured: 1,097 / 872 / 860 ms at 2b849b1; at c782e6c 1,783 / 1,606 / 1,457 ms, then 1,530 / 1,135 / 929 / 1,178 / 986 ms (**pass**, worst 1.8 s) | not tested | 2026-12-13, Firefox 162: 908 / 772 / 661 / 793 ms (**pass**), each a new profile, the models loading | Playwright's Chromium, Windows, from focusing the box (before the first keystroke). The first run at c782e6c was slower on a busy machine; the second, with five runs, is back near the first figures |
| After the background part stopped (Chrome: the checker host closed; Firefox: the event page unloaded after 30 s idle) | measured: 838 / 789 / 802 ms at 2b849b1; at c782e6c 2,426 / 1,518 / 1,094 ms, then 992 / 1,077 / 1,047 / 916 / 875 ms (**pass**, worst 2.4 s) | not tested | 683 / 562 / 684 ms (**pass**), after 40 s idle with the event page reported `stopped` | as above |
| No main-thread task over 50 ms while typing | pass | not tested | | Chromium, e2e on every commit |

## F. Size and memory (SC-004)

| Check | Result | Note |
|---|---|---|
| Unpacked size under 50 MB | measured: 46.9 MB (Chrome and Firefox builds) (**pass**) | main at b2ff010, 2026-12-28; 46.5 MB at 2b849b1 and c782e6c, before the runtime's notices (#76) |
| The background part under 300 MB with both languages and the deep check loaded, as the browser's task manager shows | measured: 297 / 297 / 307 MB private memory, at the target and once over it; **accepted by the owner for 0.2.0 (2026-12-13)** | Playwright's Chromium, Windows, main at 2b849b1: the extension process holding the checker host, after checking every field on the test page (the long text and the deep check included), read from Windows' process counters as in Part C, which read 264 MB with fewer fields (AgDR-0023). The 300 MB target stays for later releases; read again in the task manager on the release build |

## G. The release

| Check | Result | Note |
|---|---|---|
| False alarms on news text | estimated a little over 1 per 1,000 words, just over the target; **accepted by the owner for 0.2.0 (2026-12-28)** | About 70 clearly wrong suggestions in about 55,500 words of Arabic news and UN text, by Claude's reading, before #74 removed 7 of them. The project's own test sets show 0. The target stays for later releases |
| Release PR merged: version bumped in `package.json`, `## [Unreleased]` renamed to `## [0.2.0] — date`, this checklist filled in | | |
| CI passed on the merged commit, then the tag `v0.2.0` pushed (with the owner's OK) | | |
| The release workflow's run drafted the release (section A) | | link to the run |
| The signed Firefox `.xpi` attached and the release published | | owner |
