import { describe, expect, it } from "vitest";
import { fixThreads, threadCount, type WasmSettings } from "../src/threads.js";

describe("threadCount", () => {
  it("is 1 unless the page is cross-origin isolated", () => {
    expect(threadCount({ navigator: { hardwareConcurrency: 8 } })).toBe(1);
    expect(threadCount({ crossOriginIsolated: false, navigator: { hardwareConcurrency: 8 } })).toBe(1);
  });

  it("is half the cores, at most 4, when isolated", () => {
    const isolated = (cores?: number) =>
      threadCount({ crossOriginIsolated: true, ...(cores === undefined ? {} : { navigator: { hardwareConcurrency: cores } }) });
    expect([1, 2, 3, 4, 6, 8, 16].map(isolated)).toEqual([1, 1, 2, 2, 3, 4, 4]);
    expect(isolated()).toBe(1);
  });
});

describe("fixThreads", () => {
  it("keeps the count it was given when a checker later sets 1, as tinyfix and tinyfix-ar do", () => {
    const wasm: WasmSettings = { numThreads: 1 };
    fixThreads(wasm, 4);
    wasm.numThreads = 1;
    expect(wasm.numThreads).toBe(4);
    expect({ ...wasm }).toEqual({ numThreads: 4 });
  });

  it("can be fixed again", () => {
    const wasm: WasmSettings = {};
    fixThreads(wasm, 2);
    fixThreads(wasm, 1);
    expect(wasm.numThreads).toBe(1);
  });
});
