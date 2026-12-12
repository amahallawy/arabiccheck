// The `open-card` shortcut (AgDR-0025): the browser fires it in the background, which sends `open-card` to every
// frame of the tab; the frame whose document has focus opens the card for the suggestion at the caret.
import type { OpenCardMessage } from "../shared/messages.ts";

export const OPEN_CARD = "open-card";

/** The parts of the extension API the shortcut needs. */
export interface CommandsApi {
  readonly commands: { readonly onCommand: { addListener(listener: (command: string, tab?: { readonly id?: number }) => void): void } };
  readonly tabs: {
    query(query: { readonly active: boolean; readonly currentWindow: boolean }): Promise<readonly { readonly id?: number }[]>;
    sendMessage(tabId: number, message: unknown): Promise<unknown>;
  };
}

/** Relays the shortcut to its tab: the one the browser names, else the active tab of the current window. */
export function relayOpenCard(api: CommandsApi): void {
  api.commands.onCommand.addListener((command, tab) => {
    if (command !== OPEN_CARD) return;
    const message: OpenCardMessage = { type: "open-card" };
    const tabId = tab?.id !== undefined ? Promise.resolve(tab.id) : api.tabs.query({ active: true, currentWindow: true }).then(([active]) => active?.id);
    tabId
      .then((id) => (id === undefined ? undefined : api.tabs.sendMessage(id, message)))
      // No frame listens on a page extensions can't run on, or one opened before the extension: nothing to open.
      .catch(() => undefined);
  });
}
