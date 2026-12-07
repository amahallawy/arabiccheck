import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, isCheckedOn, normalizeHost, parseSettings } from "../src/shared/settings.ts";

describe("parseSettings", () => {
  it("gives the defaults for empty storage: on everywhere", () => {
    expect(parseSettings({})).toEqual({ enabled: true, disabledHosts: [] });
    expect(parseSettings(undefined)).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings([])).toEqual(DEFAULT_SETTINGS);
  });

  it("keeps valid stored values", () => {
    expect(parseSettings({ enabled: false, disabledHosts: ["mail.example.com", "localhost"] })).toEqual({
      enabled: false,
      disabledHosts: ["mail.example.com", "localhost"],
    });
  });

  it("replaces each invalid value by its default, keeping the valid ones", () => {
    expect(parseSettings({ enabled: "no", disabledHosts: ["a.example"] })).toEqual({
      enabled: true,
      disabledHosts: ["a.example"],
    });
    expect(parseSettings({ enabled: false, disabledHosts: "a.example" })).toEqual({ enabled: false, disabledHosts: [] });
  });

  it("normalizes host names, and drops entries that aren't one and repeats", () => {
    expect(
      parseSettings({ disabledHosts: ["Mail.Example.COM.", "mail.example.com", 7, "", "https://x.example/", "a b", "[::1]"] }),
    ).toEqual({ enabled: true, disabledHosts: ["mail.example.com", "[::1]"] });
  });

  it("ignores keys it doesn't know", () => {
    expect(parseSettings({ enabled: true, words: ["x"] })).toEqual(DEFAULT_SETTINGS);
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
