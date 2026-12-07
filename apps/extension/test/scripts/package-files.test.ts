import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Lock } from "../../../../scripts/lib/lock.ts";
import { copyVerifiedModels, folderSize } from "../../scripts/lib/package-files.ts";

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

describe("folderSize", () => {
  it("adds up the files in every subfolder", async () => {
    await writeFile(join(from, "a.txt"), "12345");
    await writeFile(join(from, "en", "b.txt"), "123");
    expect(await folderSize(from)).toBe(8);
  });
});
