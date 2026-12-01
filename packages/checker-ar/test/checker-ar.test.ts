import { readFileSync } from "node:fs";
import type { Change, LoadOptions, TinyfixAr, WordJudgement } from "tinyfix-ar";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startModelServer, type ModelServer } from "../../../scripts/lib/model-server.js";
import {
  CHECKER_ID,
  SPELLER_ID,
  loadArabicChecker,
  spellSuggestions,
  toSuggestions,
  type ArabicChecker,
} from "../src/index.js";
import { readWordList } from "../src/spell.js";

const encoder = new TextEncoder();
/** A word list holding تشغيل and إلى, as vocab.txt and valid.u8 would. */
const FILES: Record<string, Uint8Array> = {
  "vocab.txt": encoder.encode("<pad>\nإلى\nتشغيل\nالسيارة\nيجب\nالى\n"),
  "valid.u8": Uint8Array.from([0, 1, 1, 1, 1, 0]),
};
const words = readWordList(new TextDecoder().decode(FILES["vocab.txt"]), FILES["valid.u8"]!);
/** A stand-in for reading the bundle's files; records which files were asked for. */
function fakeFiles(files: Record<string, Uint8Array> = FILES) {
  const asked: string[] = [];
  const read = async (file: string): Promise<Uint8Array> => {
    asked.push(file);
    const bytes = files[file];
    if (!bytes) throw new Error(`${file}: not found`);
    return bytes;
  };
  return { read, asked };
}

const change = (overrides: Partial<Change> = {}): Change => ({
  start: 5,
  end: 8,
  typed: "الى",
  replacement: "إلى",
  margin: 15.5,
  ...overrides,
});

const judgement = (overrides: Partial<WordJudgement> = {}): WordJudgement => ({
  start: 5,
  end: 8,
  typed: "الى",
  best: "إلى",
  margin: 15.5,
  kind: "hamza",
  misspelled: true,
  changes: true,
  ...overrides,
});

/** A stand-in for loadTinyfixAr that records its options and counts calls. */
function fakeLoader(changes: Change[], judgements: WordJudgement[]) {
  const calls = { judge: 0, options: undefined as LoadOptions | undefined };
  const load = async (options: LoadOptions): Promise<TinyfixAr> => {
    calls.options = options;
    return {
      fix: async (text) => ({ text, changes }),
      judge: async () => {
        calls.judge++;
        return judgements;
      },
      dispose: async () => {},
    };
  };
  return { load, calls };
}

describe("toSuggestions", () => {
  it("takes the change from fix() and the edit kind from the judgement with the same span", () => {
    expect(toSuggestions([change()], [judgement({ start: 0, end: 4, kind: "typo" }), judgement()])).toEqual([
      {
        start: 5,
        end: 8,
        typed: "الى",
        replacement: "إلى",
        lang: "ar",
        kind: "spelling",
        detail: "hamza",
        score: 15.5,
        scoreKind: "margin",
        checker: CHECKER_ID,
      },
    ]);
  });

  it("calls a change to a real word real-word", () => {
    expect(toSuggestions([change()], [judgement({ misspelled: false })])[0]?.kind).toBe("real-word");
  });

  it("leaves out the edit kind when the judgement's best word is not the replacement", () => {
    const [suggestion] = toSuggestions([change()], [judgement({ best: "الي", misspelled: true })]);
    expect(suggestion).not.toHaveProperty("detail");
    expect(suggestion?.kind).toBe("spelling"); // misspelled describes the typed word, so it still holds
  });

  it("falls back to real-word with no detail when no judgement matches the span", () => {
    const [suggestion] = toSuggestions([change()], []);
    expect(suggestion?.kind).toBe("real-word");
    expect(suggestion).not.toHaveProperty("detail");
  });
});

describe("spellSuggestions", () => {
  it("suggests a spelling fix for an Arabic word outside the vocabulary, at its span in the text", () => {
    expect(spellSuggestions("يجب تشفيل السيارة", words, [])).toEqual([
      {
        start: 4,
        end: 9,
        typed: "تشفيل",
        replacement: "تشغيل",
        lang: "ar",
        kind: "spelling",
        detail: "keyboard",
        score: 16,
        scoreKind: "rank",
        checker: SPELLER_ID,
      },
    ]);
  });

  it("leaves a word to the model when the model has already changed it", () => {
    expect(spellSuggestions("يجب تشفيل", words, [{ start: 4, end: 9 }])).toEqual([]);
  });

  it("suggests nothing for a word typed with diacritics or tatweel, so the user's marks are never dropped", () => {
    expect(spellSuggestions("يجب تَشفيل", words, [])).toEqual([]);
    expect(spellSuggestions("يجب تشـفيل", words, [])).toEqual([]);
  });

  it("keeps offsets exact around masked foreign text and punctuation", () => {
    const [s] = spellSuggestions("     ، تشفيل.", words, []);
    expect(s).toMatchObject({ start: 7, end: 12, typed: "تشفيل" });
  });

  it("counts offsets in UTF-16 code units after an emoji", () => {
    const [s] = spellSuggestions("😀 تشفيل", words, []);
    expect(s).toMatchObject({ start: 3, end: 8, typed: "تشفيل" });
  });

  it("leaves words in the vocabulary to the model, valid or a known misspelling", () => {
    expect(spellSuggestions("تشغيل الى", words, [])).toEqual([]);
  });

  it("names the speller and the word list it reads in its id", () => {
    expect(SPELLER_ID).toBe(`arabiccheck-spell@1+${CHECKER_ID}`);
  });
});

