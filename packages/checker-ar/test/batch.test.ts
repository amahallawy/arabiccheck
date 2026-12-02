import type { OnnxRuntime } from "tinyfix-ar";
import { describe, expect, it } from "vitest";
import { batching } from "../src/batch.js";

/** A stand-in for onnxruntime: its one model doubles every input value, row by row. */
class FakeTensor {
  constructor(
    readonly type: string,
    readonly data: BigInt64Array | Float32Array,
    readonly dims: readonly number[],
  ) {}
}

type FakeFeeds = Record<string, FakeTensor>;

function fakeRuntime(options: { fail?: () => boolean; rowsOut?: (rows: number) => number } = {}) {
  /** The feeds of every real run, in order. */
  const runs: FakeFeeds[] = [];
  let created = 0;
  let released = 0;
  const session = {
    inputNames: ["x"],
    async run(feeds: FakeFeeds) {
      runs.push(feeds);
      if (options.fail?.()) throw new Error("the model failed");
      const x = Object.values(feeds)[0]!;
      const rows = options.rowsOut?.(x.dims[0]!) ?? x.dims[0]!;
      const y = Float32Array.from(x.data as BigInt64Array, (v) => Number(v) * 2);
      return { y: new FakeTensor("float32", y, [rows, ...x.dims.slice(1)]) };
    },
    async release() {
      released++;
    },
  };
  const ort = {
    Tensor: FakeTensor,
    InferenceSession: {
      create: async () => {
        created++;
        return session;
      },
    },
  } as unknown as OnnxRuntime; // the parts the engine uses, shaped as onnxruntime's
  return { ort, runs, counts: () => ({ created, released }) };
}

/** Feeds of `rows` rows of `width` values, all `value`. */
const feeds = (rows: number, value: number, width = 2, name = "x"): FakeFeeds => ({
  [name]: new FakeTensor("int64", BigInt64Array.from({ length: rows * width }, () => BigInt(value)), [rows, width]),
});

const rowsOfRuns = (runs: FakeFeeds[]): number[] => runs.map((f) => Object.values(f)[0]!.dims[0]!);

async function start(fake: ReturnType<typeof fakeRuntime>, beforeCreate?: () => void) {
  const batch = batching(fake.ort, beforeCreate);
  const session = await batch.runtime.InferenceSession.create(new Uint8Array());
  const run = (f: FakeFeeds) => session.run(f as never) as unknown as Promise<Record<string, FakeTensor>>;
  return { batch, session, run };
}

