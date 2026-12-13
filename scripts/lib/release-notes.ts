// The release notes for a tag (AgDR-0029): the version's own section of CHANGELOG.md, after checking the tag names the
// version in package.json. Pure: scripts/release-notes.ts reads the files and prints the notes.

/** "v0.2.0" → "0.2.0"; anything that isn't v + MAJOR.MINOR.PATCH is refused. */
export function versionOf(tag: string): string {
  const match = /^v(\d+\.\d+\.\d+)$/.exec(tag);
  if (match?.[1] === undefined) throw new Error(`"${tag}" isn't a release tag such as v0.2.0`);
  return match[1];
}

/** The version's section of a Keep-a-Changelog file, without its heading; refused when it is missing or empty. */
export function sectionOf(changelog: string, version: string): string {
  const lines = changelog.split(/\r?\n/);
  const escaped = version.replace(/\./g, "\\.");
  const start = lines.findIndex((line) => new RegExp(`^## \\[${escaped}\\](\\s|$)`).test(line));
  if (start === -1) throw new Error(`CHANGELOG.md has no "## [${version}]" section`);
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith("## "));
  const body = (end === -1 ? rest : rest.slice(0, end)).join("\n").trim();
  if (body === "") throw new Error(`CHANGELOG.md's "## [${version}]" section is empty`);
  return body;
}

/** The notes for `tag`: its version must be package.json's, and the changelog must have that version's section. */
export function releaseNotes(tag: string, packageVersion: string, changelog: string): string {
  const version = versionOf(tag);
  if (version !== packageVersion) throw new Error(`tag ${tag} doesn't match package.json's version ${packageVersion}`);
  return sectionOf(changelog, version);
}
