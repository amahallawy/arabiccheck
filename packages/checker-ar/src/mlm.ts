import type { OnnxRuntime } from "tinyfix-ar";
import type { Row } from "./deep.js";
import type { Session } from "./batch.js";

/**
 * Rows sent to the masked LM in one call. Between calls the deep check yields, so a newer check can stop it; a
 * newer check waits for at most one call, about 8 x 7 ms on one thread (AgDR-0016).
 */
export const ROWS_PER_RUN = 8;

/**
 * Scores rows with the masked LM (AgDR-0016): returns each row's log-probability of its target piece, or
 * `undefined` if `stale()` turned true between calls. Rows of similar length go together, to pad less; each
 * call is padded to its longest row.
 */
export async function scoreRows(
  ort: OnnxRuntime,
  session: Session,
  rows: readonly Row[],
  stale: () => boolean = () => false,
  yieldTurn: () => Promise<void> = () => new Promise((resolve) => setTimeout(resolve, 0)),
): Promise<Float32Array | undefined> {
  const out = new Float32Array(rows.length);
  const order = rows.map((_, i) => i).sort((a, b) => rows[a]!.ids.length - rows[b]!.ids.length || a - b);
  for (let first = 0; first < order.length; first += ROWS_PER_RUN) {
    await yieldTurn();
    if (stale()) return undefined;
    const chunk = order.slice(first, first + ROWS_PER_RUN);
    const length = Math.max(...chunk.map((i) => rows[i]!.ids.length));
    const ids = new BigInt64Array(chunk.length * length);
    const mask = new Float32Array(chunk.length * length);
    const sel = new BigInt64Array(chunk.length);
    chunk.forEach((i, r) => {
      const row = rows[i]!;
      row.ids.forEach((id, j) => {
        ids[r * length + j] = BigInt(id);
        mask[r * length + j] = 1;
      });
      sel[r] = BigInt(r * length + row.at);
    });
    const outputs = await session.run({
      input_ids: new ort.Tensor("int64", ids, [chunk.length, length]),
      attention_mask: new ort.Tensor("float32", mask, [chunk.length, length]),
      sel: new ort.Tensor("int64", sel, [chunk.length]),
    });
    const logprobs = outputs["logprobs"];
    if (!logprobs || !(logprobs.data instanceof Float32Array) || logprobs.dims.length !== 2 || logprobs.dims[0] !== chunk.length) {
      throw new Error("The masked LM didn't return logprobs of [rows, vocabulary].");
    }
    const vocabulary = logprobs.dims[1]!;
    const data = logprobs.data;
    chunk.forEach((i, r) => {
      out[i] = data[r * vocabulary + rows[i]!.target]!;
    });
  }
  return out;
}