describe("batching", () => {
  it("merges the calls of tasks that all wait into one run, and gives each its own rows back", async () => {
    const fake = fakeRuntime();
    const { batch, run } = await start(fake);
    const out = await batch.together([1, 2, 3].map((n) => async () => (await run(feeds(n, n)))["y"]!));
    expect(rowsOfRuns(fake.runs)).toEqual([6]);
    expect(out.map((t) => t.dims)).toEqual([
      [1, 2],
      [2, 2],
      [3, 2],
    ]);
    expect(out.map((t) => [...t.data])).toEqual([[2, 2], [4, 4, 4, 4], [6, 6, 6, 6, 6, 6]]);
  });

  it("merges round after round while tasks wait; a finished task drops out", async () => {
    const fake = fakeRuntime();
    const { batch, run } = await start(fake);
    const task = (calls: number, rows: number) => async () => {
      for (let i = 0; i < calls; i++) await run(feeds(rows, 10 * rows + i));
      return calls;
    };
    expect(await batch.together([task(1, 1), task(3, 2), task(2, 4)])).toEqual([1, 3, 2]);
    expect(rowsOfRuns(fake.runs)).toEqual([7, 6, 2]);
  });

  it("passes a lone call to the model as it is", async () => {
    const fake = fakeRuntime();
    const { batch, run } = await start(fake);
    const only = feeds(3, 1);
    await batch.together([() => run(only)]);
    expect(fake.runs).toEqual([only]);
    expect(fake.runs[0]).toBe(only);
  });

  it("answers a call with the same inputs as an earlier one in the group from that one's outputs", async () => {
    const fake = fakeRuntime();
    const { batch, run } = await start(fake);
    const [results] = await batch.together([
      async () => [await run(feeds(2, 5)), await run(feeds(2, 5)), await run(feeds(2, 6))],
    ]);
    const [first, again, other] = results!;
    expect(fake.runs).toHaveLength(2);
    expect(again).toBe(first);
    expect(other).not.toBe(first);
    // A new group runs the model again.
    await batch.together([() => run(feeds(2, 5))]);
    expect(fake.runs).toHaveLength(3);
  });

  it("sends two tasks' identical calls together, rather than one waiting on the other's queued call", { timeout: 2_000 }, async () => {
    // A paragraph that repeats a sentence asks the same thing twice in one round.
    const fake = fakeRuntime();
    const { batch, run } = await start(fake);
    const out = await batch.together([
      async () => (await run(feeds(2, 7)))["y"]!,
      async () => (await run(feeds(2, 7)))["y"]!,
      async () => (await run(feeds(1, 3)))["y"]!,
    ]);
    expect(rowsOfRuns(fake.runs)).toEqual([5]);
    expect(out.map((t) => [...t.data])).toEqual([
      [14, 14, 14, 14],
      [14, 14, 14, 14],
      [6, 6],
    ]);
  });

  it("runs calls that can't be stacked one at a time", async () => {
    const fake = fakeRuntime();
    const { batch, run } = await start(fake);
    await batch.together([() => run(feeds(1, 1, 2)), () => run(feeds(1, 2, 3)), () => run(feeds(1, 3, 2, "z"))]);
    expect(rowsOfRuns(fake.runs)).toEqual([1, 1, 1]);
  });

  it("lets a call made outside a group through at once", async () => {
    const fake = fakeRuntime();
    const { run } = await start(fake);
    expect([...(await run(feeds(1, 4)))["y"]!.data]).toEqual([8, 8]);
    expect(fake.runs).toHaveLength(1);
  });

  it("doesn't hold the others up for a task that never calls the model", async () => {
    const fake = fakeRuntime();
    const { batch, run } = await start(fake);
    expect(await batch.together<unknown>([async () => "none", async () => (await run(feeds(2, 1)))["y"]!.dims])).toEqual([
      "none",
      [2, 2],
    ]);
  });

  it("fails every call of a failed run, then works again for the next group", async () => {
    let failures = 1;
    const fake = fakeRuntime({ fail: () => failures-- > 0 });
    const { batch, run } = await start(fake);
    await expect(batch.together([() => run(feeds(1, 1)), () => run(feeds(1, 2))])).rejects.toThrow("the model failed");
    expect(await batch.together([async () => (await run(feeds(1, 3)))["y"]!.dims])).toEqual([[1, 2]]);
  });

  it("fails the group when a task throws, after the other tasks finish", async () => {
    const fake = fakeRuntime();
    const { batch, run } = await start(fake);
    let finished = false;
    const failing = async () => {
      throw new Error("bad sentence");
    };
    const slow = async () => {
      await run(feeds(1, 1));
      await run(feeds(1, 2));
      finished = true;
    };
    await expect(batch.together([failing, slow])).rejects.toThrow("bad sentence");
    expect(finished).toBe(true);
  });

  it("names the output when the model doesn't return a row per input row", async () => {
    const fake = fakeRuntime({ rowsOut: (rows) => rows + 1 });
    const { batch, run } = await start(fake);
    await expect(batch.together([() => run(feeds(1, 1)), () => run(feeds(1, 2))])).rejects.toThrow(
      "the model's output y has 3 rows, not 2",
    );
  });

  it("runs groups one at a time, in the order they were asked for", async () => {
    const fake = fakeRuntime();
    const { batch, run } = await start(fake);
    const order: string[] = [];
    const task = (name: string, rows: number) => async () => {
      order.push(`${name} starts`);
      await run(feeds(rows, rows));
      order.push(`${name} ends`);
    };
    await Promise.all([batch.together([task("a", 1), task("b", 2)]), batch.together([task("c", 3)])]);
    expect(order).toEqual(["a starts", "b starts", "a ends", "b ends", "c starts", "c ends"]);
    expect(rowsOfRuns(fake.runs)).toEqual([3, 3]);
  });

  it("sets the runtime up before creating a session, and passes the rest of the session through", async () => {
    const fake = fakeRuntime();
    let setUp = 0;
    const { session } = await start(fake, () => {
      setUp++;
      expect(fake.counts().created).toBe(0);
    });
    expect(setUp).toBe(1);
    expect(session.inputNames).toEqual(["x"]);
    await session.release();
    expect(fake.counts()).toEqual({ created: 1, released: 1 });
  });

  it("keeps the sessions it created, wrapped, so the checker can run its own calls (#27)", async () => {
    const fake = fakeRuntime();
    const { batch, session } = await start(fake);
    expect(batch.sessions).toHaveLength(1);
    expect(batch.sessions[0]).toBe(session);
  });
});
