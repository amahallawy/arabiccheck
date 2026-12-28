import { access, copyFile, mkdir, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The runtime files the checkers load. Both tinyfix and tinyfix-ar import
 * `onnxruntime-web/wasm` with one thread, which needs only the SIMD build:
 * the `.wasm` and, when the runtime is not bundled, its `.mjs` loader.
 * See AgDR-0005.
 */
export const ORT_FILES = ["ort-wasm-simd-threaded.wasm", "ort-wasm-simd-threaded.mjs"] as const;

/**
 * What the notices of the libraries compiled into the runtime are called next to it.
 * The npm package leaves them out, so Microsoft's file for each version we ship is in
 * third-party/, unchanged (AgDR-0030).
 */
export const ORT_NOTICES = "ThirdPartyNotices.txt";

const THIRD_PARTY = fileURLToPath(new URL("../../third-party/", import.meta.url));

/** The `dist` folder of the `onnxruntime-web` installed for the package at `packageJsonPath`. */
export function ortDistDir(packageJsonPath: string): string {
  return dirname(createRequire(packageJsonPath).resolve("onnxruntime-web"));
}

/** The committed notices for the `onnxruntime-web` version that `distDir` belongs to. */
async function noticesFor(distDir: string, noticesDir: string): Promise<string> {
  const { version } = JSON.parse(await readFile(join(distDir, "..", "package.json"), "utf8")) as { version: string };
  const name = `onnxruntime-${version}-ThirdPartyNotices.txt`;
  const path = join(noticesDir, name);
  try {
    await access(path);
  } catch {
    throw new Error(
      `third-party/${name} is missing: add ThirdPartyNotices.txt from microsoft/onnxruntime at tag v${version}, and update NOTICE`,
    );
  }
  return path;
}

/**
 * Copies the runtime files from `distDir` to `destDir`, with the notices of the libraries
 * inside them. Checks they all exist before copying any.
 */
export async function copyOrt(distDir: string, destDir: string, noticesDir = THIRD_PARTY): Promise<string[]> {
  for (const name of ORT_FILES) {
    try {
      await access(join(distDir, name));
    } catch {
      throw new Error(`onnxruntime-web is missing ${name} in ${distDir}`);
    }
  }
  const notices = await noticesFor(distDir, noticesDir);
  await mkdir(destDir, { recursive: true });
  for (const name of ORT_FILES) await copyFile(join(distDir, name), join(destDir, name));
  await copyFile(notices, join(destDir, ORT_NOTICES));
  return [...ORT_FILES, ORT_NOTICES];
}
