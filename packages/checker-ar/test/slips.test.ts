import type { Suggestion } from "@arabiccheck/core";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as ort from "onnxruntime-web/wasm";
import { describe, expect, it, vi } from "vitest";
import { MODELS_DIR } from "../../../scripts/lib/model-server.js";
import {
  adds,
  bestWord,
  canBlock,
  changesPerson,
  createSlips,
  isCheckable,
  leadOf,
  letterIds,
  parts,
  Recent,
  REMEMBERED,
  score,
  tokens,
  type SlipsModel,
} from "../src/slips.js";
import { readWordPiece } from "../src/wordpiece.js";

const LETTERS = [..."ءآأؤإئابةتثجحخدذرزسشصضطظعغفقكلمنهوىي"];
const COLUMNS = 37;
const LEVELS = { realWord: 4, nonWord: 2, person: 5, block: 3 };
const one = (text: string) => tokens(text)[0]!;

describe("tokens", () => {
  it("splits words, numbers and symbols at their own offsets, dropping marks from the word only", () => {
    const text = "😀 قالَ: 12 PDF، جمـيل";
    const found = tokens(text);
    expect(found.map((t) => t.word)).toEqual(["😀", "قال", ":", "12", "PDF", "،", "جميل"]);
    for (const t of found) expect(text.slice(t.start, t.end)).toBe(t.typed);
  });

  it("checks only Arabic words of 2 to 16 letters typed without marks", () => {
    expect(isCheckable(one("كتاب"))).toBe(true);
    for (const text of ["و", "ا".repeat(17), "كتابٌ", "كتـاب", "book", "12", "پدر"]) expect(isCheckable(one(text))).toBe(false);
  });

  it("gives a token that isn't Arabic one id", () => {
    expect(letterIds("ءي")).toEqual([1, 36]);
    expect(letterIds("ا".repeat(20))).toHaveLength(16);
    expect([letterIds("٤٥"), letterIds("²"), letterIds("PDF"), letterIds("،")]).toEqual([[37], [37], [38], [39]]);
  });
});

describe("parts", () => {
  const words = (n: number) => Array.from({ length: n }, () => "كلمة").join(" ");
  it("ends a part at sentence punctuation from the 12th token on, and at 60 tokens", () => {
    expect(parts(tokens(`${words(5)}. ${words(5)}. ${words(3)}`)).map((p) => p.length)).toEqual([12, 3]);
    expect(parts(tokens(words(130))).map((p) => p.length)).toEqual([60, 60, 10]);
    expect(parts([])).toEqual([]);
  });
});

/** Log-probabilities for one word: `likely[i]` lists position i's letters and their scores; the rest get -20. */
function rows(likely: readonly Readonly<Record<string, number>>[]): Float32Array {
  const out = new Float32Array(16 * COLUMNS).fill(-20);
  likely.forEach((letters, i) => {
    for (const [letter, value] of Object.entries(letters)) out[i * COLUMNS + LETTERS.indexOf(letter) + 1] = value;
  });
  return out;
}

describe("bestWord", () => {
  const scores = rows([{ س: -3, ش: -0.5 }, { ج: -0.1 }, { ر: -0.1, ز: -2 }]);
  it("finds the likeliest dictionary word other than the typed one, and its lead", () => {
    const found = bestWord("سجر", scores, 0, (w) => ["سجر", "شجر", "شجز"].includes(w));
    expect(found?.other).toBe("شجر");
    expect(found?.lead).toBeCloseTo(2.5);
  });

  it("finds nothing when no other dictionary word is in reach", () => {
    expect(bestWord("سجر", scores, 0, (w) => w === "سجر")).toBeUndefined();
  });
});

describe("adds", () => {
  const dictionary = (w: string) => ["كتابه", "كتابة", "سجرة"].includes(w);
  it("holds a word in the dictionary to a higher level than one outside it", () => {
    expect(adds("سجرة", { other: "شجرة", lead: 3 }, dictionary, LEVELS)).toBe(false);
    expect(adds("سجرة", { other: "شجرة", lead: 4 }, dictionary, LEVELS)).toBe(true);
    expect(adds("سحزة", { other: "سجرة", lead: 3 }, dictionary, LEVELS)).toBe(true);
    expect(adds("سحزة", { other: "سجرة", lead: 1.9 }, dictionary, LEVELS)).toBe(false);
  });

  it("holds a change of the verb's person to its own level, even outside the dictionary", () => {
    expect(changesPerson("ونناشد", "وتناشد")).toBe(true);
    expect(changesPerson("كتاب", "كناب")).toBe(false);
    expect(adds("ونناشد", { other: "وتناشد", lead: 4.9 }, dictionary, LEVELS)).toBe(false);
    expect(adds("ونناشد", { other: "وتناشد", lead: 5 }, dictionary, LEVELS)).toBe(true);
  });

  it("changes only ة/ه or ى/ي when the typed word isn't in the dictionary", () => {
    expect(adds("كتابه", { other: "كتابة", lead: 9 }, dictionary, LEVELS)).toBe(false);
    expect(adds("مدرسه", { other: "مدرسة", lead: 9 }, dictionary, LEVELS)).toBe(true);
  });
});

