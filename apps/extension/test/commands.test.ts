// The `open-card` shortcut, relayed from the background to the tab (AgDR-0025).
import { describe, expect, it } from "vitest";
import { relayOpenCard, type CommandsApi } from "../src/background/commands.ts";

function fakeApi(active: { id?: number }[], refuse = false) {
  const sent: { tabId: number; message: unknown }[] = [];
  let listener: ((command: string, tab?: { id?: number }) => void) | undefined;
  const api: CommandsApi = {
    commands: { onCommand: { addListener: (added) => (listener = added) } },
    tabs: {
      query: async () => active,
      sendMessage: async (tabId, message) => {
        if (refuse) throw new Error("Could not establish connection. Receiving end does not exist.");
        sent.push({ tabId, message });
      },
    },
  };
  relayOpenCard(api);
  const press = async (command: string, tab?: { id?: number }): Promise<void> => {
    listener?.(command, tab);
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  return { sent, press };
}

describe("relayOpenCard", () => {
  it("sends open-card to the tab the browser names", async () => {
    const { sent, press } = fakeApi([{ id: 9 }]);
    await press("open-card", { id: 4 });
    expect(sent).toEqual([{ tabId: 4, message: { type: "open-card" } }]);
  });

  it("else to the active tab, and to none when there is none", async () => {
    const { sent, press } = fakeApi([{ id: 9 }]);
    await press("open-card");
    expect(sent).toEqual([{ tabId: 9, message: { type: "open-card" } }]);
    const empty = fakeApi([]);
    await empty.press("open-card", {});
    expect(empty.sent).toEqual([]);
  });

  it("ignores other commands, and a tab where no frame listens", async () => {
    const { sent, press } = fakeApi([{ id: 9 }]);
    await press("something-else", { id: 4 });
    expect(sent).toEqual([]);
    const refusing = fakeApi([{ id: 9 }], true);
    await expect(refusing.press("open-card", { id: 4 })).resolves.toBeUndefined();
  });
});
