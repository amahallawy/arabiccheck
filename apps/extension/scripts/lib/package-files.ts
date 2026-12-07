// Puts the models in the package, checked against the lock, and measures the package (AgDR-0022).
import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Lock } from "../../../../scripts/lib/lock.ts";

/** SC-004: the unpacked extension is under 50 MB. */
export const MAX_PACKAGE_BYTES = 50_000_000;

/**
 * Copies every file the lock lists from `fromDir/<set>/<name>` to `toDir/<set>/<name>`,
 * after checking its size and SHA-256, so a package never holds a model that differs from
 * the lock. Returns the copied paths, relative to `toDir`.
 */
export async function copyVerifiedModels(lock: Lock, fromDir: string, toDir: string): Promise<string[]> {
  const copied: string[] = [];
  for (const set of lock.sets) {
    for (const file of set.files) {
      const path = `${set.id}/${file.name}`;
      let bytes: Buffer;
      try {
        bytes = await readFile(join(fromDir, set.id, file.name));
      } catch (error) {
        throw new Error(`models/${path} is missing; run npm run fetch-models`, { cause: error });
      }
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      if (bytes.length !== file.size || sha256 !== file.sha256) {
        throw new Error(`models/${path} doesn't match models.lock.json; run npm run fetch-models`);
      }
      await mkdir(join(toDir, set.id), { recursive: true });
      await writeFile(join(toDir, set.id, file.name), bytes);
      copied.push(path);
    }
  }
  return copied;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];

/** The package files a manifest names: background, content scripts, popup, options and the default locale's messages. */
export function manifestFiles(manifest: Record<string, unknown>): string[] {
  const background = isObject(manifest["background"]) ? manifest["background"] : {};
  const action = isObject(manifest["action"]) ? manifest["action"] : {};
  const options = isObject(manifest["options_ui"]) ? manifest["options_ui"] : {};
  const scripts = Array.isArray(manifest["content_scripts"]) ? manifest["content_scripts"].filter(isObject) : [];
  return [
    ...(typeof background["service_worker"] === "string" ? [background["service_worker"]] : []),
    ...strings(background["scripts"]),
    ...scripts.flatMap((script) => [...strings(script["js"]), ...strings(script["css"])]),
    ...(typeof action["default_popup"] === "string" ? [action["default_popup"]] : []),
    ...(typeof options["page"] === "string" ? [options["page"]] : []),
    ...(typeof manifest["default_locale"] === "string" ? [`_locales/${manifest["default_locale"]}/messages.json`] : []),
  ];
}

/** The package files a built page loads: every `src` or `href` that is a path from the package root. */
export function pageReferences(html: string): string[] {
  return [...html.matchAll(/\b(?:src|href)="\/(?!\/)([^"?#]+)/g)].map((match) => match[1] ?? "");
}

/**
 * The files `pages` (and the manifest, and the pages it names) need that are missing from
 * `dir`, so a package with a hole fails the build instead of the browser (AgDR-0022).
 */
export async function missingFiles(dir: string, manifest: Record<string, unknown>, pages: readonly string[]): Promise<string[]> {
  const exists = async (path: string): Promise<boolean> => {
    try {
      return (await stat(join(dir, path))).isFile();
    } catch {
      return false;
    }
  };
  const wanted = new Set([...manifestFiles(manifest), ...pages]);
  for (const page of [...wanted].filter((path) => path.endsWith(".html"))) {
    if (await exists(page)) for (const path of pageReferences(await readFile(join(dir, page), "utf8"))) wanted.add(path);
  }
  const missing: string[] = [];
  for (const path of wanted) if (!(await exists(path))) missing.push(path);
  return missing;
}

/** The total size in bytes of the files under `dir`. */
export async function folderSize(dir: string): Promise<number> {
  let total = 0;
  for (const entry of await readdir(dir, { withFileTypes: true, recursive: true })) {
    if (entry.isFile()) total += (await stat(join(entry.parentPath, entry.name))).size;
  }
  return total;
}
