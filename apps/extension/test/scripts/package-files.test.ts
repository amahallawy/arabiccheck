import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Lock } from "../../../../scripts/lib/lock.ts";
import {
  copyVerifiedModels,
  folderSize,
  manifestFiles,
  missingFiles,
  pageReferences,
} from "../../scripts/lib/package-files.ts";

const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex");

const lockFor = (files: Record<string, string>): Lock => ({
  schema: 1,
  sets: [
    {
      id: "en",
      package: "tinyfix@0.1.1",
      source: "https://huggingface.co/example/model",
      revision: "0".repeat(40),
      license: "MIT",
      files: Object.entries(files).map(([name, text]) => ({
        name,
        url: `https://huggingface.co/example/model/resolve/${"0".repeat(40)}/${name}`,
        size: Buffer.byteLength(text),
        sha256: sha256(text),
      })),
    },
  ],
});

let dir: string;
let from: string;
let to: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "ac-package-"));
  from = join(dir, "from");
  to = join(dir, "to");
  await mkdir(join(from, "en"), { recursive: true });
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("copyVerifiedModels", () => {
  it("copies every locked file that matches its size and hash", async () => {
    await writeFile(join(from, "en", "words.txt"), "the\nand\n");
    await writeFile(join(from, "en", "model.onnx"), "onnx");
    const copied = await copyVerifiedModels(lockFor({ "words.txt": "the\nand\n", "model.onnx": "onnx" }), from, to);
    expect(copied).toEqual(["en/words.txt", "en/model.onnx"]);
    expect(await readFile(join(to, "en", "words.txt"), "utf8")).toBe("the\nand\n");
  });

  it("refuses a file whose bytes differ from the lock", async () => {
    await writeFile(join(from, "en", "words.txt"), "thx\nand\n");
    await expect(copyVerifiedModels(lockFor({ "words.txt": "the\nand\n" }), from, to)).rejects.toThrow(
      "models/en/words.txt doesn't match models.lock.json",
    );
  });

  it("refuses a file whose size differs from the lock", async () => {
    await writeFile(join(from, "en", "words.txt"), "the\nand\nmore\n");
    await expect(copyVerifiedModels(lockFor({ "words.txt": "the\nand\n" }), from, to)).rejects.toThrow("doesn't match");
  });

  it("says to fetch the models when one is missing", async () => {
    await expect(copyVerifiedModels(lockFor({ "words.txt": "x" }), from, to)).rejects.toThrow(
      "models/en/words.txt is missing; run npm run fetch-models",
    );
  });
});

const MANIFEST = {
  default_locale: "en",
  background: { scripts: ["background.js"], type: "module" },
  content_scripts: [{ matches: ["<all_urls>"], js: ["content.js"], css: ["content.css"] }],
  action: { default_popup: "popup/popup.html" },
  options_ui: { page: "options/options.html" },
};

describe("manifestFiles", () => {
  it("lists every file the manifest names", () => {
    expect(manifestFiles(MANIFEST)).toEqual([
      "background.js",
      "content.js",
      "content.css",
      "popup/popup.html",
      "options/options.html",
      "_locales/en/messages.json",
    ]);
    expect(manifestFiles({ background: { service_worker: "background.js" } })).toEqual(["background.js"]);
  });

  it("lists nothing for a manifest that names nothing", () => {
    expect(manifestFiles({ background: "x", content_scripts: "x", action: [], options_ui: 1 })).toEqual([]);
  });
});

describe("pageReferences", () => {
  it("lists the package paths a page loads, and nothing from elsewhere", () => {
    const html = `<script type="module" crossorigin src="/assets/popup-a1.js"></script>
      <link rel="stylesheet" href="/assets/popup-b2.css?v=1"><link rel="icon" href="data:,">
      <a href="https://example.org/x">x</a><img src="//cdn.example/y.png"><a href="#top">top</a>`;
    expect(pageReferences(html)).toEqual(["assets/popup-a1.js", "assets/popup-b2.css"]);
  });
});

describe("missingFiles", () => {
  const put = async (path: string, text = "x"): Promise<void> => {
    await mkdir(join(to, path, ".."), { recursive: true });
    await writeFile(join(to, path), text);
  };

  it("finds nothing missing in a complete package", async () => {
    for (const path of ["background.js", "content.js", "content.css", "options/options.html", "_locales/en/messages.json", "worker.js"]) {
      await put(path);
    }
    await put("popup/popup.html", `<script src="/assets/popup.js"></script>`);
    await put("assets/popup.js");
    expect(await missingFiles(to, MANIFEST, ["worker.js"])).toEqual([]);
  });

  it("names each missing file, including those a page loads", async () => {
    await put("background.js");
    await put("popup/popup.html", `<script src="/assets/popup.js"></script>`);
    expect(await missingFiles(to, MANIFEST, ["host/host.html"])).toEqual([
      "content.js",
      "content.css",
      "options/options.html",
      "_locales/en/messages.json",
      "host/host.html",
      "assets/popup.js",
    ]);
  });
});

describe("folderSize", () => {
  it("adds up the files in every subfolder", async () => {
    await writeFile(join(from, "a.txt"), "12345");
    await writeFile(join(from, "en", "b.txt"), "123");
    expect(await folderSize(from)).toBe(8);
  });
});
