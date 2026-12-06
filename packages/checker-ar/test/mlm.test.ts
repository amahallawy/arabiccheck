import type { OnnxRuntime } from "tinyfix-ar";
import { describe, expect, it } from "vitest";
import type { Session } from "../src/batch.js";
import type { Row } from "../src/deep.js";
import { ROWS_PER_RUN, scoreRows } from "../src/mlm.js";

const VOCABULARY = 10;

/** A tensor that keeps what it was given. */
class FakeTensor {
  constructor(
    readonly type: string,
    readonly data: BigInt64Array | Float32Array,
    readonly dims: readonly number[],
  ) {}
}
const ort = { Tensor: FakeTensor, InferenceSession: {} } as unknown as OnnxRuntime;

/**
 * A session whose log-probability for piece p at flat position i is -(token at i) - p / 100: it reads the
 * selected positions back from its inputs, so the test can check what was sent.
 */
function fakeSession() {
  const calls: { rows: number; length: number; ids: bigint[]; mask: number[]; sel: bigint[] }[] = [];
  const session = {
    async run(feeds: Record<string, FakeTensor>) {
      const ids = feeds["input_ids"]!;
      const sel = feeds["sel"]!;
      const [rows, length] = ids.dims as [number, number];
      calls.push({ rows, length, ids: [...(ids.data as BigInt64Array)], mask: [...(feeds["attention_mask"]!.data as Float32Array)], sel: [...(sel.data as BigInt64Array)] });
      const n = sel.dims[0]!;
      const out = new Float32Array(n * VOCABULARY);
      for (let r = 0; r < n; r++) {
        const token = Number((ids.data as BigInt64Array)[Number((sel.data as BigInt64Array)[r])]);
        for (let p = 0; p < VOCABULARY; p++) out[r * VOCABULARY + p] = -token - p / 100;
      }
      return { logprobs: new FakeTensor("float32", out, [n, VOCABULARY]) };
    },
  } as unknown as Session;
  return { session, calls };
}

const row = (ids: number[], at: number, target: number): Row => ({ ids, at, target, word: 0, candidate: 0 });

describe("scoreRows", () => {
  it("reads each row's target piece at its masked position, padding each call to its longest row", async () => {
    const { session, calls } = fakeSession();
    const rows = [row([2, 7, 3], 1, 4), row([2, 5, 6, 3], 2, 9)];
    const out = await scoreRows(ort, session, rows, () => false, async () => {});
    expect([...out!]).toEqual([-7 - 0.04, -6 - 0.09].map(Math.fround));
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ rows: 2, length: 4, ids: [2n, 7n, 3n, 0n, 2n, 5n, 6n, 3n], mask: [1, 1, 1, 0, 1, 1, 1, 1], sel: [1n, 6n] });
  });

  it("sends at most ROWS_PER_RUN rows per call, shortest rows first, and answers in the rows' order", async () => {
    const { session, calls } = fakeSession();
    const rows = Array.from({ length: ROWS_PER_RUN + 3 }, (_, i) => row([2, ...Array<number>(ROWS_PER_RUN + 3 - i).fill(5), 3], 1, 0));
    const out = await scoreRows(ort, session, rows, () => false, async () => {});
    expect(calls.map((c) => c.rows)).toEqual([ROWS_PER_RUN, 3]);
    expect(calls[0]!.length).toBeLessThan(calls[1]!.length);
    expect(out).toHaveLength(rows.length);
    expect([...out!].every((v) => v === -5)).toBe(true);
  });

  it("stops between calls once stale() is true, and returns undefined", async () => {
    const { session, calls } = fakeSession();
    const rows = Array.from({ length: ROWS_PER_RUN * 3 }, () => row([2, 5, 3], 1, 0));
    let stale = false;
    const out = await scoreRows(ort, session, rows, () => stale, async () => {
      if (calls.length === 1) stale = true;
    });
    expect(out).toBeUndefined();
    expect(calls).toHaveLength(1);
  });

  it("fails on output of the wrong shape", async () => {
    const session = { run: async () => ({ logprobs: new FakeTensor("float32", new Float32Array(3), [3]) }) } as unknown as Session;
    await expect(scoreRows(ort, session, [row([2, 5, 3], 1, 0)], () => false, async () => {})).rejects.toThrow("logprobs");
  });

  it("returns an empty result for no rows", async () => {
    const { session, calls } = fakeSession();
    expect(await scoreRows(ort, session, [], () => false, async () => {})).toEqual(new Float32Array(0));
    expect(calls).toHaveLength(0);
  });
});
