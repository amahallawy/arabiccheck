import { describe, expect, it } from "vitest";
import { isFromWorker, isToWorker } from "../src/protocol.js";

const models = { en: "/models/en/", ar: "/models/ar/" };

describe("isToWorker", () => {
  it("accepts init with or without deep model folders (AgDR-0016)", () => {
    expect(isToWorker({ type: "init", models })).toBe(true);
    expect(isToWorker({ type: "init", models, deepModels: { ar: "/models/ar-slips/" } })).toBe(true);
    expect(isToWorker({ type: "init", models, deepModels: {} })).toBe(true);
    expect(isToWorker({ type: "init", models, deepModels: { ar: "/models/ar-slips/" }, wordPieces: { ar: "/models/ar-pieces/" } })).toBe(true);
  });

  it("rejects deep model folders that aren't a language's string", () => {
    expect(isToWorker({ type: "init", models, deepModels: { fr: "/x/" } })).toBe(false);
    expect(isToWorker({ type: "init", models, deepModels: { ar: 1 } })).toBe(false);
    expect(isToWorker({ type: "init", models, deepModels: ["/x/"] })).toBe(false);
    expect(isToWorker({ type: "init", models, wordPieces: { ar: 1 } })).toBe(false);
    expect(isToWorker({ type: "init", models, moreWords: { ar: "/models/ar-words/" } })).toBe(true);
    expect(isToWorker({ type: "init", models, moreWords: { ar: 1 } })).toBe(false);
    expect(isToWorker({ type: "init", models, wordPieces: { fr: "/x/" } })).toBe(false);
  });

  it("accepts a check with a session and a background flag, and close with a session (AgDR-0023)", () => {
    expect(isToWorker({ type: "check", version: 1, text: "x", session: "3/1" })).toBe(true);
    expect(isToWorker({ type: "check", version: 1, text: "x", session: "3/1#sweep", background: true })).toBe(true);
    expect(isToWorker({ type: "close", session: "3/1" })).toBe(true);
  });

  it("accepts a check in strict or relaxed, and rejects any other mode (AgDR-0028)", () => {
    expect(isToWorker({ type: "check", version: 1, text: "x", mode: "strict" })).toBe(true);
    expect(isToWorker({ type: "check", version: 1, text: "x", mode: "relaxed" })).toBe(true);
    expect(isToWorker({ type: "check", version: 1, text: "x", mode: "loose" })).toBe(false);
    expect(isToWorker({ type: "check", version: 1, text: "x", mode: true })).toBe(false);
  });

  it("rejects a malformed session, background flag or close", () => {
    expect(isToWorker({ type: "check", version: 1, text: "x", session: 3 })).toBe(false);
    expect(isToWorker({ type: "check", version: 1, text: "x", background: "yes" })).toBe(false);
    expect(isToWorker({ type: "close" })).toBe(false);
    expect(isToWorker({ type: "close", session: null })).toBe(false);
  });
});

describe("isFromWorker", () => {
  const body = { version: 1, suggestions: [], timings: { totalMs: 1, byLang: {} }, errors: [] };

  it("accepts a deep result shaped like a result", () => {
    expect(isFromWorker({ type: "deep-result", ...body })).toBe(true);
    expect(isFromWorker({ type: "result", ...body, deepPending: true })).toBe(true);
  });

  it("rejects a deep result without its fields", () => {
    expect(isFromWorker({ type: "deep-result", version: 1 })).toBe(false);
  });

  it("accepts a result with its session, and a load-error of the deep part (AgDR-0023)", () => {
    expect(isFromWorker({ type: "result", ...body, session: "3/1" })).toBe(true);
    expect(isFromWorker({ type: "load-error", lang: "ar", part: "deep", message: "m" })).toBe(true);
  });

  it("rejects a session that isn't a string and a part other than deep", () => {
    expect(isFromWorker({ type: "deep-result", ...body, session: 3 })).toBe(false);
    expect(isFromWorker({ type: "load-error", lang: "ar", part: "fast", message: "m" })).toBe(false);
  });
});
