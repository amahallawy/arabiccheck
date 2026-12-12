// Prints the release notes for a tag, or fails (AgDR-0029). Run by .github/workflows/release.yml:
//
//   node scripts/release-notes.ts v0.2.0 > notes.md
//
// It fails when the tag isn't vMAJOR.MINOR.PATCH, doesn't match package.json's version, or CHANGELOG.md has no
// section for that version.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { releaseNotes } from "./lib/release-notes.ts";

const root = fileURLToPath(new URL("..", import.meta.url));

try {
  const tag = process.argv[2];
  if (tag === undefined) throw new Error("usage: node scripts/release-notes.ts <tag>");
  const { version } = JSON.parse(await readFile(join(root, "package.json"), "utf8")) as { version: string };
  const changelog = await readFile(join(root, "CHANGELOG.md"), "utf8");
  console.log(releaseNotes(tag, version, changelog));
} catch (error) {
  console.error(`release-notes: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
