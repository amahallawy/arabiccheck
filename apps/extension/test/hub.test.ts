// The checker host's logic (AgDR-0018, AgDR-0023): one worker for every port, sessions per field,
// statuses replayed, `close` when a port goes.
import type { FromWorker, InitMessage, ToWorker } from "@arabiccheck/worker";
import { describe, expect, it } from "vitest";
import { createHub, siteOf, type HubPort } from "../src/host/hub.ts";
import type { FromHost, SiteMessage } from "../src/shared/messages.ts";

const INIT: InitMessage = { type: "init", models: { en: "x/models/en/", ar: "x/models/ar/" } };

/** A port; `received` holds what the hub sent it apart from `site`, which goes to `sites`. */
function fakePort(name = "check", url?: string) {
  const received: FromHost[] = [];
  const sites: SiteMessage[] = [];
  const listeners: ((message: unknown) => void)[] = [];
  const closers: (() => void)[] = [];
  let closed = false;
  const port: HubPort & { received: FromHost[]; sites: SiteMessage[]; send(message: unknown): void; close(): void } = {
    name,
    ...(url === undefined ? {} : { sender: { tab: { url } } }),
    received,
    sites,
    postMessage(message) {
      if (closed) throw new Error("Attempting to use a disconnected port object");
      if (message.type === "site") sites.push(message);
      else received.push(message);
    },
    onMessage: { addListener: (listener) => listeners.push(listener) },
    onDisconnect: { addListener: (listener) => closers.push(listener) },
    send: (message) => listeners.forEach((listener) => listener(message)),
    close() {
      closed = true;
      closers.forEach((closer) => closer());
    },
  };
  return port;
}

function setup() {
  const workers: { sent: ToWorker[]; terminated: boolean; post(message: FromWorker): void; fail(message: string): void }[] = [];
  const hub = createHub({
    init: INIT,
    startWorker(onMessage, onError) {
      const worker = {
        sent: [] as ToWorker[],
        terminated: false,
        post: (message: FromWorker) => onMessage(message),
        fail: (message: string) => onError(message),
      };
      workers.push(worker);
      return {
        postMessage: (message) => worker.sent.push(message),
        terminate: () => {
          worker.terminated = true;
        },
      };
    },
  });
  return { hub, workers };
}

const check = (field: string, version: number, extra: object = {}) => ({ type: "check", field, version, text: `text of ${field}`, ...extra });
const result = (session: string, version: number, type: "result" | "deep-result" = "result"): FromWorker => ({
  type,
  version,
  session,
  suggestions: [],
  timings: { totalMs: 1, byLang: {} },
  errors: [],
});

