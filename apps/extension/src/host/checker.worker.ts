// The module worker that runs both checkers off every page's main thread, built as
// checker-worker.js (AgDR-0006, AgDR-0022). The host starts it and sends `init` with the
// packaged models/ and ort/ folders. Imports run in order: fetch is replaced first (AgDR-0023).
import "./verify-fetches.ts";
import "@arabiccheck/worker/worker";
