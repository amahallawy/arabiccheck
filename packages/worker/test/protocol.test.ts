import { describe, expect, it } from "vitest";
import { isFromWorker, isToWorker } from "../src/protocol.js";

const models = { en: "/models/en/", ar: "/models/ar/" };

describe("isToWorker", () => {
  it("accepts init with or without deep model folders (AgDR-0016)", () => {
    expect(isToWorker({ type: "init", models })).toBe(true);
    expect(isToWorker({ type: "init", models, deepModels: { ar: "/models/ar-deep/" } })).toBe(true);
    expect(isToWorker({ type: "init", models, deepModels: {} })).toBe(true);
    expect(isToWorker({ type: "init", models, deepModels: { ar: "/models/ar-deep/" }, knownWords: { ar: "/models/ar-known/" } })).toBe(true);
  });

  it("rejects deep model folders that aren't a language's string", () => {
    expect(isToWorker({ type: "init", models, deepModels: { fr: "/x/" } })).toBe(false);
    expect(isToWorker({ type: "init", models, deepModels: { ar: 1 } })).toBe(false);
    expect(isToWorker({ type: "init", models, deepModels: ["/x/"] })).toBe(false);
    expect(isToWorker({ type: "init", models, knownWords: { ar: 1 } })).toBe(false);
    expect(isToWorker({ type: "init", models, knownWords: { fr: "/x/" } })).toBe(false);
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
});
