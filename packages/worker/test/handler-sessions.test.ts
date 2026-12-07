// Sessions, `close` and the order work is served in (AgDR-0018, AgDR-0023).
import type { Checker, Suggestion } from "@arabiccheck/core";
import { describe, expect, it } from "vitest";
import { createHandler } from "../src/handler.js";
import type { CheckMessage, FromWorker, InitMessage } from "../src/protocol.js";

const INIT: InitMessage = { type: "init", models: { en: "/models/en/", ar: "/models/ar/" } };

/** Lets every pending promise callback and timer of 0 ms run. */
const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

async function until(condition: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !condition(); i++) await tick();
  expect(condition()).toBe(true);
}

/** Arabic text naming a session with an Arabic letter (the Arabic checker sees only Arabic), so the log says whose work ran. */
const LETTERS: Readonly<Record<string, string>> = { a: "ا", b: "ب", s: "س", x: "خ" };
const text = (name: string): string => `نص ${LETTERS[name] ?? name}`;
const nameOf = (masked: string): string => {
  const letter = masked.trim().slice("نص ".length);
  return Object.keys(LETTERS).find((name) => LETTERS[name] === letter) ?? letter;
};

/**
 * An Arabic checker whose fast and deep checks log what they run ("fast a", "deep a", "stopped a"), and whose
 * deep check, while held, waits and polls `stale()` the way the real one does.
 */
function loggingChecker(options: { deepReady?: Promise<void> } = {}) {
  const log: string[] = [];
  let fastGate: Promise<void> = Promise.resolve();
  let deepHeld = false;
  const checker: Checker = {
    id: "fake-ar",
    lang: "ar",
    async check(masked) {
      log.push(`fast ${nameOf(masked)}`);
      await fastGate;
      return [];
    },
    async deepCheck(masked, _found, stale = () => false) {
      const name = nameOf(masked);
      log.push(`deep ${name}`);
      while (deepHeld) {
        if (stale()) {
          log.push(`stopped ${name}`);
          return undefined;
        }
        await tick();
      }
      return [] as Suggestion[];
    },
    ...(options.deepReady === undefined ? {} : { deepReady: options.deepReady }),
  };
  return {
    checker,
    log,
    holdFast() {
      let release!: () => void;
      fastGate = new Promise((resolve) => (release = resolve));
      return release;
    },
    holdDeep() {
      deepHeld = true;
      return () => {
        deepHeld = false;
      };
    },
  };
}

function setup(options: { deepReady?: Promise<void>; deep?: boolean } = {}) {
  const fake = loggingChecker(options);
  const ar: Checker =
    options.deep === false ? { id: fake.checker.id, lang: "ar", check: (t) => fake.checker.check(t) } : fake.checker;
  const posted: FromWorker[] = [];
  const handler = createHandler({ ar: async () => ar, en: async () => ({ id: "fake-en", lang: "en", check: async () => [] }) }, (m) =>
    posted.push(m),
  );
  const check = (session: string, version: number, extra: Partial<CheckMessage> = {}) =>
    handler.handle({ type: "check", version, text: text(session), session, ...extra });
  const replies = (type: "result" | "deep-result") =>
    posted.flatMap((m) => (m.type === type ? [`${m.session ?? ""}:${m.version}`] : []));
  return { ...fake, handler, posted, check, replies };
}

describe("createHandler, sessions (AgDR-0018)", () => {
  it("judges stale versions within a session only, and echoes the session", async () => {
    const { handler, check, replies } = setup({ deep: false });
    await handler.handle(INIT);
    await Promise.all([check("a", 1), check("b", 1), check("a", 2)]);
    expect(replies("result")).toEqual(["b:1", "a:2"]);
  });

  it("posts no session for a check without one, as the playground sends", async () => {
    const { handler, posted } = setup({ deep: false });
    await handler.handle(INIT);
    await handler.handle({ type: "check", version: 1, text: text("x") });
    expect(posted.find((m) => m.type === "result")).not.toHaveProperty("session");
  });

  it("drops a closed session's queued work, and posts nothing for its running check", async () => {
    const { handler, check, holdFast, log, replies } = setup({ deep: false });
    await handler.handle(INIT);
    const release = holdFast();
    const running = check("a", 1);
    await until(() => log.includes("fast a"));
    const queued = [check("b", 1), check("a", 2)];
    await handler.handle({ type: "close", session: "a" });
    release();
    await Promise.all([running, ...queued]);
    expect(replies("result")).toEqual(["b:1"]);
    expect(log).toEqual(["fast a", "fast b"]);
  });

  it("starts a closed session afresh if it checks again", async () => {
    const { handler, check, replies } = setup({ deep: false });
    await handler.handle(INIT);
    await check("a", 5);
    await handler.handle({ type: "close", session: "a" });
    await check("a", 1);
    expect(replies("result")).toEqual(["a:5", "a:1"]);
  });
});

