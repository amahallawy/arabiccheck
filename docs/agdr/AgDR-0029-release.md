# AgDR-0029: How a release is built, checked, published and QA'd (M1 Part I)

**Status**: Proposed · **Date**: 2026-12-13 · **Decided by**: Claude; the owner asked for Part I after merging Part H (2026-12-13) · **Issue**: #58

## Context

The design (Build and packaging) says the release workflow zips
`dist/chrome` and `dist/firefox` and attaches them to the GitHub release,
and the owner signs the Firefox zip for self-distribution on
addons.mozilla.org. The workspace rules say a release is its own PR (the
version bumped, `## [Unreleased]` renamed), then a tag on the merged commit,
and nothing is released until the tag exists. The repository has only
`ci.yml`; `v0.1.0` was tagged without a GitHub release, and the model
releases were made by hand.

Part I (#58) has to settle what starts a release, what it checks first, what
it publishes and how, and how the manual QA pass is run and recorded.

## Options

| Choice | Options | Picked |
|---|---|---|
| What starts it | A manual `workflow_dispatch`; a published GitHub release; **pushing a tag `vX.Y.Z`**, as the workspace rules already say a release ends | Tag push |
| Checks before packaging | Run the whole CI job again (about 10 minutes, the same commit CI already checked on `main`); none; **the tag must equal `package.json`'s version, `CHANGELOG.md` must have that version's section, and the `Typecheck, test, build` check must have passed on the tagged commit** | Version, changelog, CI passed |
| What it publishes | A published release at once; **a draft release**: the owner attaches the signed Firefox file and publishes it, so nothing is public before Firefox is signed and the QA is recorded | Draft |
| Files | **`arabiccheck-chrome-X.Y.Z.zip` (Chrome and Edge), `arabiccheck-firefox-X.Y.Z.zip` (unsigned, what addons.mozilla.org signs), and `SHA256SUMS`**, each zip with `manifest.json` at its root | Three files |
| Release notes | Written by hand; GitHub's generated notes (PR titles); **the version's section of `CHANGELOG.md`**, which is written for people using the extension | Changelog section |
| Tools | A third-party release action; **`gh`, already on GitHub's runners, and `zip`**; no new dependency, and the three actions CI already pins | `gh` and `zip` |
| Permissions | Repository-wide write; **`contents: write` on the release job only**, `checks: read` to see CI's result | Job-scoped |
| Measuring SC-003 and SC-004 | By hand each time; **a script (`npm run measure -w @arabiccheck/extension`) that reports the unpacked size and, in Playwright's Chromium, the time from the first keystroke to the first underline after a fresh browser start**; memory read from the browser's task manager, as in Part C (AgDR-0023) | Script plus task manager |
| Recording the QA | The release's description; an issue comment; **`docs/qa/m1-release.md`, a checklist with a row per check and browser, filled in on a build from `main` and committed with the release PR**, so the next release starts from the same list | In the repo |

## Decision

1. **`.github/workflows/release.yml`** runs on a pushed tag `v*.*.*`:
   checks that CI passed on the tagged commit, checks the version and
   extracts the notes (`node scripts/release-notes.ts <tag>`), fetches the
   locked models, builds, zips both builds, writes `SHA256SUMS`, and creates
   a **draft** release with the three files and the notes.
2. **`scripts/lib/release-notes.ts`** (unit-tested) returns a version's
   section of the changelog and refuses a tag that doesn't match
   `package.json`.
3. **`apps/extension/scripts/measure.ts`** prints the unpacked size of each
   build and the cold-start time to the first underline in Chromium.
4. **`docs/qa/m1-release.md`** lists every check #58 and the spec ask for,
   per browser, with how to run it; the QA pass fills it in, and it goes
   into the release PR.
5. **The release**, after the release PR merges and the owner agrees to the
   tag: the tag is pushed, the workflow makes the draft, the owner signs the
   Firefox zip on addons.mozilla.org (unlisted, for self-distribution),
   attaches the signed `.xpi`, and publishes.

## First measurements (2026-12-13, main at 2b849b1)

- **SC-004 size**: 46.5 MB unpacked, Chrome and Firefox builds (target
  under 50 MB).
- **SC-003 after a start**: first underline 860 to 1,097 ms after focusing
  the box, after a browser restart; 789 to 838 ms after the checker host was
  closed (target under 3,000 ms). Playwright's Chromium on Windows.
- **SC-004 memory**: 297, 297 and 307 MB private memory for the process
  holding the checker host, after checking every field on the test page.
  That is at the 300 MB target, and once over it; Part C read 264 MB with
  fewer fields. The owner accepted it for 0.2.0 on PR #67 (2026-12-13); the
  target stays for later releases.

## Review fixes

Claude's code-reviewer agent found nothing blocking. Fixed: the job-wide
token reached `npm ci` and the build, so it is now given only to the two
steps that call `gh`; a pull request's head also has a passing CI check, so
the workflow now refuses a tag whose commit isn't on `main`; the error for
CI not yet passed says to re-run the workflow; the measuring script retries
removing its profile on Windows; and the checklist gained a row for the test
page's rich text boxes and a section for the release itself.
