import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  CHROME_ID,
  CHROME_KEY,
  GECKO_ID,
  chromeExtensionId,
  manifestFor,
  manifestVersion,
} from "../../scripts/lib/manifest.ts";

const BASE = JSON.parse(readFileSync(new URL("../../manifest.base.json", import.meta.url), "utf8")) as unknown;

const base = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  manifest_version: 3,
  name: "__MSG_extName__",
  permissions: ["storage"],
  content_scripts: [{ matches: ["<all_urls>"], js: ["content.js"], all_frames: true }],
  ...extra,
});

describe("manifestVersion", () => {
  it("keeps a plain x.y.z version", () => {
    expect(manifestVersion("0.1.0")).toBe("0.1.0");
    expect(manifestVersion("12.0.65535")).toBe("12.0.65535");
  });

  it("refuses versions the browsers don't accept", () => {
    for (const bad of ["0.1.0-beta.1", "1.2", "01.2.3", "1.2.65536", "v1.2.3", ""]) {
      expect(() => manifestVersion(bad), bad).toThrow(/version/);
    }
  });
});

describe("chromeExtensionId", () => {
  it("derives the id Chrome gives an extension from its key", () => {
    expect(chromeExtensionId(CHROME_KEY)).toBe(CHROME_ID);
    expect(CHROME_ID).toMatch(/^[a-p]{32}$/);
  });
});

describe("manifestFor chrome", () => {
  const manifest = manifestFor(base(), "chrome", "0.1.0");

  it("adds the service worker, the offscreen permission and the fixed key", () => {
    expect(manifest["background"]).toEqual({ service_worker: "background.js", type: "module" });
    expect(manifest["permissions"]).toEqual(["storage", "offscreen"]);
    expect(manifest["key"]).toBe(CHROME_KEY);
    expect(manifest["minimum_chrome_version"]).toBe("120");
    expect(manifest["version"]).toBe("0.1.0");
  });

  it("makes extension pages cross-origin isolated, for several threads (AgDR-0011)", () => {
    expect(manifest["cross_origin_embedder_policy"]).toEqual({ value: "require-corp" });
    expect(manifest["cross_origin_opener_policy"]).toEqual({ value: "same-origin" });
  });

  it("runs content scripts in about:blank, data: and blob: frames too", () => {
    expect(manifest["content_scripts"]).toEqual([
      { matches: ["<all_urls>"], js: ["content.js"], all_frames: true, match_origin_as_fallback: true },
    ]);
  });

  it("has nothing Firefox-only", () => {
    expect(manifest).not.toHaveProperty("browser_specific_settings");
  });
});

describe("manifestFor firefox", () => {
  const manifest = manifestFor(base(), "firefox", "0.1.0");

  it("uses one module background script, the event page that is also the host", () => {
    expect(manifest["background"]).toEqual({ scripts: ["background.js"], type: "module" });
  });

  it("names the add-on, the oldest Firefox and that no data is collected", () => {
    expect(manifest["browser_specific_settings"]).toEqual({
      gecko: { id: GECKO_ID, strict_min_version: "140.0", data_collection_permissions: { required: ["none"] } },
    });
  });

  it("has nothing Chrome-only", () => {
    for (const key of ["key", "minimum_chrome_version", "cross_origin_embedder_policy", "cross_origin_opener_policy"]) {
      expect(manifest).not.toHaveProperty(key);
    }
    expect(manifest["permissions"]).toEqual(["storage"]);
    expect(manifest["content_scripts"]).toEqual(base()["content_scripts"]);
  });
});

describe("manifestFor checks the base", () => {
  it("refuses a base that already sets a per-browser key", () => {
    for (const key of ["background", "key", "version", "browser_specific_settings", "minimum_chrome_version"]) {
      expect(() => manifestFor(base({ [key]: "x" }), "chrome", "0.1.0"), key).toThrow(key);
    }
  });

  it("refuses anything but a Manifest V3 object with content scripts", () => {
    expect(() => manifestFor([], "chrome", "0.1.0")).toThrow(/object/);
    expect(() => manifestFor(base({ manifest_version: 2 }), "chrome", "0.1.0")).toThrow(/manifest_version/);
    expect(() => manifestFor(base({ content_scripts: "x" }), "chrome", "0.1.0")).toThrow(/content_scripts/);
    expect(() => manifestFor(base({ content_scripts: ["x"] }), "chrome", "0.1.0")).toThrow(/content_scripts/);
    expect(() => manifestFor(base({ permissions: [1] }), "chrome", "0.1.0")).toThrow(/permissions/);
  });

  it("works without a permissions list", () => {
    const { permissions: _, ...rest } = base();
    expect(manifestFor(rest, "chrome", "0.1.0")["permissions"]).toEqual(["offscreen"]);
  });
});

describe("manifest.base.json", () => {
  it("builds for both browsers", () => {
    for (const browser of ["chrome", "firefox"] as const) {
      expect(manifestFor(BASE, browser, "0.1.0")["name"]).toBe("__MSG_extName__");
    }
  });

  it("asks only for storage, scripting (open tabs at install, AgDR-0024) and every site, and allows WebAssembly in its own pages only", () => {
    const manifest = BASE as Record<string, unknown>;
    expect(manifest["permissions"]).toEqual(["storage", "scripting"]);
    expect(manifest["host_permissions"]).toEqual(["<all_urls>"]);
    expect(manifest["content_security_policy"]).toEqual({
      extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'; connect-src 'self'",
    });
  });
});
