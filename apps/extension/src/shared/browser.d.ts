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

interface BrowserApi {
  readonly runtime: {
    /** Any context. */
    readonly onMessage: ExtensionEvent<ExtensionMessageListener>;
    /** Any context. */
    getURL(path: string): string;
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
