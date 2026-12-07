// The module worker that runs both checkers off every page's main thread, built as
// checker-worker.js (AgDR-0006, AgDR-0022). The host starts it in Part C and sends `init`
// with the packaged models/ and ort/ folders.
import "@arabiccheck/worker/worker";
