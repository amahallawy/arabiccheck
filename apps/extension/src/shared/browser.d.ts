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

/** What `tabs.query` gives of a tab. Its URL needs site access, which the extension has for every site. */
interface ExtensionTab {
  readonly id?: number;
  readonly url?: string;
  /** Unloaded to save memory: scripting it would load it. */
  readonly discarded?: boolean;
}

interface BrowserApi {
  readonly runtime: {
    /**
     * Any context. Undefined in a content script whose extension has since been reloaded, updated or removed: that
     * copy is orphaned and can reach nothing (AgDR-0024).
     */
    readonly id?: string;
    /** Any context. */
    readonly onMessage: ExtensionEvent<ExtensionMessageListener>;
    /** Background: the extension was installed, updated, or the browser updated. */
    readonly onInstalled: ExtensionEvent<(details: { readonly reason: string }) => void>;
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
    /** Popup: opens the options page in a tab, or brings its open tab forward (AgDR-0027). */
    openOptionsPage(): Promise<void>;
  };
  /** Background and popup. */
  readonly tabs: {
    /** No properties: every tab. The popup asks for the active tab of its window (AgDR-0027). */
    query(query: { readonly active?: boolean; readonly currentWindow?: boolean }): Promise<readonly ExtensionTab[]>;
    /**
     * To every frame of the tab, or only `frameId`'s (0 is the top frame); rejects when no frame listens (a page
     * extensions can't run on).
     */
    sendMessage(tabId: number, message: unknown, options?: { readonly frameId?: number }): Promise<unknown>;
  };
  /** Popup: the site access the browser has granted, and asking for it (spec Story 8 scenario 1, AgDR-0027). */
  readonly permissions: {
    contains(permissions: { readonly origins: readonly string[] }): Promise<boolean>;
    /** Only inside a click's handler, before any `await`: Firefox refuses it after. */
    request(permissions: { readonly origins: readonly string[] }): Promise<boolean>;
  };
  /** With the `storage` permission. */
  readonly storage: {
    /** Background, popup, options and content scripts (Chrome's default access level for `local`). Never `sync` (FR-009). */
    readonly local: {
      get(keys: string | readonly string[]): Promise<Record<string, unknown>>;
      /** Written only by the background, whose settings writer takes every change in one queue (AgDR-0027). */
      set(items: Record<string, unknown>): Promise<void>;
    };
    /** Any context that can read `local`. */
    readonly onChanged: ExtensionEvent<
      (changes: Readonly<Record<string, { readonly oldValue?: unknown; readonly newValue?: unknown }>>, areaName: string) => void
    >;
  };
  /** Background: a shortcut from the manifest's `commands` (AgDR-0025). Firefox and Chrome both pass the active tab. */
  readonly commands: {
    readonly onCommand: ExtensionEvent<(command: string, tab?: ExtensionTab) => void>;
  };
  /** Background, with the `scripting` permission: runs `content.js` in tabs open before an install or update (AgDR-0024). */
  readonly scripting: {
    executeScript(injection: {
      readonly target: { readonly tabId: number; readonly allFrames?: boolean };
      readonly files: readonly string[];
    }): Promise<unknown>;
  };
  /** Chrome / Edge only, background: the checker host's document (AgDR-0018). */
  readonly offscreen?: {
    createDocument(parameters: { readonly url: string; readonly reasons: readonly "WORKERS"[]; readonly justification: string }): Promise<void>;
  };
  readonly i18n: {
    /** Background, popup, options and content scripts; never the offscreen host. `$1`… take the substitutions. */
    getMessage(name: string, substitutions?: string | readonly string[]): string;
  };
}

/** Firefox, and newer Chromium builds. */
declare var browser: BrowserApi | undefined;
/** Chrome and Edge; Firefox has it too. */
declare var chrome: BrowserApi;
