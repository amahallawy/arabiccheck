import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { copyOrt, ORT_FILES, ORT_NOTICES, ortDistDir } from "../lib/ort.ts";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "arabiccheck-ort-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** A stand-in for the installed package: `dist/` with the given files, and its package.json. */
async function installed(files: readonly string[], version = "9.9.9"): Promise<string> {
  const dist = join(dir, "dist");
  await mkdir(dist);
  await writeFile(join(dir, "package.json"), JSON.stringify({ version }));
  for (const name of files) await writeFile(join(dist, name), name);
  return dist;
}

/** A stand-in for third-party/, with the notices of one version. */
async function notices(version = "9.9.9"): Promise<string> {
  const folder = join(dir, "third-party");
  await mkdir(folder);
  await writeFile(join(folder, `onnxruntime-${version}-ThirdPartyNotices.txt`), `notices ${version}`);
  return folder;
}

describe("copyOrt", () => {
  it("copies only the single-threaded SIMD runtime files and their notices, creating the folder", async () => {
    const dist = await installed([...ORT_FILES, "ort-wasm-simd-threaded.jsep.wasm"]);
    const dest = join(dir, "public", "ort");
    expect(await copyOrt(dist, dest, await notices())).toEqual([...ORT_FILES, ORT_NOTICES]);
    expect(await readFile(join(dest, ORT_NOTICES), "utf8")).toBe("notices 9.9.9");
    for (const name of ORT_FILES) expect(await readFile(join(dest, name), "utf8")).toBe(name);
    expect(existsSync(join(dest, "ort-wasm-simd-threaded.jsep.wasm"))).toBe(false);
  });

  it("fails naming the file when the runtime is incomplete", async () => {
    const dist = await installed([ORT_FILES[0]]);
    await expect(copyOrt(dist, join(dir, "out"), await notices())).rejects.toThrow(ORT_FILES[1]);
  });

  it("copies nothing when the installed version's notices are missing", async () => {
    const dist = await installed(ORT_FILES, "9.9.10");
    const dest = join(dir, "out");
    await expect(copyOrt(dist, dest, await notices("9.9.9"))).rejects.toThrow("onnxruntime-9.9.10-ThirdPartyNotices.txt");
    expect(existsSync(dest)).toBe(false);
  });

  it("has the installed runtime's notices, and NOTICE names that version, the file and Eigen's source", async () => {
    const dist = ortDistDir(resolve("apps/playground/package.json"));
    const dest = join(dir, "ort");
    await copyOrt(dist, dest);
    const shipped = await readFile(join(dest, ORT_NOTICES));
    for (const library of ["abseil-cpp", "Eigen", "protobuf", "flatbuffers", "re2", "nlohmann/json", "SafeInt"]) {
      expect(shipped.toString("utf8")).toContain(library);
    }
    // Microsoft's file at tag v1.31.1, unchanged. A new runtime version needs its own file and hash.
    expect(createHash("sha256").update(shipped).digest("hex")).toBe(
      "143764b952fdb1a7c69ce653bfba74a7744d6a8a573bfb73e235fba356c83de3",
    );
    const { version } = JSON.parse(await readFile(join(dist, "..", "package.json"), "utf8")) as { version: string };
    const notice = await readFile(resolve("NOTICE"), "utf8");
    expect(notice).toContain(`onnxruntime-web ${version}`);
    expect(notice).toContain(`/ort/${ORT_NOTICES}`);
    expect(notice).toContain("https://github.com/eigen-mirror/eigen/");
    // Notices Microsoft's file leaves out: musl, utf8_range, two parts of nlohmann/json, RE2's rune.cc.
    for (const holder of ["Rich Felker", "Yibo Cai", "Björn Hoehrmann", "Florian Loitsch", "Lucent Technologies"]) {
      expect(notice).toContain(holder);
    }
  });
});

describe("ortDistDir", () => {
  it("finds the installed onnxruntime-web dist folder from the playground package", () => {
    const dist = ortDistDir(resolve("apps/playground/package.json"));
    for (const name of ORT_FILES) expect(existsSync(join(dist, name))).toBe(true);
  });
});
