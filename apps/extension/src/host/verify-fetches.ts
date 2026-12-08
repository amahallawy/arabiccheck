// Replaces the worker's `fetch` before any checker loads (AgDR-0023): model files must match the
// packaged lock file, and nothing outside the package loads. Imported first by checker.worker.ts.
import { installVerifiedFetch, type Fetch } from "@arabiccheck/worker";

const root = new URL("/", self.location.href).href;
installVerifiedFetch(globalThis as unknown as { fetch: Fetch }, { root, models: `${root}models/`, lock: `${root}models/lock.json` });
