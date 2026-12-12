// The word list's writer (AgDR-0025): "always ignore" in any tab sends `add-word`, and the background adds the word
// to `words` in storage.local. Writes go through one queue, so two tabs adding at once lose neither word; every
// content script hears the change through `storage.onChanged`.
import { isAddWord } from "../shared/messages.ts";
import { addWord, parseSettings } from "../shared/settings.ts";

/** The parts of the extension API the word list needs. */
export interface WordsApi {
  readonly runtime: {
    readonly id?: string;
    readonly onMessage: {
      addListener(
        listener: (message: unknown, sender: { readonly id?: string; readonly tab?: unknown }, sendResponse: (response?: unknown) => void) => boolean | undefined,
      ): void;
    };
  };
  readonly storage: {
    readonly local: {
      get(keys: string): Promise<Record<string, unknown>>;
      set(items: Record<string, unknown>): Promise<void>;
    };
  };
}

/** Listens for `add-word` from this extension's content scripts; answers `{ added }` once the word is stored, or not. */
export function listenForWords(api: WordsApi): void {
  let queue: Promise<unknown> = Promise.resolve();

  const add = async (word: string): Promise<boolean> => {
    const { words } = parseSettings(await api.storage.local.get("words"));
    const next = addWord(words, word);
    if (next === undefined) return false;
    await api.storage.local.set({ words: next });
    return true;
  };

  api.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!isAddWord(message)) return undefined;
    // Only a content script of this extension: one in a tab, sent with this extension's own id.
    if (sender.id !== api.runtime.id || sender.tab === undefined) return undefined;
    const done = queue.then(() => add(message.word));
    queue = done.catch(() => undefined);
    done.then(
      (added) => sendResponse({ added }),
      (error: unknown) => {
        console.warn("ArabicCheck: couldn't save the word list:", error instanceof Error ? error.message : error);
        sendResponse({ added: false });
      },
    );
    return true;
  });
}
