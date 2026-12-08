// The browser extension APIs ArabicCheck uses, and nothing more (AgDR-0021). Each call names
// the contexts allowed to make it. Before using another call, add it here, after checking that
// Chrome, Edge and Firefox all support it in that context. Use it through `api` (./api.ts).

interface ExtensionEvent<Listener> {
  addListener(listener: Listener): void;
  removeListener(listener: Listener): void;
}

interface ExtensionMessageSender {
  readonly id?: string;
  readonly url?: string;
  readonly frameId?: number;
  readonly tab?: { readonly id?: number; readonly url?: string };
}

/** Answer with `sendResponse`; return true only to answer after the listener returns. */
type ExtensionMessageListener = (
  message: unknown,
  sender: ExtensionMessageSender,
  sendResponse: (response?: unknown) => void,
) => boolean | undefined;

/** One end of a `runtime.connect` channel. */
interface ExtensionPort {
  readonly name: string;
  readonly sender?: ExtensionMessageSender;
  postMessage(message: unknown): void;
  disconnect(): void;
  readonly onMessage: ExtensionEvent<(message: unknown, port: ExtensionPort) => void>;
  readonly onDisconnect: ExtensionEvent<(port: ExtensionPort) => void>;
}

/** Chrome / Edge 116+: the extension's open documents of a kind. */
interface ContextFilter {
  readonly contextTypes?: readonly "OFFSCREEN_DOCUMENT"[];
  readonly documentUrls?: readonly string[];
}

interface BrowserApi {
  readonly runtime: {
    /** Any context. */
    readonly onMessage: ExtensionEvent<ExtensionMessageListener>;
    /** Any context. */
    getURL(path: string): string;
    /** Any context. Resolves with the answer of whichever listener answered; rejects if none did. */
    sendMessage(message: unknown): Promise<unknown>;
    /** Content scripts and extension pages. */
    connect(info: { readonly name: string }): ExtensionPort;
    /** Extension pages, including the offscreen host and Firefox's event page; never Chrome's service worker (AgDR-0018). */
    readonly onConnect: ExtensionEvent<(port: ExtensionPort) => void>;
    /** Chrome / Edge only (116+), background. */
    getContexts?(filter: ContextFilter): Promise<readonly unknown[]>;
  };
  /** Chrome / Edge only, background: the checker host's document (AgDR-0018). */
  readonly offscreen?: {
    createDocument(parameters: { readonly url: string; readonly reasons: readonly "WORKERS"[]; readonly justification: string }): Promise<void>;
  };
  readonly i18n: {
    /** Background, popup, options and content scripts; never the offscreen host. */
    getMessage(name: string): string;
  };
}

/** Firefox, and newer Chromium builds. */
declare var browser: BrowserApi | undefined;
/** Chrome and Edge; Firefox has it too. */
declare var chrome: BrowserApi;
