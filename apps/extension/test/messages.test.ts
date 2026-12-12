import { describe, expect, it } from "vitest";
import {
  isEnsureHost,
  isEnsureHostReply,
  isFromHost,
  isOpenCard,
  isPing,
  isPong,
  isSettingsWrite,
  isSettingsWriteReply,
  isStatusReply,
  isStatusRequest,
  isToHost,
} from "../src/shared/messages.ts";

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

describe("isOpenCard (AgDR-0025)", () => {
  it("accepts open-card only", () => {
    expect(isOpenCard({ type: "open-card" })).toBe(true);
    for (const other of [null, "open-card", { type: "add-word", word: "x" }]) expect(isOpenCard(other), JSON.stringify(other)).toBe(false);
  });
});

describe("isPong (AgDR-0027)", () => {
  it("accepts a pong with the frame's host name, empty included", () => {
    expect(isPong({ type: "pong", host: "example.com" })).toBe(true);
    expect(isPong({ type: "pong", host: "" })).toBe(true);
  });

  it("refuses a pong without a host name, and anything else", () => {
    for (const other of [null, "pong", { type: "pong" }, { type: "pong", host: 1 }, { type: "ping", host: "x" }]) {
      expect(isPong(other), JSON.stringify(other)).toBe(false);
    }
  });
});

describe("isSettingsWrite and its reply (AgDR-0025, AgDR-0027)", () => {
  it("accepts each write with its fields", () => {
    for (const write of [
      { type: "add-word", word: "الى" },
      { type: "remove-word", word: "teh" },
      { type: "set-enabled", enabled: false },
      { type: "set-site", host: "example.com", enabled: true },
      { type: "set-mode", mode: "relaxed" },
      { type: "set-mode", mode: "strict" },
    ]) {
      expect(isSettingsWrite(write), JSON.stringify(write)).toBe(true);
    }
  });

  it("refuses a write with a missing or wrong field, and anything else", () => {
    for (const other of [
      null,
      "add-word",
      { type: "add-word" },
      { type: "add-word", word: 3 },
      { type: "remove-word" },
      { type: "set-enabled", enabled: "no" },
      { type: "set-site", host: "example.com" },
      { type: "set-site", enabled: true },
      { type: "set-mode", mode: "loose" },
      { type: "set-mode" },
      { type: "open-card" },
    ]) {
      expect(isSettingsWrite(other), JSON.stringify(other)).toBe(false);
    }
  });

  it("accepts a reply that says whether it changed", () => {
    expect(isSettingsWriteReply({ changed: true })).toBe(true);
    expect(isSettingsWriteReply({ changed: false })).toBe(true);
    for (const other of [null, undefined, {}, { changed: "yes" }, { added: true }]) expect(isSettingsWriteReply(other)).toBe(false);
  });
});

describe("isStatusReply", () => {
  it("accepts the host's status, started or not", () => {
    expect(isStatusReply({ type: "status", started: false, statuses: [], checks: 0 })).toBe(true);
    expect(isStatusReply({ type: "status", started: true, statuses: [{ type: "ready", lang: "ar", loadMs: 5 }], checks: 2 })).toBe(true);
  });

  it("refuses the request and anything malformed", () => {
    for (const other of [null, { type: "status" }, { type: "status", started: "yes", statuses: [] }, { type: "status", started: true }]) {
      expect(isStatusReply(other), JSON.stringify(other)).toBe(false);
    }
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
    expect(isToHost({ type: "check", field: "1", version: 3, text: "x", mode: "relaxed" })).toBe(true);
  });

  it("refuses malformed checks and other messages", () => {
    for (const other of [
      null,
      { type: "check", field: 1, version: 1, text: "x" },
      { type: "check", field: "1", version: Number.NaN, text: "x" },
      { type: "check", field: "1", version: 1 },
      { type: "check", field: "1", version: 1, text: "x", ignored: [1] },
      { type: "check", field: "1", version: 1, text: "x", background: 1 },
      { type: "check", field: "1", version: 1, text: "x", mode: "strict" }, // strict is sent as no mode
      { type: "check", field: "1", version: 1, text: "x", mode: "loose" },
      { type: "close", session: "1/1" },
    ]) {
      expect(isToHost(other), JSON.stringify(other)).toBe(false);
    }
  });
});