describe("loadArabicChecker", () => {
  it("passes the folders through and skips judge() when there is nothing to change", async () => {
    const { load, calls } = fakeLoader([], [judgement()]);
    const { read, asked } = fakeFiles();
    const checker = await loadArabicChecker({ baseUrl: "http://x/models/ar/", wasmPaths: "/ort/" }, load, read);
    expect(calls.options).toEqual({ baseUrl: "http://x/models/ar/", wasmPaths: "/ort/" });
    expect(asked.sort()).toEqual(["valid.u8", "vocab.txt"]);
    expect(checker).toMatchObject({ id: CHECKER_ID, lang: "ar" });
    expect(await checker.check("نص سليم")).toEqual([]);
    expect(calls.judge).toBe(0);
  });

  it("returns the model's changes and the speller's, in text order", async () => {
    const { load } = fakeLoader([change({ start: 5, end: 8 })], [judgement()]);
    const checker = await loadArabicChecker({ baseUrl: "http://x/models/ar/" }, load, fakeFiles().read);
    const suggestions = await checker.check("ذهبت الى تشفيل");
    expect(suggestions.map((s) => [s.typed, s.replacement, s.scoreKind])).toEqual([
      ["الى", "إلى", "margin"],
      ["تشفيل", "تشغيل", "rank"],
    ]);
  });

  it("names the file when the word list can't be read", async () => {
    const { load } = fakeLoader([], []);
    const { read } = fakeFiles({ "vocab.txt": FILES["vocab.txt"]! });
    await expect(loadArabicChecker({ baseUrl: "http://x/models/ar/" }, load, read)).rejects.toThrow(/valid\.u8/);
  });

  it("names the installed tinyfix-ar version in its id", () => {
    const installed = JSON.parse(
      readFileSync(new URL("../../../node_modules/tinyfix-ar/package.json", import.meta.url), "utf8"),
    ) as { version: string };
    expect(CHECKER_ID).toBe(`tinyfix-ar@${installed.version}`);
  });
});

describe("with the real model", () => {
  let server: ModelServer;
  let checker: ArabicChecker;
  beforeAll(async () => {
    server = await startModelServer();
    checker = await loadArabicChecker({ baseUrl: `${server.baseUrl}ar/` });
  });
  afterAll(async () => {
    await checker?.dispose();
    await server?.close();
  });

  it("fixes 'ذهبت الى المدرسه في الرياظ' with إلى, المدرسة and الرياض and their edit kinds", async () => {
    const suggestions = await checker.check("ذهبت الى المدرسه في الرياظ");
    expect(suggestions.map(({ typed, replacement, kind, detail }) => ({ typed, replacement, kind, detail }))).toEqual([
      { typed: "الى", replacement: "إلى", kind: "spelling", detail: "hamza" },
      { typed: "المدرسه", replacement: "المدرسة", kind: "spelling", detail: "taa_marbuta" },
      { typed: "الرياظ", replacement: "الرياض", kind: "spelling", detail: "sound_alike" },
    ]);
    expect(suggestions.map((s) => [s.start, s.end])).toEqual([
      [5, 8],
      [9, 16],
      [20, 26],
    ]);
  });

  it("leaves correct text alone", async () => {
    expect(await checker.check("ذهبت إلى المدرسة في الرياض")).toEqual([]);
  });

  it("spells words the model doesn't know: تشفيل → تشغيل, شركه → شركة, الحديقه → الحديقة", async () => {
    const suggestions = await checker.check("يجب تشفيل السيارة قبل زيارة الشركه والحديقه");
    expect(suggestions.map(({ typed, replacement, kind, detail }) => ({ typed, replacement, kind, detail }))).toEqual([
      { typed: "تشفيل", replacement: "تشغيل", kind: "spelling", detail: "keyboard" },
      { typed: "الشركه", replacement: "الشركة", kind: "spelling", detail: "taa_marbuta" },
      { typed: "والحديقه", replacement: "والحديقة", kind: "spelling", detail: "taa_marbuta" },
    ]);
  });

  it("adds under 50 ms to the check of a 100-word paragraph (SC-003 budget)", async () => {
    // The model's own time is measured in the browser build (the playground's footer); this is what spelling adds.
    const read = async (file: string) => new Uint8Array(await (await fetch(`${server.baseUrl}ar/${file}`)).arrayBuffer());
    const words = readWordList(new TextDecoder().decode(await read("vocab.txt")), await read("valid.u8"));
    const sentence = "ذهبت الى المدرسه في الصباح ثم تشفيل السيارة وزيارة الشركه والحديقه مع أصدقائي القدامى";
    const paragraph = Array.from({ length: 8 }, () => sentence).join(" ");
    spellSuggestions(paragraph, words, []); // warm up
    const started = performance.now();
    spellSuggestions(paragraph, words, []);
    expect(performance.now() - started).toBeLessThan(50);
  });

  it("names the file when the model can't be loaded", async () => {
    // The word list is read first, so its first file is the one named.
    await expect(loadArabicChecker({ baseUrl: `${server.baseUrl}missing/` })).rejects.toThrow(/vocab\.txt: HTTP 404/);
  });
});
