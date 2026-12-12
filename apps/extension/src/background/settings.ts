// The settings' one writer (AgDR-0025, AgDR-0027, AgDR-0028). Content scripts send `add-word` ("always ignore" on a
// card); the popup and options page send `add-word`, `remove-word`, `set-enabled`, `set-site` and `set-mode`. The
// background applies them to storage.local in one queue, so two writes at once lose neither; every content script and
// page hears the change through `storage.onChanged`. Nothing is written to storage.sync (FR-009).
import { isSettingsWrite, type SettingsWrite, type SettingsWriteReply } from "../shared/messages.ts";
import { addWord, parseSettings, removeWord, withSite } from "../shared/settings.ts";

/** The parts of the extension API the writer needs. */
export interface SettingsApi {
  readonly runtime: {
    readonly id?: string;
    getURL(path: string): string;
    readonly onMessage: {
      addListener(
        listener: (
          message: unknown,
          sender: { readonly id?: string; readonly url?: string; readonly tab?: unknown },
          sendResponse: (response?: unknown) => void,
        ) => boolean | undefined,
      ): void;
    };
  };
  readonly storage: {
    readonly local: {
      get(keys: string | readonly string[]): Promise<Record<string, unknown>>;
      set(items: Record<string, unknown>): Promise<void>;
    };
  };
}

/** The stored items a write changes, or undefined when it changes nothing. */
async function itemsFor(api: SettingsApi, write: SettingsWrite): Promise<Record<string, unknown> | undefined> {
  const settings = parseSettings(await api.storage.local.get(["enabled", "disabledHosts", "words", "mode"]));
  switch (write.type) {
    case "add-word": {
      const words = addWord(settings.words, write.word);
      return words === undefined ? undefined : { words };
    }
    case "remove-word": {
      const words = removeWord(settings.words, write.word);
      return words === undefined ? undefined : { words };
    }
    case "set-enabled":
      return settings.enabled === write.enabled ? undefined : { enabled: write.enabled };
    case "set-site": {
      const disabledHosts = withSite(settings.disabledHosts, write.host, write.enabled);
      return disabledHosts === undefined ? undefined : { disabledHosts };
    }
    case "set-mode":
      return settings.mode === write.mode ? undefined : { mode: write.mode };
  }
}

/** Listens for settings writes from this extension; answers `{ changed }` once the write is stored, or not. */
export function listenForSettings(api: SettingsApi): void {
  let queue: Promise<unknown> = Promise.resolve();

  const apply = async (write: SettingsWrite): Promise<boolean> => {
    const items = await itemsFor(api, write);
    if (items === undefined) return false;
    await api.storage.local.set(items);
    return true;
  };

  api.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!isSettingsWrite(message) || sender.id !== api.runtime.id) return undefined;
    // The popup and options page are this extension's own pages; a content script (in a tab, on the page's URL) may
    // only add a word, as "always ignore" does.
    const page = sender.url !== undefined && sender.url.startsWith(api.runtime.getURL(""));
    const content = !page && sender.tab !== undefined;
    if (!page && !(content && message.type === "add-word")) return undefined;
    const done = queue.then(() => apply(message));
    queue = done.catch(() => undefined);
    const reply = (changed: boolean): void => sendResponse({ changed } satisfies SettingsWriteReply);
    done.then(reply, (error: unknown) => {
      console.warn("ArabicCheck: couldn't save the settings:", error instanceof Error ? error.message : error);
      reply(false);
    });
    return true;
  });
}
