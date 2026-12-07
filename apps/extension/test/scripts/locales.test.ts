// Every UI string exists in Arabic and English (spec FR-013): the two locales have the same
// messages, and every message a page or the manifest names is in them.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const app = fileURLToPath(new URL("../../", import.meta.url));
const messages = (locale: string): Record<string, { message: string }> =>
  JSON.parse(readFileSync(join(app, "_locales", locale, "messages.json"), "utf8")) as Record<string, { message: string }>;

const en = messages("en");
const ar = messages("ar");

const pages = readdirSync(join(app, "src"), { recursive: true, encoding: "utf8" })
  .filter((path) => path.endsWith(".html"))
  .map((path) => readFileSync(join(app, "src", path), "utf8"));

describe("_locales", () => {
  it("has the same messages in Arabic and English, none empty", () => {
    expect(Object.keys(ar).sort()).toEqual(Object.keys(en).sort());
    for (const [name, entry] of [...Object.entries(en), ...Object.entries(ar)]) {
      expect(entry.message.trim(), name).not.toBe("");
    }
  });

  it("says each locale's language and direction", () => {
    expect([en["lang"]?.message, en["dir"]?.message]).toEqual(["en", "ltr"]);
    expect([ar["lang"]?.message, ar["dir"]?.message]).toEqual(["ar", "rtl"]);
  });

  it("has every message the pages name", () => {
    const named = pages.flatMap((html) => [...html.matchAll(/data-i18n="([^"]+)"/g)].map((match) => match[1] ?? ""));
    expect(named.length).toBeGreaterThan(0);
    for (const name of named) expect(Object.keys(en), name).toContain(name);
  });

  it("has every message the manifest names", () => {
    const manifest = readFileSync(join(app, "manifest.base.json"), "utf8");
    const named = [...manifest.matchAll(/__MSG_(\w+)__/g)].map((match) => match[1] ?? "");
    expect(named).toContain("extName");
    for (const name of named) expect(Object.keys(en), name).toContain(name);
  });
});