describe("createHandler, fast before deep (AgDR-0018)", () => {
  it("serves every foreground fast check before any deep check", async () => {
    const { handler, check, log, replies } = setup();
    await handler.handle(INIT);
    await Promise.all([check("a", 1), check("b", 1)]);
    expect(log).toEqual(["fast a", "fast b", "deep a", "deep b"]);
    expect(replies("deep-result")).toEqual(["a:1", "b:1"]);
  });

  it("abandons a running deep check for a foreground fast check, then runs it again first", async () => {
    const { handler, check, holdDeep, log, replies } = setup();
    await handler.handle(INIT);
    const release = holdDeep();
    const first = check("a", 1);
    await until(() => log.includes("deep a"));
    const second = check("b", 1);
    await until(() => log.filter((line) => line === "deep a").length === 2);
    release();
    await Promise.all([first, second]);
    expect(log).toEqual(["fast a", "deep a", "stopped a", "fast b", "deep a", "deep b"]);
    expect(replies("deep-result")).toEqual(["a:1", "b:1"]);
  });

  it("drops an abandoned deep check whose session moved on", async () => {
    const { handler, check, holdDeep, log, replies } = setup();
    await handler.handle(INIT);
    const release = holdDeep();
    const first = check("a", 1);
    await until(() => log.includes("deep a"));
    const second = check("a", 2);
    await until(() => log.filter((line) => line === "deep a").length === 2);
    release();
    await Promise.all([first, second]);
    expect(log).toEqual(["fast a", "deep a", "stopped a", "fast a", "deep a"]);
    expect(replies("deep-result")).toEqual(["a:2"]);
  });

  it("runs background work only when no foreground work waits", async () => {
    const { handler, check, log, replies } = setup();
    await handler.handle(INIT);
    await Promise.all([check("s", 1, { background: true }), check("a", 1)]);
    expect(log).toEqual(["fast a", "deep a", "fast s", "deep s"]);
    expect(replies("deep-result")).toEqual(["a:1", "s:1"]);
  });

  it("stops a background deep check for foreground work, and finishes it afterwards", async () => {
    const { handler, check, holdDeep, log, replies } = setup();
    await handler.handle(INIT);
    const release = holdDeep();
    const sweep = check("s", 1, { background: true });
    await until(() => log.includes("deep s"));
    const typed = check("a", 1);
    await until(() => log.includes("deep a"));
    release();
    await Promise.all([sweep, typed]);
    expect(log).toEqual(["fast s", "deep s", "stopped s", "fast a", "deep a", "deep s"]);
    expect(replies("deep-result")).toEqual(["a:1", "s:1"]);
  });

  it("keeps a deep check that finished although a fast check arrived meanwhile", async () => {
    const posted: FromWorker[] = [];
    const runs: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const ar: Checker = {
      id: "fake-ar",
      lang: "ar",
      check: async (masked) => (runs.push(`fast ${nameOf(masked)}`), []),
      // Doesn't poll stale(): it finishes whatever arrives meanwhile.
      deepCheck: async (masked) => {
        runs.push(`deep ${nameOf(masked)}`);
        await gate;
        return [];
      },
    };
    const handler = createHandler({ ar: async () => ar, en: async () => ({ id: "fake-en", lang: "en", check: async () => [] }) }, (m) =>
      posted.push(m),
    );
    await handler.handle(INIT);
    const first = handler.handle({ type: "check", version: 1, text: text("a"), session: "a" });
    await until(() => runs.includes("deep a"));
    const second = handler.handle({ type: "check", version: 1, text: text("b"), session: "b" });
    await tick();
    release();
    await Promise.all([first, second]);
    expect(runs).toEqual(["fast a", "deep a", "fast b", "deep b"]);
    expect(posted.flatMap((m) => (m.type === "deep-result" ? [m.session] : []))).toEqual(["a", "b"]);
  });

  it("lets a foreground deep check finish while only background work waits", async () => {
    const { handler, check, holdDeep, log, replies } = setup();
    await handler.handle(INIT);
    const release = holdDeep();
    const typed = check("a", 1);
    await until(() => log.includes("deep a"));
    const sweep = check("s", 1, { background: true });
    await tick();
    release();
    await Promise.all([typed, sweep]);
    expect(log).toEqual(["fast a", "deep a", "fast s", "deep s"]);
    expect(replies("deep-result")).toEqual(["a:1", "s:1"]);
  });
});

describe("createHandler, a deep check's files fail (FR-016, AgDR-0023)", () => {
  it("reports the deep part once, and keeps the fast check of that language", async () => {
    const failed = Promise.reject(new Error("couldn't load known-words.txt from ar-known: its SHA-256 doesn't match"));
    const { handler, posted, check, log, replies } = setup({ deepReady: failed });
    await handler.handle(INIT);
    await tick();
    expect(posted.filter((m) => m.type === "ready" || m.type === "load-error")).toEqual([
      expect.objectContaining({ type: "ready", lang: "ar" }),
      expect.objectContaining({ type: "ready", lang: "en" }),
      {
        type: "load-error",
        lang: "ar",
        part: "deep",
        file: "known-words.txt",
        message: "couldn't load known-words.txt from ar-known: its SHA-256 doesn't match",
      },
    ]);
    await check("a", 1);
    expect(replies("result")).toEqual(["a:1"]);
    expect(posted.find((m) => m.type === "result")).not.toHaveProperty("deepPending");
    expect(replies("deep-result")).toEqual([]);
    expect(log).toEqual(["fast a"]);
  });

  it("posts nothing extra when the deep files load", async () => {
    const { handler, posted, check, replies } = setup({ deepReady: Promise.resolve() });
    await handler.handle(INIT);
    await check("a", 1);
    expect(posted.filter((m) => m.type === "load-error")).toEqual([]);
    expect(replies("deep-result")).toEqual(["a:1"]);
  });
});
