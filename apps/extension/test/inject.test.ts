// The content script put into tabs open at install or update (AgDR-0024).
import { describe, expect, it, vi } from "vitest";
import { injectIntoOpenTabs, injectOnInstall, type InjectApi } from "../src/background/inject.ts";

type Tab = { readonly id?: number; readonly url?: string; readonly discarded?: boolean };

function fakeApi(tabs: Tab[] | Error, refuse: number[] = []) {
  const injected: { tabId: number; allFrames?: boolean; files: readonly string[] }[] = [];
  const listeners: ((details: { readonly reason: string }) => void)[] = [];
  const api: InjectApi & { runtime: { onInstalled: { addListener(listener: (details: { readonly reason: string }) => void): void } } } = {
    tabs: { query: async () => (tabs instanceof Error ? Promise.reject(tabs) : tabs) },
    scripting: {
      async executeScript({ target, files }) {
        if (refuse.includes(target.tabId)) throw new Error("Cannot access contents of the page");
        injected.push({ tabId: target.tabId, ...(target.allFrames === undefined ? {} : { allFrames: target.allFrames }), files });
      },
    },
    runtime: { onInstalled: { addListener: (listener) => listeners.push(listener) } },
  };
  return { api, injected, install: (reason: string) => listeners.forEach((listener) => listener({ reason })) };
}

describe("injectIntoOpenTabs", () => {
  it("runs content.js in every frame of each web or file tab, skipping discarded ones and others", async () => {
    const { api, injected } = fakeApi([
      { id: 1, url: "https://mail.example.com/" },
      { id: 2, url: "http://127.0.0.1:8000/test-page/" },
      { id: 3, url: "file:///C:/notes.html" },
      { id: 4, url: "chrome://settings/" },
      { id: 5, url: "about:blank" },
      { id: 6, url: "https://example.org/", discarded: true },
      { url: "https://no-id.example/" },
      { id: 7 },
    ]);
    expect(await injectIntoOpenTabs(api)).toBe(3);
    expect(injected).toEqual([1, 2, 3].map((tabId) => ({ tabId, allFrames: true, files: ["content.js"] })));
  });

  it("goes on past tabs that refuse, and counts only those that took it", async () => {
    const { api, injected } = fakeApi([{ id: 1, url: "https://chromewebstore.google.com/" }, { id: 2, url: "https://example.com/" }], [1]);
    expect(await injectIntoOpenTabs(api)).toBe(1);
    expect(injected.map((i) => i.tabId)).toEqual([2]);
  });
});

describe("injectOnInstall", () => {
  it("injects after an install or an update only", async () => {
    const { api, injected, install } = fakeApi([{ id: 9, url: "https://example.com/" }]);
    injectOnInstall(api);
    install("browser_update");
    install("chrome_update");
    install("shared_module_update");
    await vi.waitFor(() => expect(injected).toEqual([]));
    install("install");
    await vi.waitFor(() => expect(injected).toHaveLength(1));
    install("update");
    await vi.waitFor(() => expect(injected).toHaveLength(2));
  });

  it("says once in the console when the tabs can't be listed", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { api, install } = fakeApi(new Error("no tabs"));
    injectOnInstall(api);
    install("install");
    await vi.waitFor(() => expect(warn).toHaveBeenCalledWith("ArabicCheck: couldn't reach open tabs:", "no tabs"));
    warn.mockRestore();
  });
});