describe("canBlock", () => {
  it("weighs a change of letters that keeps the length", () => {
    expect(canBlock(one("كارفور"), "كالفور")).toBe(true);
    expect(canBlock(one("الفوائض"), "الفوائد")).toBe(true);
    expect(canBlock(one("ضل"), "ظل")).toBe(true);
  });

  it("never weighs hamza, ة/ه or ى/ي alone, another length, or a word with marks", () => {
    const cases = [["ألان", "الآن"], ["وان", "وأن"], ["جنية", "جنيه"], ["مبني", "مبنى"], ["سئل", "سأل"], ["هوا", "هو"], ["قلبٌ", "كلب"]];
    for (const [typed, replacement] of cases) expect(canBlock(one(typed!), replacement!), typed).toBe(false);
  });

  it("weighs a change that mixes one of those with another letter", () => {
    expect(canBlock(one("مدرسه"), "مدرشة")).toBe(true);
  });
});

describe("leadOf", () => {
  it("is negative when the typed word is likelier", () => {
    const scores = rows([{ س: -0.5, ش: -4 }, { ر: 0 }]);
    expect(leadOf("سر", "شر", scores, 0)).toBeCloseTo(-3.5);
    expect(leadOf("شر", "سر", scores, 0)).toBeCloseTo(3.5);
  });
});

describe("Recent", () => {
  it("forgets what was used longest ago", () => {
    const recent = new Recent<number>(2);
    recent.set("a", 1);
    recent.set("b", 2);
    expect(recent.get("a")).toBe(1);
    recent.set("c", 3);
    expect([recent.get("a"), recent.get("b"), recent.get("c")]).toEqual([1, undefined, 3]);
  });

  it("makes room for a longer text, and gives it back", () => {
    const recent = new Recent<number>(2);
    recent.fit(3);
    for (const [i, key] of ["a", "b", "c"].entries()) recent.set(key, i);
    expect(recent.get("a")).toBe(0);
    recent.fit(1);
    recent.set("d", 3);
    expect(["a", "b", "c", "d"].map((key) => recent.get(key))).toEqual([0, undefined, undefined, 3]);
  });
});

