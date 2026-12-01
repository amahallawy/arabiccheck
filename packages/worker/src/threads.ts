/** Where onnxruntime-web keeps its WebAssembly settings (`env.wasm`). */
export interface WasmSettings {
  numThreads?: number;
}

/** What `threadCount` reads from the worker's global scope. */
export interface ThreadScope {
  readonly crossOriginIsolated?: boolean;
  readonly navigator?: { readonly hardwareConcurrency?: number };
}

/**
 * How many threads onnxruntime runs the models on (AgDR-0011). Threads need SharedArrayBuffer,
 * so only a cross-origin-isolated page gets more than one. Then it is onnxruntime's own default:
 * half the cores, at most 4. The scores are the same on any number of threads.
 */
export function threadCount(scope: ThreadScope): number {
  if (scope.crossOriginIsolated !== true) return 1;
  const cores = scope.navigator?.hardwareConcurrency ?? 1;
  return Math.min(4, Math.max(1, Math.ceil(cores / 2)));
}

/**
 * Fixes onnxruntime's thread count for every checker in this worker. tinyfix and tinyfix-ar
 * each set it to 1 just before creating their session, and onnxruntime reads it once, when
 * the first session is created, so whichever loaded first would decide. Call this before
 * either loads; their settings are then ignored.
 */
export function fixThreads(settings: WasmSettings, threads: number): void {
  Object.defineProperty(settings, "numThreads", {
    configurable: true,
    enumerable: true,
    get: () => threads,
    set: () => {},
  });
}
