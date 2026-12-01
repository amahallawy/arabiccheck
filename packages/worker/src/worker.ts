// The module worker's entry point. Start it from a page with
//   new Worker(new URL("./checker-worker.ts", import.meta.url), { type: "module" })
// where checker-worker.ts is `import "@arabiccheck/worker/worker";`.
import { env } from "onnxruntime-web/wasm";
import type { MessageTarget } from "./protocol.js";
import { serve } from "./serve.js";
import { fixThreads, threadCount, type ThreadScope } from "./threads.js";

const scope = globalThis as unknown as MessageTarget & ThreadScope & { readonly location?: { readonly href: string } };
// Before either checker loads: onnxruntime reads the count once (AgDR-0011).
fixThreads(env.wasm, threadCount(scope));
serve(scope, scope.location?.href);
