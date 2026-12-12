import { describe, expect, it } from "vitest";
import {
  addWord,
  DEFAULT_SETTINGS,
  isCheckedOn,
  isListWord,
  MAX_WORD_LENGTH,
  MAX_WORDS,
  normalizeHost,
  parseSettings,
  removeWord,
  withSite,
} from "../src/shared/settings.ts";

describe("parseSettings", () => {
  it("gives the defaults for empty storage: on everywhere, strict MSA", () => {
    expect(parseSettings({})).toEqual({ enabled: true, disabledHosts: [], words: [], mode: "strict" });
    expect(parseSettings(undefined)).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings([])).toEqual(DEFAULT_SETTINGS);
  });

  it("keeps valid stored values", () => {
    expect(parseSettings({ enabled: false, disabledHosts: ["mail.example.com", "localhost"], mode: "relaxed" })).toEqual({
      enabled: false,
      disabledHosts: ["mail.example.com", "localhost"],
      words: [],
      mode: "relaxed",
    });
  });

  it("replaces each invalid value by its default, keeping the valid ones", () => {
    expect(parseSettings({ enabled: "no", disabledHosts: ["a.example"], mode: "loose" })).toEqual({
      enabled: true,
      disabledHosts: ["a.example"],
      words: [],
      mode: "strict",
    });
    expect(parseSettings({ enabled: false, disabledHosts: "a.example" })).toEqual({ enabled: false, disabledHosts: [], words: [], mode: "strict" });
    expect(parseSettings({ words: "الى" }).words).toEqual([]);
  });

  it("normalizes host names, and drops entries that aren't one and repeats", () => {
    expect(
      parseSettings({ disabledHosts: ["Mail.Example.COM.", "mail.example.com", 7, "", "https://x.example/", "a b", "[::1]"] }),
    ).toEqual({ enabled: true, disabledHosts: ["mail.example.com", "[::1]"], words: [], mode: "strict" });
  });

  it("ignores keys it doesn't know", () => {
    expect(parseSettings({ enabled: true, theme: "dark" })).toEqual(DEFAULT_SETTINGS);
  });

  it("keeps the word list's words as typed, dropping repeats and entries that aren't words", () => {
    expect(parseSettings({ words: ["الى", "Teh", "teh", "الى", "", 3, "a\nb", "x".repeat(MAX_WORD_LENGTH + 1)] }).words).toEqual(["الى", "Teh", "teh"]);
  });

  it("keeps the oldest words when the stored list is longer than the limit", () => {
    const many = Array.from({ length: MAX_WORDS + 2 }, (_, i) => `w${i}`);
    const { words } = parseSettings({ words: many });
    expect(words).toHaveLength(MAX_WORDS);
    expect(words.at(-1)).toBe(`w${MAX_WORDS - 1}`);
  });
});

describe("the word list", () => {
  it("takes words of 1 to 64 code units without control characters", () => {
    expect(isListWord("إلى")).toBe(true);
    expect(isListWord("x".repeat(MAX_WORD_LENGTH))).toBe(true);
    for (const bad of ["", "x".repeat(MAX_WORD_LENGTH + 1), "a\tb", "a\u0000", 5, undefined]) expect(isListWord(bad)).toBe(false);
  });

  it("adds a new word at the end, and nothing once it is listed, not a word, or the list is full", () => {
    expect(addWord(["teh"], "الى")).toEqual(["teh", "الى"]);
    expect(addWord(["teh"], "teh")).toBeUndefined();
    expect(addWord([], "")).toBeUndefined();
    expect(addWord(Array.from({ length: MAX_WORDS }, (_, i) => `w${i}`), "new")).toBeUndefined();
  });

  it("removes a listed word, keeping the others' order, and nothing for one that isn't listed", () => {
    expect(removeWord(["teh", "الى", "x"], "الى")).toEqual(["teh", "x"]);
    expect(removeWord(["teh"], "الى")).toBeUndefined();
    expect(removeWord(["إلى"], "الى")).toBeUndefined(); // exactly as typed, not normalized
  });
});

describe("withSite (AgDR-0027)", () => {
  it("adds a host switched off, normalized, at the end", () => {
    expect(withSite(["a.com"], "Mail.Example.COM.", false)).toEqual(["a.com", "mail.example.com"]);
  });

  it("removes a host switched back on", () => {
    expect(withSite(["a.com", "mail.example.com"], "MAIL.example.com", true)).toEqual(["a.com"]);
  });

  it("changes nothing when the host is already so, or can't be a host name", () => {
    expect(withSite(["a.com"], "a.com", false)).toBeUndefined();
    expect(withSite(["a.com"], "b.com", true)).toBeUndefined();
    expect(withSite([], "not a host", false)).toBeUndefined();
    expect(withSite([], "", false)).toBeUndefined();
  });
});

describe("normalizeHost", () => {
  it("lowercases and drops one trailing dot", () => {
    expect(normalizeHost("WWW.Example.org.")).toBe("www.example.org");
    expect(normalizeHost("xn--mgbh0fb.example")).toBe("xn--mgbh0fb.example");
    expect(normalizeHost("192.168.1.10")).toBe("192.168.1.10");
    expect(normalizeHost("[2001:db8::1]")).toBe("[2001:db8::1]");
  });

  it("keeps underscores, which some sites' host names have", () => {
    expect(normalizeHost("Mail_Server.example.com")).toBe("mail_server.example.com");
  });

  it("refuses what can't be a page's host name", () => {
    for (const bad of ["", ".", "a..b", "-a.example", "a-.example", "a/b", "a b", "a:80", `${"a".repeat(64)}.example`, `${"a.".repeat(127)}a`]) {
      expect(normalizeHost(bad), bad).toBeUndefined();
    }
  });
});

describe("isCheckedOn", () => {
  const settings = parseSettings({ disabledHosts: ["mail.example.com"] });

  it("checks every site except the ones turned off", () => {
    expect(isCheckedOn(settings, "www.example.com")).toBe(true);
    expect(isCheckedOn(settings, "mail.example.com")).toBe(false);
    expect(isCheckedOn(settings, "MAIL.example.com.")).toBe(false);
  });

  it("turns off by exact host name, not its subdomains", () => {
    expect(isCheckedOn(settings, "eu.mail.example.com")).toBe(true);
  });

  it("checks nothing when turned off everywhere", () => {
    expect(isCheckedOn({ ...settings, enabled: false }, "www.example.com")).toBe(false);
  });

  it("checks pages without a host name (a local file) unless off everywhere", () => {
    expect(isCheckedOn(settings, "")).toBe(true);
    expect(isCheckedOn({ ...settings, enabled: false }, "")).toBe(false);
  });
});
