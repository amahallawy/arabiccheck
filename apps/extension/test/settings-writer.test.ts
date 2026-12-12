// The background's settings writer (AgDR-0025, AgDR-0027).
import { describe, expect, it, vi } from "vitest";
import { listenForSettings, type SettingsApi } from "../src/background/settings.ts";

type Listener = Parameters<SettingsApi["runtime"]["onMessage"]["addListener"]>[0];
type Sender = Parameters<Listener>[1];

const ORIGIN = "chrome-extension://ext/";
const CONTENT: Sender = { id: "ext", url: "https://example.com/", tab: { id: 1 } };
const POPUP: Sender = { id: "ext", url: `${ORIGIN}popup/popup.html` };
const OPTIONS: Sender = { id: "ext", url: `${ORIGIN}options/options.html`, tab: { id: 2 } };

function fakeApi(stored: Record<string, unknown> = {}, failWrite = false) {
  const store: Record<string, unknown> = { ...stored };
  let listener: Listener | undefined;
  const writes: Record<string, unknown>[] = [];
  const api: SettingsApi = {
    runtime: { id: "ext", getURL: (path) => `${ORIGIN}${path}`, onMessage: { addListener: (added) => (listener = added) } },
    storage: {
      local: {
        get: async (keys) => Object.fromEntries((typeof keys === "string" ? [keys] : keys).filter((k) => k in store).map((k) => [k, store[k]])),
        set: async (items) => {
          // Lets other writes start meanwhile, as storage does.
          await new Promise((resolve) => setTimeout(resolve, 1));
          if (failWrite) throw new Error("quota");
          writes.push(items);
          Object.assign(store, items);
        },
      },
    },
  };
  listenForSettings(api);
  const send = (message: unknown, sender: Sender = CONTENT) =>
    new Promise<{ result: boolean | undefined; response: unknown }>((resolve) => {
      let answered = false;
      const result = listener?.(message, sender, (response) => {
        answered = true;
        resolve({ result, response });
      });
      if (result !== true && !answered) resolve({ result, response: undefined });
    });
  return { store, writes, send };
}

describe("listenForSettings: the word list", () => {
  it("adds a word from a content script to storage.local and says so", async () => {
    const { store, send } = fakeApi({ words: ["teh"] });
    expect(await send({ type: "add-word", word: "الى" })).toEqual({ result: true, response: { changed: true } });
    expect(store["words"]).toEqual(["teh", "الى"]);
  });

  it("adds a word from the options page, and removes one", async () => {
    const { store, send } = fakeApi({ words: ["teh", "الى"] });
    expect((await send({ type: "add-word", word: "x" }, OPTIONS)).response).toEqual({ changed: true });
    expect((await send({ type: "remove-word", word: "teh" }, OPTIONS)).response).toEqual({ changed: true });
    expect(store["words"]).toEqual(["الى", "x"]);
  });

  it("keeps both words when two tabs add at once", async () => {
    const { store, send } = fakeApi();
    await Promise.all([send({ type: "add-word", word: "الى" }), send({ type: "add-word", word: "teh" })]);
    expect(store["words"]).toEqual(["الى", "teh"]);
  });

  it("changes nothing for a word already listed, one that isn't a word, or one that isn't listed", async () => {
    const { store, writes, send } = fakeApi({ words: ["الى"] });
    expect((await send({ type: "add-word", word: "الى" })).response).toEqual({ changed: false });
    expect((await send({ type: "add-word", word: "a\nb" })).response).toEqual({ changed: false });
    expect((await send({ type: "remove-word", word: "teh" }, OPTIONS)).response).toEqual({ changed: false });
    expect(store["words"]).toEqual(["الى"]);
    expect(writes).toEqual([]);
  });
});

