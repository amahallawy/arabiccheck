import type { Suggestion } from "@arabiccheck/core";
import { readFileSync } from "node:fs";
import * as ort from "onnxruntime-web/wasm";
import { loadTinyfixAr, type Change, type LoadOptions, type TinyfixAr, type WordJudgement } from "tinyfix-ar";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { startModelServer, type ModelServer } from "../../../scripts/lib/model-server.js";
import {
  CHECKER_ID,
  DEEP_ID,
  SPELLER_ID,
  contextAsks,
  contextSuggestion,
  documentWords,
  loadArabicChecker,
  spellSuggestions,
  toSuggestions,
  unlessStale,
  type ArabicChecker,
} from "../src/index.js";
import { readWordList } from "../src/spell.js";

const encoder = new TextEncoder();
/** A word list holding تشغيل and إلى, as vocab.txt and valid.u8 would. */
const FILES: Record<string, Uint8Array> = {
  "vocab.txt": encoder.encode("<pad>\nإلى\nتشغيل\nالسيارة\nيجب\nالى\n"),
  "valid.u8": Uint8Array.from([0, 1, 1, 1, 1, 0]),
  "manifest.json": encoder.encode('{"left_window":16,"right_window":4,"candidates":9}'),
  "kinds.json": encoder.encode('{"typed":0,"hamza":1,"taa_marbuta":2,"alif_maqsura":3,"alif_fariqa":4,"sound_alike":6,"typo":8}'),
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
    expect(SPELLER_ID).toBe(`arabiccheck-spell@10+${CHECKER_ID}`);
  });
});

describe("contextAsks", () => {
  // قبل and قتل tie for قنل, so the speller leaves it to the model (#27).
  const tie = readWordList("<pad>\nقبل\nقتل\nذهب\nإلى\nالى\n", Uint8Array.from([0, 1, 1, 1, 1, 0]));

  it("asks about a word the speller left alone, reading the words around it with the fixes already made", () => {
    const fix = toSuggestions([change({ start: 8, end: 11 })], [judgement({ start: 8, end: 11 })]);
    const [asked, ...rest] = contextAsks("ذهب قنل الى البيت", tie, fix);
    expect(rest).toEqual([]);
    expect(asked).toEqual({
      ask: {
        tokens: ["ذهب", "قنل", "إلى", "البيت"],
        position: 1,
        candidates: [
          { word: "قبل", detail: "dots", rank: 2, seen: 0 },
          { word: "قتل", detail: "dots", rank: 3, seen: 0 },
        ],
      },
      start: 4,
      end: 7,
      typed: "قنل",
    });
  });

  it("skips a word that already has a suggestion, or was typed with diacritics or tatweel", () => {
    const own = toSuggestions([change({ start: 4, end: 7, typed: "قنل", replacement: "قبل" })], []);
    expect(contextAsks("ذهب قنل", tie, own)).toEqual([]);
    expect(contextAsks("ذهب قَنل", tie, [])).toEqual([]);
    expect(contextAsks("ذهب قنـل", tie, [])).toEqual([]);
  });

  it("doesn't ask about a form of a known verb that speaks about women (AgDR-0040)", () => {
    const listed = (vocab: string) => readWordList(vocab, new Uint8Array(vocab.split("\n").length).fill(1));
    expect(contextAsks("كتبن", listed("كتين\nكنبن"), [])).toHaveLength(1);
    expect(contextAsks("كتبن", listed("كتين\nكنبن\nيكتب"), [])).toEqual([]);
  });

  it("counts the listed words the text uses, leaving out words the check changes (#28)", () => {
    const texts = ["ذهب قبل الى البيت", "قبل قنل ذهب"];
    const fix = toSuggestions([change({ start: 8, end: 11 })], [judgement({ start: 8, end: 11 })]);
    const own = toSuggestions([change({ start: 0, end: 3, typed: "قبل", replacement: "قتل" })], []);
    expect(Object.fromEntries(documentWords(texts, tie, [fix, own]))).toEqual({ ذهب: 2, قبل: 1 });
  });

  it("hands each candidate how often the text uses it", () => {
    const [asked] = contextAsks("ذهب قنل", tie, [], (w) => (w === "قتل" ? 2 : 0));
    expect(asked?.ask.candidates.map((c) => [c.word, c.seen])).toEqual([
      ["قبل", 0],
      ["قتل", 2],
    ]);
  });

  it("makes the model's pick a spelling suggestion whose score is its lead", () => {
    const [asked] = contextAsks("ذهب قنل", tie, []);
    expect(contextSuggestion(asked!, { replacement: "قبل", detail: "dots", margin: 3.5 })).toEqual({
      start: 4,
      end: 7,
      typed: "قنل",
      replacement: "قبل",
      lang: "ar",
      kind: "spelling",
      detail: "dots",
      score: 3.5,
      scoreKind: "margin",
      checker: SPELLER_ID,
    });
  });
});