describe("createHub", () => {
  it("starts no worker until the first check, then sends init before it (AgDR-0018)", () => {
    const { hub, workers } = setup();
    const port = fakePort();
    hub.connect(port);
    port.send({ type: "keep-alive" });
    expect(workers).toEqual([]);
    expect(hub.status()).toEqual({ type: "status", started: false, statuses: [], checks: 0 });
    port.send(check("1", 1));
    expect(workers).toHaveLength(1);
    expect(workers[0]?.sent).toEqual([INIT, { type: "check", version: 1, text: "text of 1", session: "1/1" }]);
    expect(hub.status().started).toBe(true);
  });

  it("serves every port from one worker, stamping each field's session", () => {
    const { hub, workers } = setup();
    const [a, b] = [fakePort(), fakePort()];
    hub.connect(a);
    hub.connect(b);
    a.send(check("1", 1));
    b.send(check("1", 1, { ignored: ["form"] }));
    a.send(check("2", 4, { background: true }));
    b.send(check("3", 1, { mode: "relaxed" }));
    expect(workers).toHaveLength(1);
    expect(workers[0]?.sent.slice(1)).toEqual([
      { type: "check", version: 1, text: "text of 1", session: "1/1" },
      { type: "check", version: 1, text: "text of 1", session: "2/1", ignored: ["form"] },
      { type: "check", version: 4, text: "text of 2", session: "1/2#sweep", background: true },
      { type: "check", version: 1, text: "text of 3", session: "2/3", mode: "relaxed" },
    ]);
  });

  it("sends each answer back to its own port, with the field instead of the session", () => {
    const { hub, workers } = setup();
    const [a, b] = [fakePort(), fakePort()];
    hub.connect(a);
    hub.connect(b);
    a.send(check("7", 1));
    b.send(check("7", 2));
    a.send(check("8", 1, { background: true }));
    workers[0]?.post(result("2/7", 2));
    workers[0]?.post(result("1/7", 1, "deep-result"));
    workers[0]?.post(result("1/8#sweep", 1));
    expect(b.received).toEqual([{ type: "result", version: 2, field: "7", suggestions: [], timings: { totalMs: 1, byLang: {} }, errors: [] }]);
    expect(a.received).toEqual([
      expect.objectContaining({ type: "deep-result", version: 1, field: "7" }),
      expect.objectContaining({ type: "result", version: 1, field: "8", background: true }),
    ]);
    expect(a.received[0]).not.toHaveProperty("session");
  });

  it("ignores ports of another name and malformed messages", () => {
    const { hub, workers } = setup();
    const other = fakePort("other");
    hub.connect(other);
    other.send(check("1", 1));
    const port = fakePort();
    hub.connect(port);
    port.send({ type: "check", field: 1, version: 1, text: "x" });
    port.send("check");
    expect(workers).toEqual([]);
  });

  it("drops answers for sessions it doesn't know, and messages that aren't the worker's", () => {
    const { hub, workers } = setup();
    const port = fakePort();
    hub.connect(port);
    port.send(check("1", 1));
    workers[0]?.post(result("9/9", 1));
    workers[0]?.post({ ...result("1/1", 1), session: undefined } as unknown as FromWorker);
    workers[0]?.post({ type: "nonsense" } as unknown as FromWorker);
    expect(port.received).toEqual([]);
  });

  it("sends close for each of a port's sessions when it disconnects, and nothing more to it", () => {
    const { hub, workers } = setup();
    const [a, b] = [fakePort(), fakePort()];
    hub.connect(a);
    hub.connect(b);
    a.send(check("1", 1));
    a.send(check("2", 1));
    a.send(check("2", 2));
    b.send(check("1", 1));
    a.close();
    expect(workers[0]?.sent.filter((m) => m.type === "close")).toEqual([
      { type: "close", session: "1/1" },
      { type: "close", session: "1/2" },
    ]);
    workers[0]?.post(result("1/1", 1));
    workers[0]?.post({ type: "ready", lang: "ar", loadMs: 5 });
    expect(a.received).toEqual([]);
    expect(b.received).toEqual([{ type: "ready", lang: "ar", loadMs: 5 }]);
  });

  it("sends statuses to every port, replays the last of each to new ports, and answers status", () => {
    const { hub, workers } = setup();
    const first = fakePort();
    hub.connect(first);
    first.send(check("1", 1));
    const deepFailed = { type: "load-error", lang: "ar", part: "deep", file: "known-words.txt", message: "SHA-256" } as const;
    workers[0]?.post({ type: "ready", lang: "ar", loadMs: 600 });
    workers[0]?.post({ type: "load-error", lang: "en", file: "words.txt", message: "SHA-256" });
    workers[0]?.post(deepFailed);
    expect(first.received).toHaveLength(3);
    const later = fakePort();
    hub.connect(later);
    expect(later.received).toEqual([
      { type: "ready", lang: "ar", loadMs: 600 },
      { type: "load-error", lang: "en", file: "words.txt", message: "SHA-256" },
      deepFailed,
    ]);
    expect(hub.status()).toEqual({ type: "status", started: true, statuses: later.received, checks: 1 });
  });

  it("keeps sending to other ports when posting to one fails", () => {
    const { hub, workers } = setup();
    const [gone, here] = [fakePort(), fakePort()];
    hub.connect(gone);
    hub.connect(here);
    here.send(check("1", 1));
    gone.postMessage = () => {
      throw new Error("disconnected");
    };
    workers[0]?.post({ type: "ready", lang: "en", loadMs: 1 });
    expect(here.received).toEqual([{ type: "ready", lang: "en", loadMs: 1 }]);
  });

  it("ignores a replaced worker's late error and messages", () => {
    const { hub, workers } = setup();
    const port = fakePort();
    hub.connect(port);
    port.send(check("1", 1));
    workers[0]?.fail("crashed");
    port.send(check("1", 2));
    const before = port.received.length;
    workers[0]?.fail("a late messageerror");
    workers[0]?.post({ type: "ready", lang: "ar", loadMs: 1 });
    workers[0]?.post(result("1/1", 2));
    expect(workers[1]?.terminated).toBe(false);
    expect(hub.status().started).toBe(true);
    expect(port.received).toHaveLength(before);
    workers[1]?.post(result("1/1", 2));
    expect(port.received.at(-1)).toMatchObject({ type: "result", version: 2, field: "1" });
  });

  it("reports a failed worker for both languages, tells every port its checks were lost, and starts a new one on the next check", () => {
    const { hub, workers } = setup();
    const port = fakePort();
    hub.connect(port);
    port.send(check("1", 1));
    workers[0]?.post({ type: "load-error", lang: "ar", part: "deep", message: "old" });
    workers[0]?.fail("its script failed to load");
    expect(workers[0]?.terminated).toBe(true);
    expect(port.received.slice(1)).toEqual([
      { type: "checks-lost" },
      { type: "load-error", lang: "ar", message: "the checker stopped: its script failed to load" },
      { type: "load-error", lang: "en", message: "the checker stopped: its script failed to load" },
    ]);
    expect(hub.status().started).toBe(false);
    port.send(check("1", 2));
    expect(workers).toHaveLength(2);
    expect(workers[1]?.sent[0]).toEqual(INIT);
    // The new worker reports its own deep check; the old one's failure is forgotten.
    expect(hub.status().statuses.some((s) => s.type === "load-error" && s.part === "deep")).toBe(false);
  });

  it("tells each new port its tab's site first, and counts every check it gets", () => {
    const { hub } = setup();
    const port = fakePort("check", "https://Mail.Example.com./inbox");
    hub.connect(port);
    expect(port.sites).toEqual([{ type: "site", host: "mail.example.com" }]);
    port.send(check("1", 1));
    port.send(check("1", 2, { background: true }));
    port.send({ type: "keep-alive" });
    port.send({ type: "check", field: 1 });
    expect(hub.status().checks).toBe(2);
  });

  it("sends no site when the tab's URL isn't shown, so a frame there stays paused (AgDR-0027)", () => {
    const { hub } = setup();
    const port = fakePort("check");
    hub.connect(port);
    expect(port.sites).toEqual([]);
  });
});

describe("siteOf", () => {
  it("is the tab's host name, normalized, or empty when it has none", () => {
    expect(siteOf("https://Docs.Example.org/x?y")).toBe("docs.example.org");
    expect(siteOf("http://127.0.0.1:8080/")).toBe("127.0.0.1");
    expect(siteOf("http://[::1]:8080/")).toBe("[::1]");
    expect(siteOf("file:///C:/notes.html")).toBe("");
    expect(siteOf("not a url")).toBe("");
    expect(siteOf(undefined)).toBe("");
  });
});
