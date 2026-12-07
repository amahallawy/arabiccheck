// Writes each browser's manifest.json from manifest.base.json (AgDR-0021, AgDR-0022).
import { createHash } from "node:crypto";

export type Browser = "chrome" | "firefox";
export const BROWSERS: readonly Browser[] = ["chrome", "firefox"];

/**
 * Chrome / Edge: a public key made for this project, whose private key was never kept.
 * It only fixes the id of an unpacked install, so settings and the word list survive a
 * reinstall (AgDR-0022).
 */
export const CHROME_KEY =
  "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAwzwSjicjEDKFt3oif8GxTeLwnz1BSyzKhQ1cDCMyuxQyarBeBzY2T8WLhJwv+BtrDWlVeuTsLuITymnQmjTWWkFarv+ZqNFSBbLCDKpVb4H06X94TB+pq4z355KWtXJ0PQl5fWSpBsc7OdcEnsNh9Nygapn/Gkx+jjiWo3Q92lNd3E0/J/0K7QKW9qznDp3hYWLJadWffOn34GASRm/837yiPbMq4U+BNBU4xVjsIGmUfhmt03YYoMfDDAqZJM+0VAqBWCurCHl0N9IYo/18THexB1Xbb51wB/jZn65zYMsC1k8v01uQhNg2NVB0lPDq+DQKaQp5YHIj+Mi4zZx+MQIDAQAB";
/** The id Chrome derives from `CHROME_KEY`. */
export const CHROME_ID = "jaiodmfgbehlcljnjcgijedmljenpdaa";
/** `runtime.getContexts` is in Chrome 116 and `match_origin_as_fallback` in 119. */
export const MIN_CHROME = "120";

/** Firefox: can't change once addons.mozilla.org has signed it. */
export const GECKO_ID = "arabiccheck@amahallawy.github.io";
/** The CSS Custom Highlight API (AgDR-0019). */
export const MIN_FIREFOX = "140.0";

/** Keys the build adds per browser; the base file must not set them. */
const PER_BROWSER = [
  "version",
  "background",
  "key",
  "minimum_chrome_version",
  "cross_origin_embedder_policy",
  "cross_origin_opener_policy",
  "browser_specific_settings",
] as const;

type JsonObject = Record<string, unknown>;

const isObject = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The id Chrome gives an extension with this `key`: the SHA-256 of the key's bytes, first 32 hex digits as a–p. */
export function chromeExtensionId(publicKeyBase64: string): string {
  const hex = createHash("sha256").update(Buffer.from(publicKeyBase64, "base64")).digest("hex").slice(0, 32);
  return [...hex].map((digit) => String.fromCharCode(97 + Number.parseInt(digit, 16))).join("");
}

/** The package's semver as a manifest version; both browsers take only dot-separated numbers up to 65535. */
export function manifestVersion(packageVersion: string): string {
  const parts = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(packageVersion);
  if (parts === null || parts.slice(1).some((part) => Number(part) > 65535)) {
    throw new Error(`package version "${packageVersion}" can't be a manifest version: use x.y.z, each at most 65535`);
  }
  return packageVersion;
}

/** The manifest for `browser`: the base with that browser's keys added. */
export function manifestFor(base: unknown, browser: Browser, packageVersion: string): JsonObject {
  if (!isObject(base)) throw new Error("manifest.base.json must be an object");
  for (const key of PER_BROWSER) {
    if (key in base) throw new Error(`manifest.base.json must not set "${key}": the build adds it per browser`);
  }
  if (base["manifest_version"] !== 3) throw new Error("manifest.base.json must have manifest_version 3");
  const scripts = base["content_scripts"];
  if (!Array.isArray(scripts) || !scripts.every(isObject)) {
    throw new Error("manifest.base.json must have content_scripts, a list of objects");
  }
  const permissions = base["permissions"] ?? [];
  if (!Array.isArray(permissions) || !permissions.every((item) => typeof item === "string")) {
    throw new Error("manifest.base.json's permissions must be a list of strings");
  }
  const common = { ...base, version: manifestVersion(packageVersion) };

  if (browser === "chrome") {
    return {
      ...common,
      minimum_chrome_version: MIN_CHROME,
      key: CHROME_KEY,
      background: { service_worker: "background.js", type: "module" },
      permissions: [...permissions, "offscreen"],
      // about:blank, data: and blob: frames take their creator's origin (design, Frames).
      content_scripts: scripts.map((script) => ({ ...script, match_origin_as_fallback: true })),
      // Cross-origin isolation for the offscreen host, so onnxruntime can use threads (AgDR-0011).
      cross_origin_embedder_policy: { value: "require-corp" },
      cross_origin_opener_policy: { value: "same-origin" },
    };
  }
  return {
    ...common,
    // One module: the event page is both the background and the checker host (AgDR-0018).
    background: { scripts: ["background.js"], type: "module" },
    browser_specific_settings: {
      gecko: { id: GECKO_ID, strict_min_version: MIN_FIREFOX, data_collection_permissions: { required: ["none"] } },
    },
  };
}
