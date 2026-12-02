import type { OnnxRuntime } from "tinyfix-ar";

export type Session = Awaited<ReturnType<OnnxRuntime["InferenceSession"]["create"]>>;
type Feeds = Parameters<Session["run"]>[0];
type Outputs = Awaited<ReturnType<Session["run"]>>;
type Tensor = Outputs[string];

/** The typed arrays a numeric tensor holds; all share these members. */
interface Data {
  readonly length: number;
  set(array: ArrayLike<number> & ArrayLike<bigint>, offset?: number): void;
  slice(start: number, end: number): Data;
}

interface Waiting {
  readonly feeds: Feeds;
  resolve(outputs: Outputs): void;
  reject(error: unknown): void;
}

export interface Batching {
  /**
   * The runtime to hand tinyfix-ar. Its sessions' `run()` calls made by tasks in `together`
   * are merged; any other call goes straight through.
   */
  readonly runtime: OnnxRuntime;
  /**
   * Runs the tasks at once. Whenever every unfinished task is waiting on `run()`, their calls
   * go to the model as one batch and each gets its own rows back (AgDR-0011). A call with the
   * same inputs as an earlier one in the group gets that call's outputs, without running the
   * model again. Groups run one at a time, in the order they were asked for.
   */
  together<T>(tasks: readonly (() => Promise<T>)[]): Promise<T[]>;
  /** The sessions created through `runtime`, oldest first, as wrapped: their calls in `together` are merged too. */
  readonly sessions: readonly Session[];
}

const rowsOf = (feeds: Feeds): number => Object.values(feeds)[0]?.dims[0] ?? 0;

/** Whether two calls have the same inputs: names, types, shapes and values. */
function sameFeeds(a: Feeds, b: Feeds): boolean {
  const names = Object.keys(a);
  if (names.length !== Object.keys(b).length) return false;
  return names.every((name) => {
    const x = a[name];
    const y = b[name];
    if (x === undefined || y === undefined || x.type !== y.type) return false;
    if (x.dims.length !== y.dims.length || x.dims.some((size, i) => size !== y.dims[i])) return false;
    const p = x.data as unknown as ArrayLike<unknown>;
    const q = y.data as unknown as ArrayLike<unknown>;
    if (p.length !== q.length) return false;
    for (let i = 0; i < p.length; i++) if (p[i] !== q[i]) return false;
    return true;
  });
}

/** Whether the calls' inputs can be stacked: the same names, types and shapes apart from the row count. */
function stackable(calls: readonly Waiting[]): boolean {
  const first = calls[0]?.feeds;
  if (first === undefined) return false;
  const names = Object.keys(first);
  return calls.every(({ feeds }) => {
    const theirs = Object.keys(feeds);
    return (
      theirs.length === names.length &&
      names.every((name) => {
        const a = first[name];
        const b = feeds[name];
        return (
          a !== undefined &&
          b !== undefined &&
          a.type === b.type &&
          a.type !== "string" &&
          a.dims.length > 0 &&
          a.dims.length === b.dims.length &&
          a.dims.every((size, i) => i === 0 || size === b.dims[i])
        );
      })
    );
  });
}

