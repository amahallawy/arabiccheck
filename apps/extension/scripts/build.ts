// Builds the extension into dist/chrome (Chrome and Edge) and dist/firefox from one source
// (AgDR-0021, AgDR-0022). Run the root `npm run build` first, so the workspace packages'
// dist/ exists, and `npm run fetch-models`, so the verified models are on disk.
import { copyFile, cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build, type InlineConfig } from "vite";
import { parseLock } from "../../../scripts/lib/lock.ts";
import { copyOrt, ortDistDir } from "../../../scripts/lib/ort.ts";
import { BROWSERS, manifestFor, type Browser } from "./lib/manifest.ts";
import { MAX_PACKAGE_BYTES, copyVerifiedModels, folderSize, missingFiles } from "./lib/package-files.ts";

const app = fileURLToPath(new URL("../", import.meta.url));
const repo = fileURLToPath(new URL("../../../", import.meta.url));
const src = join(app, "src");

// As in the playground (AgDR-0007): the runtime build that loads its .mjs and .wasm from
// `wasmPaths` (ort/), so no second copy of the .wasm lands in assets/. Setting conditions
// replaces Vite's defaults, so they follow ours.
const CONDITIONS = ["onnxruntime-web-use-extern-wasm", "module", "browser", "development|production"];

interface Entry {
  /** Relative to src/. */
  readonly input: string;
  /** The file name for a script entry; HTML pages keep their path under src/. */
  readonly output?: string;
  /** Content scripts can't be ES modules. */
  readonly format: "es" | "iife";
}

function entries(browser: Browser): Entry[] {
  return [
    { input: "popup/popup.html", format: "es" },
    { input: "options/options.html", format: "es" },
    ...(browser === "chrome" ? [{ input: "host/host.html", format: "es" } as const] : []),
    {
      input: browser === "chrome" ? "background/background.ts" : "background/firefox.ts",
      output: "background.js",
      format: "es",
    },
    { input: "host/checker.worker.ts", output: "checker-worker.js", format: "es" },
    { input: "content/content.ts", output: "content.js", format: "iife" },
  ];
}

function viteConfig(entry: Entry, outDir: string): InlineConfig {
  return {
    configFile: false,
    root: src,
    // Extension pages live at the package root, so absolute paths work from any page.
    base: "/",
    publicDir: false,
    logLevel: "warn",
    resolve: { conditions: CONDITIONS },
    build: {
      outDir,
      emptyOutDir: false,
      // Readable as built: addons.mozilla.org reviews the code it is given (AgDR-0021).
      minify: false,
      target: "es2022",
      modulePreload: false,
      reportCompressedSize: false,
      rolldownOptions: {
        input: join(src, entry.input),
        output: entry.output === undefined ? { format: entry.format } : { format: entry.format, entryFileNames: entry.output },
      },
    },
  };
}

async function buildFor(browser: Browser, version: string, baseManifest: unknown, lockText: string): Promise<number> {
  const out = join(app, "dist", browser);
  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  for (const entry of entries(browser)) await build(viteConfig(entry, out));

  const models = await copyVerifiedModels(
    parseLock(JSON.parse(lockText)),
    join(repo, "apps", "playground", "public", "models"),
    join(out, "models"),
  );
  // The lock travels with the models: Part C checks every model's hash against it before use.
  await writeFile(join(out, "models", "lock.json"), lockText);
  await copyOrt(ortDistDir(join(app, "package.json")), join(out, "ort"));
  await cp(join(app, "_locales"), join(out, "_locales"), { recursive: true });
  await copyFile(join(repo, "NOTICE"), join(out, "NOTICE"));
  await copyFile(join(repo, "LICENSE"), join(out, "LICENSE"));
  const manifest = manifestFor(baseManifest, browser, version);
  await writeFile(join(out, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);

  const missing = await missingFiles(out, manifest, entries(browser).map((entry) => entry.output ?? entry.input));
  if (missing.length > 0) throw new Error(`dist/${browser} is missing ${missing.join(", ")}`);

  const bytes = await folderSize(out);
  console.log(`extension: dist/${browser}, ${models.length} model files, ${(bytes / 1_000_000).toFixed(1)} MB unpacked`);
  if (bytes >= MAX_PACKAGE_BYTES) {
    throw new Error(`dist/${browser} is ${bytes} bytes; SC-004 allows under ${MAX_PACKAGE_BYTES}`);
  }
  return bytes;
}

try {
  const { version } = JSON.parse(await readFile(join(repo, "package.json"), "utf8")) as { version: string };
  const baseManifest = JSON.parse(await readFile(join(app, "manifest.base.json"), "utf8")) as unknown;
  const lockText = await readFile(join(repo, "models.lock.json"), "utf8");
  for (const browser of BROWSERS) await buildFor(browser, version, baseManifest, lockText);
} catch (error) {
  console.error(`extension build failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
