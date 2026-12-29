// The checker host: Chrome / Edge's offscreen document (host.html), and on Firefox part of
// the event page (AgDR-0018). It uses only `runtime`: an offscreen document can use nothing
// else, so everything it needs comes in the messages. The logic is in hub.ts.
import { api } from "../shared/api.ts";
import { isStatusRequest } from "../shared/messages.ts";
import { createHub } from "./hub.ts";

const url = (path: string): string => api.runtime.getURL(path);

const hub = createHub({
  init: {
    type: "init",
    models: { en: url("models/en/"), ar: url("models/ar/") },
    deepModels: { ar: url("models/ar-slips/") },
    wordPieces: { ar: url("models/ar-pieces/") },
    moreWords: { ar: url("models/ar-words/") },
    wasmPaths: url("ort/"),
  },
  startWorker(onMessage, onError) {
    const worker = new Worker(url("checker-worker.js"), { type: "module" });
    worker.addEventListener("message", (event) => onMessage(event.data));
    worker.addEventListener("messageerror", () => onError("a message from the checker couldn't be read"));
    worker.addEventListener("error", (event) => onError(event.message || "its script failed to load"));
    return { postMessage: (message) => worker.postMessage(message), terminate: () => worker.terminate() };
  },
});

api.runtime.onConnect.addListener((port) => hub.connect(port));
// The service worker answers ensure-host; the host answers only status (AgDR-0018).
api.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!isStatusRequest(message)) return undefined;
  sendResponse(hub.status());
  return false;
});