/** `beforeCreate` runs before each session is created, to set the runtime up only when it is used. */
export function batching(ort: OnnxRuntime, beforeCreate: () => void = () => {}): Batching {
  /** Tasks of the current group that haven't finished. */
  let unfinished = 0;
  let waiting: { readonly session: Session; readonly call: Waiting }[] = [];
  /**
   * The current group's calls so far. tinyfix-ar's judge() asks again what fix() asked first.
   * Only a call already sent to the model is reused: a task waiting on a call still in the
   * queue would never count as waiting, and the queue would never be sent.
   */
  let asked: { readonly session: Session; readonly feeds: Feeds; readonly outputs: Promise<Outputs>; sent: boolean }[] = [];
  let turn: Promise<unknown> = Promise.resolve();
  const sessions: Session[] = [];

  const tensor = (type: Tensor["type"], data: Data, dims: readonly number[]): Tensor =>
    // The constructor's overloads pair each type name with its array type; `data` is the array
    // the original tensor of this type held, or a copy of it, so the pair is right.
    new ort.Tensor(type as "float32", data as unknown as Float32Array, dims);

  /** Stacks the calls' rows, runs them once, and hands each call its own rows of every output. */
  async function runStacked(session: Session, calls: readonly Waiting[]): Promise<void> {
    const rows = calls.map((call) => rowsOf(call.feeds));
    const total = rows.reduce((sum, n) => sum + n, 0);
    const first = calls[0]!.feeds;
    const stacked: Record<string, Tensor> = {};
    for (const [name, sample] of Object.entries(first)) {
      const parts = calls.map((call) => call.feeds[name]!.data as unknown as Data);
      const width = sample.dims.slice(1).reduce((product, size) => product * size, 1);
      const Typed = (sample.data as unknown as { constructor: new (length: number) => Data }).constructor;
      const data = new Typed(total * width);
      let offset = 0;
      for (const part of parts) {
        data.set(part as unknown as ArrayLike<number> & ArrayLike<bigint>, offset);
        offset += part.length;
      }
      stacked[name] = tensor(sample.type, data, [total, ...sample.dims.slice(1)]);
    }
    const outputs = await session.run(stacked);
    const split: Record<string, Tensor>[] = calls.map(() => ({}));
    for (const [name, output] of Object.entries(outputs)) {
      if (output.dims[0] !== total) throw new Error(`the model's output ${name} has ${output.dims[0]} rows, not ${total}`);
      const width = output.dims.slice(1).reduce((product, size) => product * size, 1);
      const data = output.data as unknown as Data;
      let row = 0;
      calls.forEach((_, i) => {
        const n = rows[i]!;
        split[i]![name] = tensor(output.type, data.slice(row * width, (row + n) * width), [n, ...output.dims.slice(1)]);
        row += n;
      });
    }
    calls.forEach((call, i) => call.resolve(split[i]!));
  }

  /** Once every unfinished task waits, sends each session's calls to the model. */
  function flush(): void {
    if (waiting.length === 0 || waiting.length < unfinished) return;
    const sent = waiting;
    waiting = [];
    // Every call asked so far was queued, and the queue is now empty, so all have been sent.
    for (const call of asked) call.sent = true;
    for (const session of new Set(sent.map((w) => w.session))) {
      const calls = sent.filter((w) => w.session === session).map((w) => w.call);
      // One call, or calls that can't be stacked, go to the model as they are.
      const work =
        calls.length > 1 && stackable(calls)
          ? runStacked(session, calls)
          : calls.reduce(
              (previous: Promise<void>, call) => previous.then(() => session.run(call.feeds).then(call.resolve)),
              Promise.resolve(),
            );
      work.catch((error: unknown) => {
        for (const call of calls) call.reject(error);
      });
    }
  }

  function wrap(session: Session): Session {
    const run = ((feeds: Feeds, ...rest: unknown[]): Promise<Outputs> => {
      if (unfinished === 0 || rest.length > 0) return (session.run as (...args: unknown[]) => Promise<Outputs>)(feeds, ...rest);
      const earlier = asked.find((call) => call.sent && call.session === session && sameFeeds(call.feeds, feeds));
      if (earlier) return earlier.outputs;
      let call: Waiting | undefined;
      const outputs = new Promise<Outputs>((resolve, reject) => {
        call = { feeds, resolve, reject };
      });
      // Recorded before the flush below, which marks it sent if it goes now.
      asked.push({ session, feeds, outputs, sent: false });
      waiting.push({ session, call: call! });
      flush();
      return outputs;
    }) as Session["run"];
    // The engine uses run() and release(); the rest of the session is passed through as is.
    return new Proxy(session, {
      get: (target, key) => {
        if (key === "run") return run;
        const value: unknown = Reflect.get(target, key, target);
        return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(target) : value;
      },
    });
  }

  const InferenceSession = new Proxy(ort.InferenceSession, {
    get: (target, key) =>
      key === "create"
        ? async (...args: Parameters<OnnxRuntime["InferenceSession"]["create"]>) => {
            beforeCreate();
            const session = wrap(await (target.create as (...a: unknown[]) => Promise<Session>)(...args));
            sessions.push(session);
            return session;
          }
        : Reflect.get(target, key, target),
  });

  async function go<T>(tasks: readonly (() => Promise<T>)[]): Promise<T[]> {
    unfinished = tasks.length;
    asked = [];
    const settled = await Promise.allSettled(
      tasks.map(async (task) => {
        try {
          return await task();
        } finally {
          unfinished -= 1;
          flush();
        }
      }),
    );
    asked = [];
    const failed = settled.find((result) => result.status === "rejected");
    if (failed) throw failed.reason;
    return settled.map((result) => (result as PromiseFulfilledResult<T>).value);
  }

  return {
    runtime: { InferenceSession, Tensor: ort.Tensor },
    together(tasks) {
      const result = turn.then(() => go(tasks));
      turn = result.catch(() => undefined);
      return result;
    },
    sessions,
  };
}
