// The content script's connection to the host (AgDR-0018, AgDR-0023).
import { describe, expect, it } from "vitest";
import { createHostClient, KEEP_ALIVE_MS, type ClientPort, type ClientRuntime } from "../src/content/host-client.ts";
import type { FromHost, ToHost } from "../src/shared/messages.ts";

function fakeRuntime(reply: unknown = { type: "host-ready" }) {
  const ports: (ClientPort & { sent: ToHost[]; deliver(message: unknown): void; close(): void; broken: boolean })[] = [];
  const asked: unknown[] = [];
  const runtime: ClientRuntime = {
    async sendMessage(message) {
      asked.push(message);
      return reply;
    },
    connect(info) {
      expect(info).toEqual({ name: "check" });
      const listeners: ((message: unknown) => void)[] = [];
      const closers: (() => void)[] = [];
      const port = {
        sent: [] as ToHost[],
        broken: false,
        postMessage(message: ToHost) {
          if (port.broken) throw new Error("Attempting to use a disconnected port object");
          port.sent.push(message);
        },
        onMessage: { addListener: (l: (message: unknown) => void) => listeners.push(l) },
        onDisconnect: { addListener: (l: () => void) => closers.push(l) },
        deliver: (message: unknown) => listeners.forEach((l) => l(message)),
        close: () => closers.forEach((c) => c()),
      };
      ports.push(port);
      return port;
    },
  };
  return { runtime, ports, asked };
}

function fakeTimers() {
  const running = new Map<number, () => void>();
  let next = 0;
  return {
    setInterval: (callback: () => void, ms: number) => {
      expect(ms).toBe(KEEP_ALIVE_MS);
      running.set(++next, callback);
      return next;
    },
    clearInterval: (handle: unknown) => running.delete(handle as number),
    fire: () => [...running.values()].forEach((callback) => callback()),
    get count() {
      return running.size;
    },
  };
}

function setup(reply?: unknown) {
  const fake = fakeRuntime(reply);
  const timers = fakeTimers();
  const received: FromHost[] = [];
  let disconnects = 0;
  const client = createHostClient(fake.runtime, {
    onMessage: (message) => received.push(message),
    onDisconnect: () => (disconnects += 1),
    setInterval: timers.setInterval,
    clearInterval: timers.clearInterval,
  });
  return { ...fake, timers, client, received, disconnects: () => disconnects };
}

describe("createHostClient", () => {
  it("asks ensure-host, then connects once, and sends checks on that port", async () => {
    const { client, ports, asked } = setup();
    expect(client.connected).toBe(false);
    await Promise.all([client.check({ field: "1", version: 1, text: "a" }), client.check({ field: "2", version: 1, text: "b" })]);
    expect(asked).toEqual([{ type: "ensure-host" }]);
    expect(ports).toHaveLength(1);
    expect(ports[0]?.sent).toEqual([
      { type: "check", field: "1", version: 1, text: "a" },
      { type: "check", field: "2", version: 1, text: "b" },
    ]);
    expect(client.connected).toBe(true);
  });

  it("passes the host's messages on", async () => {
    const { client, ports, received } = setup();
    await client.connect();
    ports[0]?.deliver({ type: "ready", lang: "ar", loadMs: 1 });
    ports[0]?.deliver("noise");
    expect(received).toEqual([{ type: "ready", lang: "ar", loadMs: 1 }]);
  });

  it("rejects when the host can't start or nothing answers", async () => {
    await expect(setup({ type: "host-error", message: "no offscreen" }).client.connect()).rejects.toThrow(
      "the checker host couldn't start: no offscreen",
    );
    await expect(setup(null).client.connect()).rejects.toThrow("the checker host didn't answer");
  });

  it("reports a disconnect, then connects again on the next check", async () => {
    const { client, ports, asked, disconnects, received } = setup();
    await client.connect();
    ports[0]?.close();
    expect(disconnects()).toBe(1);
    expect(client.connected).toBe(false);
    ports[0]?.deliver({ type: "ready", lang: "en", loadMs: 1 });
    expect(received).toEqual([]); // nothing from a port that has gone
    await client.check({ field: "1", version: 2, text: "again" });
    expect(asked).toHaveLength(2);
    expect(ports[1]?.sent).toEqual([{ type: "check", field: "1", version: 2, text: "again" }]);
  });

  it("connects again when the port turns out to be closed as a check is posted", async () => {
    const { client, ports, disconnects } = setup();
    await client.connect();
    ports[0]!.broken = true;
    await client.check({ field: "1", version: 1, text: "a" });
    expect(disconnects()).toBe(1);
    expect(ports[1]?.sent).toEqual([{ type: "check", field: "1", version: 1, text: "a" }]);
  });

  it("gives up after a second closed port", async () => {
    const fake = fakeRuntime();
    const client = createHostClient(
      { sendMessage: fake.runtime.sendMessage, connect: (info) => Object.assign(fake.runtime.connect(info), { broken: true }) },
      { onMessage: () => {}, onDisconnect: () => {} },
    );
    await expect(client.check({ field: "1", version: 1, text: "a" })).rejects.toThrow("couldn't reach the checker host");
  });

  it("posts keep-alive every 20 s while asked to and connected, and stops when told or disconnected", async () => {
    const { client, ports, timers } = setup();
    client.keepAlive(true);
    expect(timers.count).toBe(0); // no port yet: nothing to keep alive
    await client.connect();
    expect(timers.count).toBe(1);
    timers.fire();
    timers.fire();
    expect(ports[0]?.sent).toEqual([{ type: "keep-alive" }, { type: "keep-alive" }]);
    client.keepAlive(true);
    expect(timers.count).toBe(1);
    client.keepAlive(false);
    expect(timers.count).toBe(0);
    client.keepAlive(true);
    ports[0]?.close();
    expect(timers.count).toBe(0);
  });

  it("drops the port when a keep-alive can't be posted", async () => {
    const { client, ports, timers, disconnects } = setup();
    await client.connect();
    client.keepAlive(true);
    ports[0]!.broken = true;
    timers.fire();
    expect(disconnects()).toBe(1);
    expect(timers.count).toBe(0);
  });
});
