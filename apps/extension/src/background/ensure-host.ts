// `ensure-host` (AgDR-0018): a content script asks before it connects, so that on Chrome / Edge the
// offscreen document exists and the port reaches it, never the service worker.
import { isEnsureHost, type EnsureHostReply } from "../shared/messages.ts";

/** The checker host's page on Chrome / Edge, built from src/host/host.html. */
export const HOST_PAGE = "host/host.html";

/** What `offscreenHost` needs of the browser API. */
export interface OffscreenApi {
  readonly runtime: {
    getURL(path: string): string;
    getContexts?(filter: { readonly contextTypes: readonly "OFFSCREEN_DOCUMENT"[]; readonly documentUrls: readonly string[] }): Promise<readonly unknown[]>;
  };
  readonly offscreen?: {
    createDocument(parameters: { readonly url: string; readonly reasons: readonly "WORKERS"[]; readonly justification: string }): Promise<void>;
  };
}

/**
 * Chrome / Edge: makes sure the offscreen document exists, creating it when `runtime.getContexts` finds none.
 * One check-and-create runs at a time, so two tabs asking at once can't create two documents.
 */
export function offscreenHost(api: OffscreenApi): () => Promise<void> {
  let pending: Promise<void> | undefined;
  async function ensure(): Promise<void> {
    const { getContexts } = api.runtime;
    if (getContexts === undefined || api.offscreen === undefined) throw new Error("this browser has no offscreen documents");
    const url = api.runtime.getURL(HOST_PAGE);
    const open = await getContexts.call(api.runtime, { contextTypes: ["OFFSCREEN_DOCUMENT"], documentUrls: [url] });
    if (open.length > 0) return;
    await api.offscreen.createDocument({
      url: HOST_PAGE,
      reasons: ["WORKERS"],
      justification: "Runs ArabicCheck's spelling and grammar models in a worker, on this device, for every tab.",
    });
  }
  return () => (pending ??= ensure().finally(() => (pending = undefined)));
}

/** What `listenForEnsureHost` needs of `runtime`. */
export interface EnsureHostRuntime {
  readonly onMessage: {
    addListener(listener: (message: unknown, sender: unknown, sendResponse: (response?: unknown) => void) => boolean | undefined): void;
  };
}

/** Answers `ensure-host` once `ensure` has settled. Other messages are left to other listeners. */
export function listenForEnsureHost(runtime: EnsureHostRuntime, ensure: () => Promise<void>): void {
  runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!isEnsureHost(message)) return undefined;
    ensure().then(
      () => sendResponse({ type: "host-ready" } satisfies EnsureHostReply),
      (error: unknown) =>
        sendResponse({ type: "host-error", message: error instanceof Error ? error.message : String(error) } satisfies EnsureHostReply),
    );
    return true; // answers after the listener returns
  });
}
