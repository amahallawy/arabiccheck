// ensure-host (AgDR-0018): Chrome / Edge open the offscreen document once; the answer waits for it.
import { describe, expect, it } from "vitest";
import { HOST_PAGE, listenForEnsureHost, offscreenHost, type EnsureHostRuntime, type OffscreenApi } from "../src/background/ensure-host.ts";

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

function fakeChrome(options: { existing?: number; failCreate?: Error } = {}) {
  let documents = options.existing ?? 0;
  const created: unknown[] = [];
  const asked: unknown[] = [];
  let release: (() => void) | undefined;
  const api: OffscreenApi = {
    runtime: {
      getURL: (path) => `chrome-extension://id/${path}`,
      async getContexts(filter) {
        asked.push(filter);
        await tick();
        return Array.from({ length: documents }, () => ({}));
      },
    },
    offscreen: {
      async createDocument(parameters) {
        created.push(parameters);
        if (options.failCreate) throw options.failCreate;
        await new Promise<void>((resolve) => (release = resolve));
        documents += 1;
      },
    },
  };
  return { api, created, asked, finishCreating: () => release?.() };
}

describe("offscreenHost", () => {
  it("creates the host document for workers when none is open", async () => {
    const { api, created, asked, finishCreating } = fakeChrome();
    const ensure = offscreenHost(api);
    const done = ensure();
    await tick();
    await tick();
    finishCreating();
    await done;
    expect(asked).toEqual([{ contextTypes: ["OFFSCREEN_DOCUMENT"], documentUrls: [`chrome-extension://id/${HOST_PAGE}`] }]);
    expect(created).toEqual([{ url: "host/host.html", reasons: ["WORKERS"], justification: expect.stringContaining("on this device") }]);
  });

  it("creates it once when two tabs ask at the same time, and not again once it is open", async () => {
    const { api, created, finishCreating } = fakeChrome();
    const ensure = offscreenHost(api);
    const both = Promise.all([ensure(), ensure()]);
    await tick();
    await tick();
    finishCreating();
    await both;
    await ensure();
    expect(created).toHaveLength(1);
  });

  it("creates nothing when the document is already open", async () => {
    const { api, created } = fakeChrome({ existing: 1 });
    await offscreenHost(api)();
    expect(created).toEqual([]);
  });

  it("rejects, and tries again next time, when creating fails", async () => {
    const { api, created } = fakeChrome({ failCreate: new Error("Only a single offscreen document may be created.") });
    const ensure = offscreenHost(api);
    await expect(ensure()).rejects.toThrow("single offscreen document");
    await expect(ensure()).rejects.toThrow("single offscreen document");
    expect(created).toHaveLength(2);
  });

  it("rejects in a browser without offscreen documents", async () => {
    await expect(offscreenHost({ runtime: { getURL: (path) => path } })()).rejects.toThrow("this browser has no offscreen documents");
  });
});

describe("listenForEnsureHost", () => {
  function listen(ensure: () => Promise<void>) {
    let listener!: Parameters<EnsureHostRuntime["onMessage"]["addListener"]>[0];
    listenForEnsureHost({ onMessage: { addListener: (l) => (listener = l) } }, ensure);
    return (message: unknown) => {
      const answers: unknown[] = [];
      const async = listener(message, {}, (answer) => answers.push(answer));
      return { async, answers };
    };
  }

  it("answers host-ready once the host exists", async () => {
    const send = listen(async () => {});
    const { async, answers } = send({ type: "ensure-host" });
    expect(async).toBe(true);
    await tick();
    expect(answers).toEqual([{ type: "host-ready" }]);
  });

  it("answers host-error with the reason when the host can't start", async () => {
    const send = listen(async () => {
      throw new Error("no offscreen");
    });
    const { answers } = send({ type: "ensure-host" });
    await tick();
    expect(answers).toEqual([{ type: "host-error", message: "no offscreen" }]);
  });

  it("leaves other messages to other listeners", () => {
    const send = listen(async () => {});
    expect(send({ type: "status" })).toEqual({ async: undefined, answers: [] });
  });
});
