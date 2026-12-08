// The background's word list writer (AgDR-0025).
import { describe, expect, it, vi } from "vitest";
import { listenForWords, type WordsApi } from "../src/background/words.ts";

type Listener = Parameters<WordsApi["runtime"]["onMessage"]["addListener"]>[0];

function fakeApi(stored: Record<string, unknown> = {}, failWrite = false) {
  const store: Record<string, unknown> = { ...stored };
  let listener: Listener | undefined;
  const api: WordsApi = {
    runtime: { id: "ext", onMessage: { addListener: (added) => (listener = added) } },
    storage: {
      local: {
        get: async (key) => (key in store ? { [key]: store[key] } : {}),
        set: async (items) => {
          // Lets other writes start meanwhile, as storage does.
          await new Promise((resolve) => setTimeout(resolve, 1));
          if (failWrite) throw new Error("quota");
          Object.assign(store, items);
        },
      },
    },
  };
  listenForWords(api);
  const send = (message: unknown, sender: { id?: string; tab?: unknown } = { id: "ext", tab: { id: 1 } }) =>
    new Promise<{ result: boolean | undefined; response: unknown }>((resolve) => {
      let answered = false;
      const result = listener?.(message, sender, (response) => {
        answered = true;
        resolve({ result, response });
      });
      if (result !== true && !answered) resolve({ result, response: undefined });
    });
  return { store, send };
}

describe("listenForWords", () => {
  it("adds a word from a content script to storage.local and says so", async () => {
    const { store, send } = fakeApi({ words: ["teh"] });
    expect(await send({ type: "add-word", word: "الى" })).toEqual({ result: true, response: { added: true } });
    expect(store["words"]).toEqual(["teh", "الى"]);
  });

  it("keeps both words when two tabs add at once", async () => {
    const { store, send } = fakeApi();
    await Promise.all([send({ type: "add-word", word: "الى" }), send({ type: "add-word", word: "teh" })]);
    expect(store["words"]).toEqual(["الى", "teh"]);
  });

  it("adds nothing for a word already listed or one that isn't a word", async () => {
    const { store, send } = fakeApi({ words: ["الى"] });
    expect((await send({ type: "add-word", word: "الى" })).response).toEqual({ added: false });
    expect((await send({ type: "add-word", word: "a\nb" })).response).toEqual({ added: false });
    expect(store["words"]).toEqual(["الى"]);
  });

  it("leaves other messages and other senders alone", async () => {
    const { store, send } = fakeApi();
    expect(await send({ type: "ping" })).toEqual({ result: undefined, response: undefined });
    expect(await send({ type: "add-word", word: "x" }, { id: "other", tab: { id: 1 } })).toEqual({ result: undefined, response: undefined });
    expect(await send({ type: "add-word", word: "x" }, { id: "ext" })).toEqual({ result: undefined, response: undefined });
    expect(store["words"]).toBeUndefined();
  });

  it("answers not added when storage refuses, and the next write still runs", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { send } = fakeApi({}, true);
    expect((await send({ type: "add-word", word: "x" })).response).toEqual({ added: false });
    expect((await send({ type: "add-word", word: "y" })).response).toEqual({ added: false });
    expect(warn).toHaveBeenCalledWith("ArabicCheck: couldn't save the word list:", "quota");
    warn.mockRestore();
  });
});
