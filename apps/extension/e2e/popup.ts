// The real toolbar popup, for the settings tests (AgDR-0027). A test can't click the toolbar, so the service worker
// opens the popup with `action.openPopup()` (Chrome 127+) on the window in front. Playwright doesn't list a popup as a
// page, so it is driven over the DevTools protocol: found among the browser's targets, attached, and evaluated in.
import type { BrowserContext, CDPSession, Worker } from "@playwright/test";
import { expect } from "./fixtures.ts";

declare const chrome: { action: { openPopup(): Promise<void> } };

export interface Popup {
  /** Evaluates an expression in the popup, awaiting a promise, and returns its JSON value. */
  evaluate<T>(expression: string): Promise<T>;
  /** The popup's text, line by line, as it shows it. */
  text(): Promise<string>;
  /** Clicks the element with this id, as the writer would. */
  click(id: string): Promise<void>;
  close(): Promise<void>;
}

interface TargetInfo {
  readonly targetId: string;
  readonly type: string;
  readonly url: string;
}

/** Opens the popup on the window in front, waits until it has drawn the page's state, and returns a handle to it. */
export async function openPopup(context: BrowserContext, background: Worker): Promise<Popup> {
  const browser = context.browser();
  if (browser === null) throw new Error("no browser to open the popup in");
  const cdp: CDPSession = await browser.newBrowserCDPSession();
  const popupTarget = async (): Promise<TargetInfo | undefined> =>
    ((await cdp.send("Target.getTargets")) as { targetInfos: TargetInfo[] }).targetInfos.find((t) => t.type === "page" && t.url.endsWith("/popup/popup.html"));
  await background.evaluate(() => chrome.action.openPopup());
  let target: TargetInfo | undefined;
  await expect.poll(async () => (target = await popupTarget()) !== undefined).toBe(true);
  if (target === undefined) throw new Error("the popup didn't open");
  const { sessionId } = (await cdp.send("Target.attachToTarget", { targetId: target.targetId, flatten: false })) as { sessionId: string };

  let next = 0;
  const pending = new Map<number, (reply: { result?: unknown; error?: { message: string } }) => void>();
  cdp.on("Target.receivedMessageFromTarget", (event: { sessionId: string; message: string }) => {
    if (event.sessionId !== sessionId) return;
    const reply = JSON.parse(event.message) as { id?: number; result?: unknown; error?: { message: string } };
    if (reply.id !== undefined) pending.get(reply.id)?.(reply);
  });
  const call = (method: string, params: object): Promise<unknown> =>
    new Promise((resolve, reject) => {
      const id = ++next;
      pending.set(id, (reply) => {
        pending.delete(id);
        if (reply.error !== undefined) reject(new Error(`${method}: ${reply.error.message}`));
        else resolve(reply.result);
      });
      cdp.send("Target.sendMessageToTarget", { sessionId, message: JSON.stringify({ id, method, params }) }).catch(reject);
    });

  const popup: Popup = {
    async evaluate<T>(expression: string): Promise<T> {
      const result = (await call("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })) as {
        result: { value?: unknown };
        exceptionDetails?: { text: string; exception?: { description?: string } };
      };
      if (result.exceptionDetails !== undefined) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
      return result.result.value as T;
    },
    // Without the isolates around a host name (FR-013), which a reader doesn't see.
    text: async () => (await popup.evaluate<string>("document.body.innerText")).replace(/[\u2068\u2069]/g, ""),
    async click(id) {
      await popup.evaluate(`document.getElementById(${JSON.stringify(id)}).click()`);
    },
    async close() {
      await popup.evaluate("window.close()").catch(() => undefined); // the popup is gone before it answers
      await cdp.detach().catch(() => undefined);
      await expect.poll(async () => (await browser.newBrowserCDPSession().then(async (s) => {
        const found = ((await s.send("Target.getTargets")) as { targetInfos: TargetInfo[] }).targetInfos.some((t) => t.url.endsWith("/popup/popup.html"));
        await s.detach();
        return found;
      }))).toBe(false);
    },
  };
  await expect.poll(() => popup.evaluate<string>("document.getElementById('state').textContent")).not.toBe("");
  return popup;
}