describe("createSlips", () => {
  /** A model that wants ش for every س, and otherwise the typed letter. */
  function fakeModel() {
    const run = vi.fn(async (feeds: Record<string, { data: unknown; dims: readonly number[] }>) => {
      const { data, dims } = feeds["letters"]!;
      const ids = data as BigInt64Array;
      const out = new Float32Array(ids.length * COLUMNS).fill(-20);
      ids.forEach((id, i) => {
        const letter = Number(id);
        if (letter < 1 || letter > 36) return;
        const seen = LETTERS[letter - 1] === "س";
        out[i * COLUMNS + letter] = seen ? -6 : 0;
        if (seen) out[i * COLUMNS + letter + 1] = 0;
      });
      return { logprobs: { data: out, dims: [dims[0]!, dims[1]!, 16, COLUMNS] } };
    });
    const model = {
      ort: { Tensor: class { constructor(readonly type: string, readonly data: unknown, readonly dims: readonly number[]) {} } },
      session: { run, release: async () => undefined },
      wordPiece: { id: () => 1, pieces: () => [2] },
    } as unknown as SlipsModel;
    return { model, run };
  }
  const make = () => createSlips({ inDictionary: (w) => ["شجرة", "شمس"].includes(w), levels: LEVELS, id: "slips" });
  const change = (typed: string, replacement: string, start: number) =>
    ({ typed, replacement, start, end: start + typed.length, checker: "fast" }) as Suggestion;
  const at = (list: readonly Suggestion[] | undefined) => list?.map((s) => [s.typed, s.replacement, s.start]);

  it("suggests with offsets in the whole text, and leaves alone what the fast check took", async () => {
    const { model } = fakeModel();
    const text = "هذه سجرة. وتلك سجرة";
    const last = text.lastIndexOf("سجرة");
    expect(at(await make().check(model, text, []))).toEqual([["سجرة", "شجرة", 4], ["سجرة", "شجرة", last]]);
    const taken = change("سجرة", "سجره", 4);
    expect(at(await make().check(model, text, [taken]))).toEqual([["سجرة", "سجره", 4], ["سجرة", "شجرة", last]]);
  });

  it("runs the model only for parts it hasn't read, and remembers unchanged sentences", async () => {
    const { model, run } = fakeModel();
    const slips = make();
    expect(slips.remembered("هذه سجرة.", [])).toEqual([]);
    await slips.check(model, "هذه سجرة.", []);
    await slips.check(model, "هذه سجرة.", []);
    expect(run).toHaveBeenCalledTimes(1);
    expect(at(slips.remembered("نعم! هذه سجرة. وهذه", []))).toEqual([["سجرة", "شجرة", 9]]);
    const taken = change("سجرة", "سجره", 4);
    expect(slips.remembered("هذه سجرة.", [taken])).toEqual([taken]);
    expect(slips.remembered("هذه سجرة كبيرة.", [])).toEqual([]);
  });

  it("drops a fast-check change when the typed word is much likelier, and suggests nothing else there", async () => {
    const { model } = fakeModel();
    const text = "زار كارفور ورأى شجرة";
    const wrong = change("كارفور", "كالفور", 4);
    // The fake model prefers every typed letter by 20, but for س, where ش leads by 6.
    expect(await make().check(model, text, [wrong])).toEqual([]);
    const kept = [change("زار", "زاره", 0), change("ورأى", "ورأي", 11)];
    expect(await make().check(model, text, [kept[0]!, wrong, kept[1]!])).toEqual(kept);
    // The model wants شجرة for سجرة, but not enough to keep سجدة: then the word gets nothing, not even شجرة.
    const slips = createSlips({ inDictionary: (w) => w === "شجرة", levels: { ...LEVELS, block: 13 }, id: "slips" });
    expect(await slips.check(model, "هذه سجرة", [change("سجرة", "سجدة", 4)])).toEqual([]);
  });

  it("keeps a change the typed word doesn't lead by enough", async () => {
    const { model } = fakeModel();
    const slips = createSlips({ inDictionary: () => false, levels: { ...LEVELS, block: 21 }, id: "slips" });
    const text = "زار كارفور";
    expect(await slips.check(model, text, [change("كارفور", "كالفور", 4)])).toHaveLength(1);
  });

  it("doesn't bring a dropped change back in an unchanged sentence, unless the change is another one", async () => {
    const { model, run } = fakeModel();
    const slips = make();
    const wrong = change("كارفور", "كالفور", 4);
    await slips.check(model, "زار كارفور.", [wrong]);
    const longer = "نعم! زار كارفور. ثم";
    expect(slips.remembered(longer, [change("كارفور", "كالفور", 9)])).toEqual([]);
    expect(slips.remembered(longer, [change("كارفور", "كافور", 9)])).toHaveLength(1);
    // The same part again: read again only for a word it wasn't asked about, and then not a third time.
    expect(run).toHaveBeenCalledTimes(1);
    await slips.check(model, "زار كارفور.", [wrong]);
    expect(run).toHaveBeenCalledTimes(1);
    const another = change("كارفور", "كانفور", 4);
    expect(await slips.check(model, "زار كارفور.", [another])).toEqual([]);
    expect(run).toHaveBeenCalledTimes(2);
    await slips.check(model, "زار كارفور.", [another]);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("weighs each copy of a repeated part by its own changes", async () => {
    const { model } = fakeModel();
    const part = `${"كلمة ".repeat(11)}كارفور.`;
    const text = `${part} ${part}`;
    const [first, second] = [text.indexOf("كارفور"), text.lastIndexOf("كارفور")];
    const slips = make();
    expect(await slips.check(model, text, [change("كارفور", "كالفور", first), change("كارفور", "كانفور", second)])).toEqual([]);
    // The copies had different changes dropped, so neither is remembered.
    expect(slips.remembered(part, [change("كارفور", "كالفور", first)])).toHaveLength(1);
  });

  it("remembers every sentence of a text longer than its usual limit", async () => {
    const { model, run } = fakeModel();
    const slips = make();
    const text = Array.from({ length: REMEMBERED + 50 }, (_, i) => `${"هذه ".repeat(12)}${i} سجرة.`).join(" ");
    expect(await slips.check(model, text, [])).toHaveLength(REMEMBERED + 50);
    expect(slips.remembered(text, [])).toHaveLength(REMEMBERED + 50);
    run.mockClear();
    await slips.check(model, `${text} نعم`, []);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("remembers nothing for a repeated sentence whose copies got different answers", async () => {
    const { model, run } = fakeModel();
    const slips = make();
    const long = "هذه ".repeat(12);
    // The model reads the first copy with the sentence before it, and there finds nothing.
    run.mockImplementation(async (feeds) => {
      const { data, dims } = feeds["letters"]!;
      const ids = data as BigInt64Array;
      const [rowCount, width] = [dims[0]!, dims[1]!];
      const out = new Float32Array(ids.length * COLUMNS).fill(-20);
      ids.forEach((id, i) => {
        const letter = Number(id);
        if (letter < 1 || letter > 36) return;
        const row = Math.floor(i / (width * 16));
        const slip = LETTERS[letter - 1] === "س" && Number(ids[row * width * 16]) !== 37;
        out[i * COLUMNS + letter] = slip ? -6 : 0;
        if (slip) out[i * COLUMNS + letter + 1] = 0;
      });
      return { logprobs: { data: out, dims: [rowCount, width, 16, COLUMNS] } };
    });
    const text = `1 نعم. ${long}سجرة. ${long}سجرة.`;
    expect(await slips.check(model, text, [])).toHaveLength(1);
    expect(slips.remembered(text, [])).toEqual([]);
  });

  it("does not take a marked word for the same word typed plainly", async () => {
    const { model } = fakeModel();
    const slips = make();
    expect(await slips.check(model, "هذه سجرةٌ", [])).toEqual([]);
    expect(at(await slips.check(model, "هذه سجرة", []))).toEqual([["سجرة", "شجرة", 4]]);
  });

  it("stops between model calls when a newer check has come, keeping what it had read", async () => {
    const { model, run } = fakeModel();
    const text = Array.from({ length: 300 }, (_, i) => (i % 60 === 0 ? "سجرة" : "ا".repeat(2 + Math.floor(i / 60)))).join(" ");
    const slips = make();
    expect(await slips.check(model, text, [], () => run.mock.calls.length > 0)).toBeUndefined();
    expect(run).toHaveBeenCalledTimes(1);
    expect(await slips.check(model, text, [])).toHaveLength(5);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("says so when the model's output has another shape", async () => {
    const { model, run } = fakeModel();
    run.mockResolvedValueOnce({ logprobs: { data: new Float32Array(1), dims: [1] } });
    await expect(make().check(model, "هذه سجرة", [])).rejects.toThrow("didn't return logprobs");
  });

  it("finds nothing in an empty text without running the model", async () => {
    const { model, run } = fakeModel();
    expect(await make().check(model, "  ", [])).toEqual([]);
    expect(run).not.toHaveBeenCalled();
  });
});

describe("with the released model", () => {
  it("reads the 20 golden sentences as the training code does", async () => {
    const golden = JSON.parse(readFileSync("training/slips/tests/golden.json", "utf8")) as {
      model: { sha256: string };
      sentences: { text: string; tokens: { word: string; best: string | null; lead: number | null }[] }[];
    };
    const bytes = readFileSync(join(MODELS_DIR, "ar-slips", "slips-int8.onnx"));
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(golden.model.sha256);
    const valid = readFileSync(join(MODELS_DIR, "ar", "valid.u8"));
    const vocab = readFileSync(join(MODELS_DIR, "ar", "vocab.txt"), "utf8").split(/\r?\n/);
    const dictionary = new Set(vocab.filter((_, i) => valid[i] === 1));
    ort.env.wasm.numThreads = 1; // as the checker sets it
    const model = {
      ort,
      session: await ort.InferenceSession.create(bytes),
      wordPiece: readWordPiece(readFileSync(join(MODELS_DIR, "ar-pieces", "vocab.txt"), "utf8")),
    } as unknown as SlipsModel;
    let furthest = 0;
    for (const { text, tokens: expected } of golden.sentences) {
      const batch = parts(tokens(text));
      const { logprobs, at } = await score(model, batch);
      const found = batch.flatMap((part, p) =>
        part.map((t, i) => ({ word: t.word, ...(isCheckable(t) ? bestWord(t.word, logprobs, at(p, i), (w) => dictionary.has(w)) : {}) })),
      );
      expect(found.map((t) => t.word)).toEqual(expected.map((t) => t.word));
      found.forEach((t, i) => {
        const want = expected[i]!;
        expect(t.lead === undefined, t.word).toBe(want.lead === null);
        if (t.lead === undefined || want.lead === null) return;
        furthest = Math.max(furthest, Math.abs(t.lead - want.lead));
        if (want.lead > -5) expect(t.other, t.word).toBe(want.best);
      });
    }
    expect(furthest).toBeLessThan(0.05);

    // Read together, texts of different lengths get the answers they get alone, as when the checker batches parts.
    const mixed = golden.sentences.flatMap(({ text }) => parts(tokens(text)));
    const together = await score(model, mixed);
    let apart = 0;
    for (const [p, part] of mixed.entries()) {
      const alone = await score(model, [part]);
      part.forEach((t, i) => {
        if (!isCheckable(t)) return;
        for (let k = 0; k < t.word.length * COLUMNS; k++) {
          apart = Math.max(apart, Math.abs(together.logprobs[together.at(p, i) + k]! - alone.logprobs[alone.at(0, i) + k]!));
        }
      });
    }
    expect(apart).toBeLessThan(0.01);
  }, 60_000);
});