describe("listenForSettings: the switches", () => {
  it("turns checking off and on everywhere from the popup", async () => {
    const { store, send } = fakeApi();
    expect((await send({ type: "set-enabled", enabled: false }, POPUP)).response).toEqual({ changed: true });
    expect(store["enabled"]).toBe(false);
    expect((await send({ type: "set-enabled", enabled: false }, POPUP)).response).toEqual({ changed: false });
    expect((await send({ type: "set-enabled", enabled: true }, POPUP)).response).toEqual({ changed: true });
    expect(store["enabled"]).toBe(true);
  });

  it("turns a site off by its normalized host name, and back on", async () => {
    const { store, send } = fakeApi({ disabledHosts: ["other.org"] });
    expect((await send({ type: "set-site", host: "Mail.Example.com.", enabled: false }, POPUP)).response).toEqual({ changed: true });
    expect(store["disabledHosts"]).toEqual(["other.org", "mail.example.com"]);
    expect((await send({ type: "set-site", host: "mail.example.com", enabled: false }, POPUP)).response).toEqual({ changed: false });
    expect((await send({ type: "set-site", host: "mail.example.com", enabled: true }, POPUP)).response).toEqual({ changed: true });
    expect(store["disabledHosts"]).toEqual(["other.org"]);
  });

  it("switches between strict MSA and relaxed from the options page (AgDR-0028)", async () => {
    const { store, send } = fakeApi();
    expect((await send({ type: "set-mode", mode: "relaxed" }, OPTIONS)).response).toEqual({ changed: true });
    expect(store["mode"]).toBe("relaxed");
    expect((await send({ type: "set-mode", mode: "relaxed" }, OPTIONS)).response).toEqual({ changed: false });
    expect((await send({ type: "set-mode", mode: "strict" }, OPTIONS)).response).toEqual({ changed: true });
    expect(store["mode"]).toBe("strict");
  });

  it("refuses a host that can't be one", async () => {
    const { store, send } = fakeApi();
    expect((await send({ type: "set-site", host: "not a host", enabled: false }, POPUP)).response).toEqual({ changed: false });
    expect(store["disabledHosts"]).toBeUndefined();
  });

  it("keeps the other settings when one changes", async () => {
    const { store, send } = fakeApi({ enabled: true, disabledHosts: ["a.com"], words: ["teh"] });
    await Promise.all([
      send({ type: "set-enabled", enabled: false }, POPUP),
      send({ type: "set-site", host: "b.com", enabled: false }, POPUP),
      send({ type: "add-word", word: "x" }),
    ]);
    expect(store).toEqual({ enabled: false, disabledHosts: ["a.com", "b.com"], words: ["teh", "x"] });
  });
});

describe("listenForSettings: senders", () => {
  it("lets a content script only add a word", async () => {
    const { store, send } = fakeApi({ words: ["teh"] });
    for (const write of [
      { type: "remove-word", word: "teh" },
      { type: "set-enabled", enabled: false },
      { type: "set-site", host: "example.com", enabled: false },
      { type: "set-mode", mode: "relaxed" },
    ]) {
      expect(await send(write, CONTENT), JSON.stringify(write)).toEqual({ result: undefined, response: undefined });
    }
    expect(store).toEqual({ words: ["teh"] });
  });

  it("leaves other messages, other extensions and senders that are neither alone", async () => {
    const { store, send } = fakeApi();
    expect(await send({ type: "ping" })).toEqual({ result: undefined, response: undefined });
    expect(await send({ type: "add-word", word: "x" }, { id: "other", url: "https://example.com/", tab: { id: 1 } })).toEqual({ result: undefined, response: undefined });
    expect(await send({ type: "set-enabled", enabled: false }, { id: "other", url: `${ORIGIN}popup/popup.html` })).toEqual({ result: undefined, response: undefined });
    expect(await send({ type: "add-word", word: "x" }, { id: "ext" })).toEqual({ result: undefined, response: undefined });
    expect(await send({ type: "set-enabled", enabled: false }, { id: "ext", url: "https://example.com/" })).toEqual({ result: undefined, response: undefined });
    expect(store).toEqual({});
  });

  it("answers not changed when storage refuses, and the next write still runs", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { send } = fakeApi({}, true);
    expect((await send({ type: "add-word", word: "x" })).response).toEqual({ changed: false });
    expect((await send({ type: "set-enabled", enabled: false }, POPUP)).response).toEqual({ changed: false });
    expect(warn).toHaveBeenCalledWith("ArabicCheck: couldn't save the settings:", "quota");
    warn.mockRestore();
  });
});
