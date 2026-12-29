// The bench's worker: the product's own handler, loaders and checkers, with only the Arabic deep
// check differing. An init with `deepModels` is today's ("old"); without, the slips model ("new").
import { env } from "onnxruntime-web/wasm";
import { defaultLoaders, serve } from "../../../packages/worker/src/serve.ts";
import { fixThreads } from "../../../packages/worker/src/threads.ts";
import { loadSlips } from "./slips.ts";

/** As speed.spec.ts runs on a machine with 8 cores or more (AgDR-0011). */
const THREADS = 4;

const base = self.location.href;
const loaders = defaultLoaders(base);
let slips: Awaited<ReturnType<typeof loadSlips>> | undefined;

fixThreads(env.wasm, THREADS);
serve(self, base, {
  en: loaders.en,
  ar: async (init) => {
    if (init.deepModels !== undefined) {
      const checker = await loaders.ar(init);
      await checker.deepReady; // so that "ready" means every model is loaded, on both sides
      return checker;
    }
    const models = new URL(init.models.ar, base);
    // After the fast checker, as checker-ar loads today's deep model.
    const checker = await loaders.ar(init);
    const loaded = await loadSlips({
      model: new URL("/slips.onnx", base),
      pieces: new URL("../ar-deep/vocab.txt", models),
      ar: models,
      wasm: new URL(init.wasmPaths!, base),
    });
    slips = loaded;
    return { ...checker, deepReady: Promise.resolve(), deepCheck: loaded.deepCheck };
  },
});

// The bench's own messages, which the handler ignores.
self.addEventListener("message", (event: MessageEvent<{ bench?: string; ms?: number; text?: string }>) => {
  const { bench, ms, text } = event.data;
  if (bench === "spin") {
    // Keeps this thread busy, so the runner can tell which process the worker is in.
    const until = performance.now() + (ms ?? 0);
    while (performance.now() < until);
    self.postMessage({ bench });
  } else if (bench === "read") {
    const read = async () => {
      if (slips === undefined) throw new Error("the slips model is not loaded");
      return slips.read(text ?? "");
    };
    void read().then(
      (readings) => self.postMessage({ bench, readings }),
      (error: unknown) => self.postMessage({ bench, error: String(error) }),
    );
  }
});
