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

/** The total size in bytes of the files under `dir`. */
export async function folderSize(dir: string): Promise<number> {
  let total = 0;
  for (const entry of await readdir(dir, { withFileTypes: true, recursive: true })) {
    if (entry.isFile()) total += (await stat(join(entry.parentPath, entry.name))).size;
  }
  return total;
}
