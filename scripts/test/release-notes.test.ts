// The release notes and version check (AgDR-0029).
import { describe, expect, it } from "vitest";
import { releaseNotes, sectionOf, versionOf } from "../lib/release-notes.ts";

const CHANGELOG = [
  "# Changelog",
  "",
  "## [Unreleased]",
  "",
  "## [0.2.0] — 2026-12-14",
  "",
  "### Choose strict MSA or relaxed",
  "",
  "Text.",
  "",
  "## [0.1.0] — 2026-12-07",
  "",
  "### The playground",
].join("\r\n");

describe("versionOf", () => {
  it("takes v and MAJOR.MINOR.PATCH", () => {
    expect(versionOf("v0.2.0")).toBe("0.2.0");
    expect(versionOf("v10.20.30")).toBe("10.20.30");
  });

  it("refuses anything else", () => {
    for (const tag of ["0.2.0", "v0.2", "v0.2.0-rc.1", "release-0.2.0", "known-words-arwiki-20261201-1", ""]) {
      expect(() => versionOf(tag), tag).toThrow(/isn't a release tag/);
    }
  });
});

describe("sectionOf", () => {
  it("returns the version's section without its heading, up to the next one", () => {
    expect(sectionOf(CHANGELOG, "0.2.0")).toBe("### Choose strict MSA or relaxed\n\nText.");
  });

  it("returns the last section up to the end", () => {
    expect(sectionOf(CHANGELOG, "0.1.0")).toBe("### The playground");
  });

  it("doesn't take a version that only starts the same", () => {
    expect(() => sectionOf(CHANGELOG, "0.2")).toThrow(/no "## \[0\.2\]" section/);
    expect(() => sectionOf("## [0.2.0.1] — x\n\nText", "0.2.0")).toThrow(/no "## \[0\.2\.0\]" section/);
  });

  it("refuses a missing or empty section", () => {
    expect(() => sectionOf(CHANGELOG, "0.3.0")).toThrow(/no "## \[0\.3\.0\]" section/);
    expect(() => sectionOf("## [0.2.0]\n\n## [0.1.0]\n\nx", "0.2.0")).toThrow(/is empty/);
  });
});

describe("releaseNotes", () => {
  it("gives the notes when the tag matches package.json's version", () => {
    expect(releaseNotes("v0.2.0", "0.2.0", CHANGELOG)).toContain("Choose strict MSA or relaxed");
  });

  it("refuses a tag that doesn't match package.json", () => {
    expect(() => releaseNotes("v0.3.0", "0.2.0", CHANGELOG)).toThrow(/doesn't match package\.json's version 0\.2\.0/);
  });
});
