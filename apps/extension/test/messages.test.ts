import { describe, expect, it } from "vitest";
import { isAddWord, isEnsureHost, isEnsureHostReply, isFromHost, isOpenCard, isPing, isStatusRequest, isToHost } from "../src/shared/messages.ts";

describe("isPing", () => {
  it("accepts a ping", () => {
    expect(isPing({ type: "ping" })).toBe(true);
  });

  it("refuses anything else", () => {
    for (const other of [null, undefined, "ping", 1, [], {}, { type: "pong" }, { type: "check" }]) {
      expect(isPing(other), JSON.stringify(other)).toBe(false);
    }
  });
});

describe("isAddWord and isOpenCard (AgDR-0025)", () => {
  it("accept an add-word with its word, and open-card", () => {
    expect(isAddWord({ type: "add-word", word: "الى" })).toBe(true);
    expect(isOpenCard({ type: "open-card" })).toBe(true);
  });

  it("refuse anything else", () => {
    for (const other of [null, "add-word", { type: "add-word" }, { type: "add-word", word: 3 }, { type: "open-card" }]) {
      expect(isAddWord(other), JSON.stringify(other)).toBe(false);
    }
    for (const other of [null, "open-card", { type: "add-word", word: "x" }]) expect(isOpenCard(other), JSON.stringify(other)).toBe(false);
  });
});

describe("isEnsureHost and isStatusRequest", () => {
  it("accept their own message only", () => {
    expect(isEnsureHost({ type: "ensure-host" })).toBe(true);
    expect(isStatusRequest({ type: "status" })).toBe(true);
    expect(isEnsureHost({ type: "status" })).toBe(false);
    expect(isStatusRequest(null)).toBe(false);
  });
});

describe("isEnsureHostReply", () => {
  it("accepts host-ready and host-error with a message", () => {
    expect(isEnsureHostReply({ type: "host-ready" })).toBe(true);
    expect(isEnsureHostReply({ type: "host-error", message: "why" })).toBe(true);
    expect(isEnsureHostReply({ type: "host-error" })).toBe(false);
    expect(isEnsureHostReply(undefined)).toBe(false);
  });
});

describe("isFromHost (AgDR-0023)", () => {
  it("accepts statuses, answers for a field, the site and lost checks", () => {
    expect(isFromHost({ type: "ready", lang: "ar", loadMs: 1 })).toBe(true);
    expect(isFromHost({ type: "load-error", lang: "en", message: "m" })).toBe(true);
    expect(isFromHost({ type: "result", field: "1", version: 1, suggestions: [], timings: {}, errors: [] })).toBe(true);
    expect(isFromHost({ type: "deep-result", field: "1", version: 2, suggestions: [] })).toBe(true);
    expect(isFromHost({ type: "site", host: "example.com" })).toBe(true);
    expect(isFromHost({ type: "site", host: "" })).toBe(true);
    expect(isFromHost({ type: "checks-lost" })).toBe(true);
  });

  it("refuses anything else", () => {
    for (const other of [
      null,
      "ready",
      { type: "ready", lang: "fr" },
      { type: "load-error", lang: "ar" },
      { type: "result", version: 1, suggestions: [] },
      { type: "result", field: "1", version: 1 },
      { type: "site" },
      { type: "site", host: 1 },
      { type: "keep-alive" },
    ]) {
      expect(isFromHost(other), JSON.stringify(other)).toBe(false);
    }
  });
});

describe("isToHost (AgDR-0023)", () => {
  it("accepts keep-alive and well-formed checks", () => {
    expect(isToHost({ type: "keep-alive" })).toBe(true);
    expect(isToHost({ type: "check", field: "1", version: 1, text: "x" })).toBe(true);
    expect(isToHost({ type: "check", field: "1", version: 2, text: "x", ignored: ["a"], background: true })).toBe(true);
  });

  it("refuses malformed checks and other messages", () => {
    for (const other of [
      null,
      { type: "check", field: 1, version: 1, text: "x" },
      { type: "check", field: "1", version: Number.NaN, text: "x" },
      { type: "check", field: "1", version: 1 },
      { type: "check", field: "1", version: 1, text: "x", ignored: [1] },
      { type: "check", field: "1", version: 1, text: "x", background: 1 },
      { type: "close", session: "1/1" },
    ]) {
      expect(isToHost(other), JSON.stringify(other)).toBe(false);
    }
  });
});
