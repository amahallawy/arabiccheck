import { describe, expect, it } from "vitest";
import { isPing } from "../src/shared/messages.ts";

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
