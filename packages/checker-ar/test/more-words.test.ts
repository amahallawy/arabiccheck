import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { MODELS_DIR } from "../../../scripts/lib/model-server.js";
import { readMoreWords, wordLookup } from "../src/more-words.js";

describe("wordLookup", () => {
  const list = ["ءاء", "بحر", "بحران", "بحرين", "شمس", "يوم"];
  const has = wordLookup(`${list.join("\n")}\n`);

  it("finds every word, wherever it stands in the list", () => {
    for (const word of list) expect(has(word)).toBe(true);
  });

  it("finds nothing else: not a word's start, a longer word, or one before, between or after the words", () => {
    for (const word of ["", "بح", "بحرا", "بحرينا", "شمسي", "ء", "تمر", "يومي", "ييي"]) expect(has(word)).toBe(false);
  });

  it("finds nothing written with other characters", () => {
    for (const word of ["abc", "بحر\n", "بحر\u0620", "بَحر", "\u06cc\u0648\u0645", "😀"]) expect(has(word)).toBe(false);
  });

  it("holds an empty list", () => {
    expect(wordLookup("")("بحر")).toBe(false);
  });

  it("refuses a list it can't have been built as", () => {
    expect(() => wordLookup("بحر\r\nشمس\r\n")).toThrow(/isn't an Arabic letter, at 3/);
    expect(() => wordLookup("بحر\nشمس")).toThrow(/doesn't end with a line break/);
  });
});

describe("readMoreWords", () => {
  it("unpacks a gzipped list", async () => {
    const has = await readMoreWords(gzipSync("بحر\nشمس\n"));
    expect([has("بحر"), has("شمس"), has("قمر")]).toEqual([true, true, false]);
  });

  it("fails on a file that isn't gzipped", async () => {
    await expect(readMoreWords(new TextEncoder().encode("بحر\n"))).rejects.toThrow();
  });

  it("agrees with the shipped list, word by word", async () => {
    const file = readFileSync(join(MODELS_DIR, "ar-words", "words.gzip"));
    const words = gunzipSync(file).toString("utf8").trimEnd().split("\n");
    const has = await readMoreWords(file);
    expect(words).toHaveLength(269_345);
    expect(words.every((word) => has(word))).toBe(true);
    const all = new Set(words);
    const near = words.filter((_, i) => i % 50 === 0).flatMap((word) => [word.slice(1), word.slice(0, -1), `${word}ا`]);
    expect(near.filter((word) => has(word) !== all.has(word))).toEqual([]);
  });

  it("holds none of the vocabulary's words", () => {
    const words = new Set(gunzipSync(readFileSync(join(MODELS_DIR, "ar-words", "words.gzip"))).toString("utf8").split("\n"));
    const vocabulary = readFileSync(join(MODELS_DIR, "ar", "vocab.txt"), "utf8").split("\n");
    expect(vocabulary.filter((word) => word !== "" && words.has(word))).toEqual([]);
  });
});