describe("loadArabicChecker", () => {
  it("passes the folder and its own runtime through, and skips judge() when there is nothing to change", async () => {
    const { load, calls } = fakeLoader([], [judgement()]);
    const { read, asked } = fakeFiles();
    const checker = await loadArabicChecker({ baseUrl: "http://x/models/ar/", wasmPaths: "/ort/" }, load, read);
    expect(calls.options?.baseUrl).toBe("http://x/models/ar/");
    expect(Object.keys(calls.options?.ort ?? {}).sort()).toEqual(["InferenceSession", "Tensor"]);
    expect(asked.sort()).toEqual(["kinds.json", "manifest.json", "valid.u8", "vocab.txt"]);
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

  it("names the file when the model's manifest or kinds can't be read (#27)", async () => {
    const { load } = fakeLoader([], []);
    const { "kinds.json": _, ...withoutKinds } = FILES;
    await expect(loadArabicChecker({ baseUrl: "http://x/models/ar/" }, load, fakeFiles(withoutKinds).read)).rejects.toThrow(
      /kinds\.json/,
    );
  });

  it("says so when a word needs the model but the stand-in model has no session", async () => {
    const { load } = fakeLoader([], []);
    const files = {
      ...FILES,
      "vocab.txt": encoder.encode("<pad>\nقبل\nقتل\n"),
      "valid.u8": Uint8Array.from([0, 1, 1]),
    };
    const checker = await loadArabicChecker({ baseUrl: "http://x/models/ar/" }, load, fakeFiles(files).read);
    await expect(checker.check("قنل")).rejects.toThrow(/no session/);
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

  it("leaves correct accusatives the model doesn't know alone: حقولا is never كقولا (#23)", async () => {
    expect(await checker.check("خلال الرحلة، شاهد حقولا خضراء واسعة ومزارع صغيرة.")).toEqual([]);
    expect(await checker.check("قدم الطالبان تقديما ممتازا، واستخدما وقتهما تقليلا للجهد.")).toEqual([]);
  });

  it("fixes the owner's two-dot mistakes, rarer words and two-letter-stem look-alikes (#24)", async () => {
    const fixes = async (text: string) => (await checker.check(text)).map(({ typed, replacement }) => `${typed} → ${replacement}`);
    expect(await fixes("فتح الحاسوب وبدأ يقرأ بتركيز شديد، محاولا فهم كل قكزة بوضوح.")).toEqual(["قكزة → فكرة"]);
    expect(await fixes("جلس بعض كبار السن على المقاعد يقرؤون الصحف أو يتباذلون أطراف الحديث.")).toEqual(["يتباذلون → يتبادلون"]);
    expect(await fixes("كانت الشمس دافئة وهت تستيقظ تدريجيا.")).toEqual(["وهت → وهي"]);
  });

  it("lets the sentence choose among the speller's candidates for the owner's words (#27)", async () => {
    const fixes = async (text: string) => (await checker.check(text)).map(({ typed, replacement }) => `${typed} → ${replacement}`);
    expect(await fixes("عندما وصل سامي إلى المحطة، انتظر بضع دقائق حتى توقفت الخاقلة أمامه.")).toEqual(["الخاقلة → الحافلة"]);
    expect(await fixes("وصل إلى وجهته في الموعد المحدد، والتقى بفريق العمل لمناقشة خطة المسزوع الجديد.")).toEqual([
      "المسزوع → المشروع",
    ]);
    const [pick] = await checker.check("حتى توقفت الخاقلة أمامه.");
    expect(pick).toMatchObject({ kind: "spelling", detail: "dots", scoreKind: "margin", checker: SPELLER_ID });
  });

  it("places the model's pick in a later sentence at its place in the whole text (#27)", async () => {
    const first = "ذهبت إلى المدرسة في الصباح.";
    const text = `${first} حتى توقفت الخاقلة أمامه.`;
    const [pick, ...rest] = await checker.check(text);
    expect(rest).toEqual([]);
    expect(pick).toMatchObject({ typed: "الخاقلة", replacement: "الحافلة" });
    expect(text.slice(pick!.start, pick!.end)).toBe("الخاقلة");
    expect(pick!.start).toBeGreaterThan(first.length);
  });

  it("gives a typo of a name the name the text uses elsewhere: شامن → سامي (#28)", async () => {
    const story = "خرج سامي من منزله في الصباح. قرر شامن أن يمشي قليلا قبل أن يركب الحافلة.";
    const fixes = (await checker.check(story)).map(({ typed, replacement }) => `${typed} → ${replacement}`);
    expect(fixes).toEqual(["شامن → سامي"]);
    // Alone, the sentence doesn't say the name, and nothing is remembered from the check before.
    expect(await checker.check("قرر شامن أن يمشي قليلا قبل أن يركب الحافلة.")).toEqual([]);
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

  it("checks a one-sentence text exactly as checking the whole text with fix() and judge() did", { timeout: 30_000 }, async () => {
    // Every eval case is one sentence, which is why `npm run eval` is unchanged (AgDR-0011). The model's picks
    // among the speller's candidates (AgDR-0014) only add suggestions; they run after, in a call of their own.
    // All of the owner's text, and every 4th case of the others, to keep this test short.
    const sets: [string, number][] = [
      ["ar-owner-text.jsonl", 1],
      ["ar-errors.jsonl", 4],
      ["ar-clean.jsonl", 4],
    ];
    const texts = sets.flatMap(([file, every]) =>
      readFileSync(new URL(`../../../eval/sets/${file}`, import.meta.url), "utf8")
        .split("\n")
        .filter((line) => line.trim() !== "")
        .filter((_, i) => i % every === 0)
        .map((line) => (JSON.parse(line) as { text: string }).text),
    );
    const read = async (file: string) => new Uint8Array(await (await fetch(`${server.baseUrl}ar/${file}`)).arrayBuffer());
    const words = readWordList(new TextDecoder().decode(await read("vocab.txt")), await read("valid.u8"));
    const whole = await loadTinyfixAr({ baseUrl: `${server.baseUrl}ar/` });
    try {
      for (const text of texts) {
        const { changes } = await whole.fix(text);
        const fixes = changes.length === 0 ? [] : toSuggestions(changes, await whole.judge(text));
        const before = [...fixes, ...spellSuggestions(text, words, changes)].sort((a, b) => a.start - b.start);
        const picked = (s: Suggestion) => s.checker === SPELLER_ID && s.scoreKind === "margin";
        expect((await checker.check(text)).filter((s) => !picked(s)), text).toEqual(before);
      }
    } finally {
      await whole.dispose();
    }
  });

  it("checks each sentence of a paragraph on its own, at its place in the text", async () => {
    const first = "ذهبت الى المدرسه في الصباح.";
    const second = "ثم ذهبت الى الرياظ.";
    const suggestions = await checker.check(`${first} ${second}`);
    expect(suggestions.map(({ typed, replacement, start, end }) => [typed, replacement, start, end])).toEqual([
      ["الى", "إلى", 5, 8],
      ["المدرسه", "المدرسة", 9, 16],
      ["الى", "إلى", first.length + 1 + 8, first.length + 1 + 11],
      ["الرياظ", "الرياض", first.length + 1 + 12, first.length + 1 + 18],
    ]);
  });

  it("checks a paragraph that repeats a sentence, giving each copy the same suggestions", { timeout: 10_000 }, async () => {
    const sentence = "ذهبت الى المدرسه في الصباح.";
    const suggestions = await checker.check(`${sentence} ${sentence} ${sentence}`);
    const step = sentence.length + 1;
    expect(suggestions.map(({ replacement, start }) => [replacement, start])).toEqual([
      ["إلى", 5],
      ["المدرسة", 9],
      ["إلى", step + 5],
      ["المدرسة", step + 9],
      ["إلى", 2 * step + 5],
      ["المدرسة", 2 * step + 9],
    ]);
  });

  it("runs the model a few times for a paragraph, not once per sentence and change", async () => {
    // The owner's text from #21: the first sentence of the first 7 groups, 105 words, 6 model changes.
    const owner = readFileSync(new URL("../../../eval/sets/ar-owner-text.jsonl", import.meta.url), "utf8")
      .split("\n")
      .filter((line) => line.trim() !== "")
      .map((line) => JSON.parse(line) as { id: string; text: string })
      .filter((c) => c.id.endsWith("-1"))
      .slice(0, 7)
      .map((c) => c.text)
      .join(" ");
    // onnxruntime-web's sessions share one class; its type only shows the factory.
    const sessions = (ort.InferenceSession as unknown as { prototype: ort.InferenceSession }).prototype;
    const runs = vi.spyOn(sessions, "run");
    try {
      await checker.check(owner);
      // fix() alone would make one pass per sentence and per change; the merged rounds make 3, and the model's
      // picks among the speller's candidates one more (AgDR-0014).
      expect(runs.mock.calls.length).toBeLessThanOrEqual(4);
    } finally {
      runs.mockRestore();
    }
  });

  it("names the file when the model can't be loaded", async () => {
    // The word list is read first, so its first file is the one named.
    await expect(loadArabicChecker({ baseUrl: `${server.baseUrl}missing/` })).rejects.toThrow(/vocab\.txt: HTTP 404/);
  });
});

describe("the deep check, with the real models (AgDR-0032)", () => {
  let server: ModelServer;
  let checker: ArabicChecker;
  const folders = () => ({
    baseUrl: `${server.baseUrl}ar/`,
    deepBaseUrl: `${server.baseUrl}ar-slips/`,
    piecesBaseUrl: `${server.baseUrl}ar-pieces/`,
    moreWordsBaseUrl: `${server.baseUrl}ar-words/`,
  });
  const deepOf = async (text: string) => (await checker.deepCheck!(text, await checker.check(text)))!;
  const added = (list: readonly Suggestion[]) => list.filter((s) => s.checker === DEEP_ID);
  beforeAll(async () => {
    server = await startModelServer();
    checker = await loadArabicChecker(folders());
  });
  afterAll(async () => {
    await checker?.dispose();
    await server?.close();
  });

  it("adds dot slips the fast check leaves, and keeps everything the fast check found", async () => {
    const text = "ذهبت الى المدرسه. طار العصفور فوق البيث القديم.";
    const fast = await checker.check(text);
    expect(fast.some((s) => s.typed === "البيث")).toBe(false);
    const all = (await checker.deepCheck!(text, fast))!;
    expect(all).toEqual(expect.arrayContaining([...fast]));
    expect(all).toContainEqual(
      expect.objectContaining({ typed: "البيث", replacement: "البيت", start: text.indexOf("البيث"), checker: DEEP_ID, lang: "ar" }),
    );
    for (const s of all) expect(text.slice(s.start, s.end)).toBe(s.typed);
    for (const s of added(all)) expect(fast.some((f) => f.start < s.end && s.start < f.end)).toBe(false);
  }, 60_000);

  it("leaves correct text and feminine forms with yaa alone", async () => {
    const cases = JSON.parse(readFileSync("training/slips/tests/feminine.json", "utf8")) as { sentence: string; feminine: string[] }[];
    for (const { sentence, feminine } of cases) {
      for (const s of await deepOf(sentence)) expect(feminine).not.toContain(s.typed);
    }
    expect(added(await deepOf("غلى الماء في الإبريق فصنعت كوبا من الشاي."))).toEqual([]);
  }, 60_000);

  it("gives an unchanged sentence its deep suggestions with the fast check, at its new place", async () => {
    const sentence = "طار العصفور فوق البيث القديم.";
    expect(added(await deepOf(sentence)).map((s) => s.replacement)).toEqual(["البيت"]);
    const moved = `عاد أبي. ${sentence} ثم أكل`;
    const fast = await checker.check(moved);
    expect(added(fast).map((s) => [s.typed, s.start])).toEqual([["البيث", moved.indexOf("البيث")]]);
    const all = (await checker.deepCheck!(moved, fast))!;
    expect(all.filter((s) => s.typed === "البيث")).toHaveLength(1);
  }, 60_000);

  it("drops the fast check's wrong changes, and keeps them dropped in an unchanged sentence (AgDR-0033)", async () => {
    const sentence = "اشترينا الخبز من متجر كارفور القريب.";
    const plain = await loadArabicChecker({ baseUrl: `${server.baseUrl}ar/` });
    try {
      expect((await plain.check(sentence)).map((s) => s.typed)).toContain("كارفور");
    } finally {
      await plain.dispose();
    }
    const typed = (list: readonly Suggestion[]) => list.map((s) => s.typed);
    expect(typed(await deepOf(sentence))).not.toContain("كارفور");
    const longer = `عاد أبي. ${sentence} ثم أكل`;
    const fast = await checker.check(longer);
    expect(typed(fast)).not.toContain("كارفور");
    // Its deep check knows what the fast check had found, so the word stays without a suggestion.
    expect(typed((await checker.deepCheck!(longer, fast))!)).not.toContain("كارفور");
    expect(typed(await checker.check(longer))).not.toContain("كارفور");
  }, 60_000);

  it("knows ض from ظ: finds what the fast check leaves, and drops none of its right fixes (AgDR-0035)", async () => {
    const pairs = async (text: string) => (await deepOf(text)).map((s) => [s.typed, s.replacement, s.checker === DEEP_ID]);
    expect(await pairs("جلسنا في الضل تحت الشجرة الكبيرة.")).toEqual([["الضل", "الظل", true]]);
    expect(await pairs("هطل المطر على الأرظ طوال الليل.")).toEqual([["الأرظ", "الأرض", false]]);
    expect(await pairs("ارتفع ظغط الماء في الأنابيب.")).toEqual([["ظغط", "ضغط", false]]);
    expect(await pairs("سمعنا ضجيج السيارات في الشارع.")).toEqual([]);
  }, 60_000);

  it("knows other letters that sound alike: finds what the fast check leaves, and drops none of its right fixes (AgDR-0036)", async () => {
    const pairs = async (text: string) => (await deepOf(text)).map((s) => [s.typed, s.replacement, s.checker === DEEP_ID]);
    expect(await pairs("سقط القلم على الأرد أمام المعلم.")).toEqual([["الأرد", "الأرض", true]]);
    expect(await pairs("قتب الطالب الدرس في دفتره.")).toEqual([["قتب", "كتب", true]]);
    expect(await pairs("شربت كوبا من الشاي في المتبخ.")).toEqual([["المتبخ", "المطبخ", false]]);
    expect(await pairs("اشترت أختي خاتما من الزهب.")).toEqual([["الزهب", "الذهب", false]]);
    expect(await pairs("جلس القط الصغير قرب باب المطبخ.")).toEqual([]);
  }, 60_000);

  it("finishes a word with a swapped letter and a missing hamza or ة, also in an unchanged sentence (AgDR-0037)", async () => {
    const pairs = (list: readonly Suggestion[]) => list.map((s) => [s.typed, s.replacement]);
    const sentence = "قرأت الكتب المزكوره في القائمة.";
    expect(pairs(await deepOf(sentence))).toEqual([["المزكوره", "المذكورة"]]);
    expect(pairs(await checker.check(`عاد أبي. ${sentence} ثم أكل`))).toContainEqual(["المزكوره", "المذكورة"]);
    // The second look may finish a change, never start one: these are correct.
    expect(pairs(await deepOf("أنتي ذهبتي إلى المدرصة أمس."))).toEqual([["المدرصة", "المدرسة"]]);
  }, 60_000);

  it("leaves words to and about women alone, in both checks (AgDR-0040)", async () => {
    for (const text of [
      "حددي الموعد ثم توقعي النتيجة.",
      "تكلمي بصوت أعلى من فضلك.",
      "وصلت المعلمات إلى المدرسة ودخلن الفصل ثم جلسن في الصف الأول.",
      "الطالبات كتبن الواجب وقرأن الدرس قبل النوم.",
      "يا سيدات اكتبن أسماءكن في الورقة.",
      "أنتن فزتن بالجائزة لأنكن عملتن بجد.",
      "انتظرن الحافلة ساعة كاملة ثم رجعن إلى البيت.",
    ]) {
      expect(await deepOf(text), text).toEqual([]);
    }
  });

  it("puts easy endings and hamzas right that the model never judges (AgDR-0041)", async () => {
    const pairs = async (text: string) => (await deepOf(text)).map((s) => [s.typed, s.replacement]);
    expect(await pairs("سافر أخي الي القاهرة أمس.")).toEqual([["الي", "إلى"]]);
    expect(await pairs("نظرت الطفلة الي وابتسمت لي.")).toEqual([["الي", "إلي"]]);
    expect(await pairs("رأيت الخيوط متداخله في الصندوق.")).toEqual([["متداخله", "متداخلة"]]);
    expect(await pairs("هذه اول مره أزور فيها البحر.")).toEqual([["اول", "أول"], ["مره", "مرة"]]);
    expect(await pairs("سكن العامل في منطقه بعيدة.")).toEqual([["منطقه", "منطقة"]]);
    expect(await pairs("هذه مدرسه ابتدائية.")).toEqual([["مدرسه", "مدرسة"]]);
    expect(await pairs("تغيرت حيانه بعد السفر.")).toEqual([["حيانه", "حياته"]]);
    // The deep check is sure of another word.
    expect(await pairs("عملت سنوات في منضمه دولية.")).toEqual([["منضمه", "منظمة"]]);
  });

  it("adds the hamza to an \"I\" verb only where a command can't stand (AgDR-0042)", async () => {
    const pairs = async (text: string) => (await deepOf(text)).map((s) => [s.typed, s.replacement]);
    expect(await pairs("طلب مني أن اشغل المحرك.")).toEqual([["اشغل", "أشغل"]]);
    expect(await pairs("لم انم جيدا أمس.")).toEqual([["انم", "أنم"]]);
    expect(await pairs("لا اعتقد ذلك.")).toEqual([["اعتقد", "أعتقد"]]);
    expect(await pairs("أنا اشترى الخبز كل يوم.")).toEqual([["اشترى", "أشتري"]]);
    for (const text of ["اشغل المحرك الآن.", "قلت له لا، اكتب بالقلم الأزرق.", "بعد أن انتقل الرجل إلى المدينة وجد عملا.", "لا باع ولا اشترى.", "بعد أن اهتز المبنى خرج الناس.", "قلت لهم أن اذهبوا إلى بيوتكم.", "غضب حتى احمر وجهه.", "أوحينا إلى موسى أن اضرب بعصاك.", "قبل أن انتشر الإسلام كانت القبائل متفرقة."]) {
      expect(await pairs(text), text).toEqual([]);
    }
  });

  it("writes إن after قال, unless a comma or a line stands between (AgDR-0045)", async () => {
    const pairs = async (text: string) => (await deepOf(text)).map((s) => [s.typed, s.replacement]);
    expect(await pairs("قال المدير أن الأمر بسيط.")).toEqual([["أن", "إن"]]);
    for (const text of ["قال المدير، أن الأمر بسيط.", "قال المدير\nأن الأمر بسيط.", "قال المدير أن، الأمر بسيط.", "والسبب كما قال المدير أن الأمر بسيط."]) {
      expect(await pairs(text), text).toEqual([]);
    }
  });

  it("adds the final ا to verbs about them, and leaves the city of Kano alone (AgDR-0044)", async () => {
    const pairs = async (text: string) => (await deepOf(text)).map((s) => [s.typed, s.replacement]);
    expect(await pairs("صفقو له طويلا.")).toEqual([["صفقو", "صفقوا"]]);
    expect(await pairs("لأنهم كانو متعبين جدا.")).toEqual([["كانو", "كانوا"]]);
    for (const text of ["وصل لاعبو المنتخب أمس.", "ولد في مدينة كانو النيجيرية.", "أهالي كانو يتحدثون الهوسا.", "وصلنا لكانو مساء.", "طالبو اللجوء ينتظرون.", "يدعو المدير إلى الاجتماع."]) {
      expect(await pairs(text), text).toEqual([]);
    }
  });

  it("leaves alone correct words that only look like them (AgDR-0041)", async () => {
    for (const text of [
      "اجتمع المقرر الخاص مع مقرره المساعد.",
      "بلغ مجموعه عشرين دينارا.",
      "عرف الرجل طريقه إلى البيت.",
      "زار علي أخاه في يونيه.",
      "لم يقنعني منطقه في هذه المسألة.",
      "يدافع الرجل عن قيمه ومبادئه.",
      "تدنى مستوى الطلاب كثيرا.",
      "امشي ببطء يا أمي حتى لا تقعي.",
      "اكتبها بخط واضح.",
      "ابعث الرسالة قبل الظهر.",
      "اخرجه من جيبك.",
      "البس معطفك فالجو بارد.",
      "اربطه بالشجرة حتى لا يهرب.",
      "صلى الشيخ في جامعه القريب من البيت.",
      "احترم التلميذ مدرسه كثيرا.",
      "القسم يؤدى أمام رئيس المحكمة.",
      "الامتحان يؤدى صباحا.",
      "استباحه الغزاة دون رحمة.",
      "رسمت الشكل على سطح مستوي.",
      "سنري أبناءنا ثمرة الصبر.",
    ]) {
      expect(await deepOf(text), text).toEqual([]);
    }
  });

  it("puts switched letters right, and م typed for ن (AgDR-0039)", async () => {
    const pairs = (list: readonly Suggestion[]) => list.map((s) => [s.typed, s.replacement]);
    // The fast check offers المديرة (the manager) here.
    const sentence = "عاد الأولاد من المدسرة بعد الظهر.";
    expect(pairs(await deepOf(sentence))).toEqual([["المدسرة", "المدرسة"]]);
    expect(pairs(await checker.check(`نعم! ${sentence} ثم أكل`))).toEqual([["المدسرة", "المدرسة"]]);
    expect(pairs(await deepOf("كتب الطالب بعض الكلنات في دفتره."))).toEqual([["الكلنات", "الكلمات"]]);
    // نعامل is a verb, not معامل; أنتي and ذهبتي are correct.
    expect(await deepOf("نعامل الضيوف باحترام ونقاوم الكسل ونعامل الجيران مثلهم.")).toEqual([]);
    for (const feminine of [
      "أنتي ذهبتي وكتبتي الدرس ونمتي مبكرا.",
      "اصنعي لنا الشاي من فضلك.",
      "أريد منك أن تقرري اليوم.",
      "لا تحطمي اللعبة يا ليلى.",
      "هل يمكنك أن تصممي لي شعارا؟",
      "سنذهب معكن إلى المتحف.",
      "أنتن أمهاتنا ونحن نفخر بكن.",
      "احلقن حول المعلمة.",
      "احملا الحقائب إلى السيارة.",
      "احكما بالعدل بين الناس.",
    ]) {
      expect(await deepOf(feminine), feminine).toEqual([]);
    }
  }, 60_000);

  it("knows words the vocabulary is missing: leaves them alone, and suggests them (AgDR-0034)", async () => {
    const { moreWordsBaseUrl: _, ...fewer } = folders();
    const without = await loadArabicChecker(fewer);
    const correct = "كانت التكاليف المتناقصة مفيدة للشركة.";
    const slip = "رأى الولد غصفورا على الشجرة.";
    try {
      expect((await without.check(correct)).map((s) => s.typed)).toContain("المتناقصة");
      expect(await checker.check(correct)).toEqual([]);
      expect(await deepOf(correct)).toEqual([]);
      expect(await without.deepCheck!(slip, await without.check(slip))).toEqual([]);
      expect((await deepOf(slip)).map((s) => [s.typed, s.replacement])).toEqual([["غصفورا", "عصفورا"]]);
    } finally {
      await without.dispose();
    }
  }, 60_000);

  it("names the file when the missing words can't be loaded", async () => {
    await expect(loadArabicChecker({ ...folders(), moreWordsBaseUrl: `${server.baseUrl}missing/` })).rejects.toThrow(/words\.gzip: HTTP 404/);
  });

  it("returns undefined when a newer check has made it stale", async () => {
    expect(await checker.deepCheck!("جلسنا تحت البيث.", [], () => true)).toBeUndefined();
  }, 60_000);

  it("names the file that can't load, or the missing folder, while the fast check still works", async () => {
    const { piecesBaseUrl: _, ...noPieces } = folders();
    const broken = await loadArabicChecker({ ...folders(), deepBaseUrl: `${server.baseUrl}missing/` });
    const withoutPieces = await loadArabicChecker(noPieces);
    const missingPieces = await loadArabicChecker({ ...folders(), piecesBaseUrl: `${server.baseUrl}missing/` });
    try {
      expect(await broken.check("ذهبت الى المدرسه")).not.toEqual([]);
      await expect(broken.deepCheck!("في التهار", [])).rejects.toThrow(/slips-int8\.onnx: HTTP 404/);
      await expect(withoutPieces.deepCheck!("في التهار", [])).rejects.toThrow(/set piecesBaseUrl/);
      await expect(missingPieces.deepCheck!("في التهار", [])).rejects.toThrow(/vocab\.txt: HTTP 404/);
    } finally {
      await Promise.all([broken, withoutPieces, missingPieces].map((c) => c.dispose()));
    }
  }, 60_000);

  it("has no deep check without a deep model folder", async () => {
    const plain = await loadArabicChecker({ baseUrl: `${server.baseUrl}ar/` });
    try {
      expect(plain.deepCheck).toBeUndefined();
    } finally {
      await plain.dispose();
    }
  }, 60_000);
});

describe("unlessStale", () => {
  it("resolves with the value when nothing is stale", async () => {
    expect(await unlessStale(Promise.resolve(7), () => false)).toBe(7);
  });

  it("gives up while the promise is pending, as soon as stale() turns true", async () => {
    let stale = false;
    const never = new Promise<number>(() => {});
    setTimeout(() => (stale = true), 5);
    expect(await unlessStale(never, () => stale, 1)).toBeUndefined();
  });

  it("returns undefined if stale() is true once the promise has settled", async () => {
    expect(await unlessStale(Promise.resolve(7), () => true)).toBeUndefined();
  });

  it("passes a rejection on when nothing is stale", async () => {
    await expect(unlessStale(Promise.reject(new Error("load failed")), () => false)).rejects.toThrow("load failed");
  });
});
