// Helpers for the e2e tests that read the extension's UI on the test page: the card and the text boxes' mirrors sit in
// a closed shadow root, which page scripts can't open, so they are read over the DevTools protocol; rich editors'
// marks are the `arabiccheck` CSS highlight, which the page itself can read (AgDR-0025, AgDR-0026).
import type { Page, Worker } from "@playwright/test";
import { expect } from "./fixtures.ts";

declare const chrome: {
  tabs: {
    query(query: object): Promise<{ id?: number; url?: string }[]>;
    sendMessage(tabId: number, message: unknown, options?: { frameId?: number }): Promise<unknown>;
  };
  scripting: {
    executeScript(injection: {
      target: { tabId: number; allFrames: boolean };
      func: () => string;
    }): Promise<{ frameId: number; result?: unknown }[]>;
  };
};

/** A node of `DOM.getDocument` with `pierce`, which includes closed shadow roots. */
export interface DomNode {
  readonly nodeId: number;
  readonly nodeType: number;
  readonly nodeName: string;
  readonly nodeValue: string;
  readonly attributes?: readonly string[];
  readonly children?: readonly DomNode[];
  readonly shadowRoots?: readonly DomNode[];
}

export type Send = (method: string, params: object) => Promise<unknown>;

export const attr = (node: DomNode, name: string): string | undefined => {
  const list = node.attributes ?? [];
  for (let i = 0; i < list.length; i += 2) if (list[i] === name) return list[i + 1];
  return undefined;
};
const kids = (node: DomNode): readonly DomNode[] => [...(node.shadowRoots ?? []), ...(node.children ?? [])];
export const textOf = (node: DomNode): string => (node.nodeType === 3 ? node.nodeValue : kids(node).map(textOf).join(""));
export function findAll(node: DomNode, test: (node: DomNode) => boolean, out: DomNode[] = []): DomNode[] {
  if (test(node)) out.push(node);
  for (const child of kids(node)) findAll(child, test, out);
  return out;
}
export const hasClass = (name: string) => (node: DomNode): boolean => (attr(node, "class") ?? "").split(" ").includes(name);

/** Runs `use` over the page's whole DOM, closed shadow roots included, in one DevTools session. */
export async function withDom<T>(page: Page, use: (root: DomNode, send: Send) => Promise<T>): Promise<T> {
  const session = await page.context().newCDPSession(page);
  try {
    const { root } = (await session.send("DOM.getDocument", { depth: -1, pierce: true })) as { root: DomNode };
    return await use(root, (method, params) => session.send(method as "DOM.getBoxModel", params));
  } finally {
    await session.detach();
  }
}

/** The extension's shadow root in the top frame, if it is on the page. */
export function shadowOf(root: DomNode): DomNode | undefined {
  return findAll(root, (node) => node.nodeName === "ARABICCHECK-UI")[0]?.shadowRoots?.[0];
}

const shownNode = (node: DomNode | undefined): DomNode | undefined => (node === undefined || attr(node, "hidden") !== undefined ? undefined : node);

/** The open card, if any. */
export function cardOf(root: DomNode): DomNode | undefined {
  const shadow = shadowOf(root);
  return shadow === undefined ? undefined : shownNode(findAll(shadow, hasClass("card"))[0]);
}

/** The text boxes' mirrors that are drawn. */
export function mirrorsOf(root: DomNode): DomNode[] {
  const shadow = shadowOf(root);
  return shadow === undefined ? [] : findAll(shadow, hasClass("mirror")).filter((node) => shownNode(node) !== undefined);
}

/** What the open card shows. */
export interface Card {
  readonly lang: string | undefined;
  readonly dir: string | undefined;
  readonly label: string | undefined;
  readonly words: string;
  readonly kind?: { readonly text: string; readonly lang: string | undefined; readonly dir: string | undefined };
  readonly actions: { readonly lang: string | undefined; readonly dir: string | undefined; readonly buttons: string[]; readonly labels: string[] };
  readonly message?: string;
}

export const ui = (page: Page): Promise<{ readonly card: Card | null }> =>
  withDom(page, async (root) => {
    const card = cardOf(root);
    if (card === undefined) return { card: null };
    const kind = findAll(card, hasClass("kind"))[0];
    const actions = findAll(card, hasClass("actions"))[0];
    const message = findAll(card, hasClass("message"))[0];
    const buttons = actions === undefined ? [] : findAll(actions, (node) => node.nodeName === "BUTTON");
    return {
      card: {
        lang: attr(card, "lang"),
        dir: attr(card, "dir"),
        label: attr(card, "aria-label"),
        words: textOf(findAll(card, hasClass("words"))[0] ?? card),
        ...(kind === undefined ? {} : { kind: { text: textOf(kind), lang: attr(kind, "lang"), dir: attr(kind, "dir") } }),
        actions: {
          lang: actions === undefined ? undefined : attr(actions, "lang"),
          dir: actions === undefined ? undefined : attr(actions, "dir"),
          buttons: buttons.map((button) => attr(button, "data-action") ?? ""),
          labels: buttons.map(textOf),
        },
        ...(message === undefined ? {} : { message: textOf(message) }),
      },
    };
  });

/** A node's border box in the viewport, from its quad. */
export async function boxOf(send: Send, node: DomNode): Promise<{ left: number; top: number; right: number; bottom: number }> {
  const { model } = (await send("DOM.getBoxModel", { nodeId: node.nodeId })) as { model: { border: number[] } };
  const xs = model.border.filter((_, i) => i % 2 === 0);
  const ys = model.border.filter((_, i) => i % 2 === 1);
  return { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) };
}

/** The mirror drawn over a text box: the one whose box holds the box's centre. */
export async function mirrorFor(page: Page, root: DomNode, send: Send, selector: string): Promise<DomNode | undefined> {
  const centre = await page.locator(selector).evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return { x: (rect.left + rect.right) / 2, y: (rect.top + rect.bottom) / 2 };
  });
  for (const mirror of mirrorsOf(root)) {
    // A mirror hidden or redrawn since the snapshot has no box any more.
    const box = await boxOf(send, mirror).catch(() => undefined);
    if (box === undefined) continue;
    if (centre.x >= box.left && centre.x <= box.right && centre.y >= box.top && centre.y <= box.bottom) return mirror;
  }
  return undefined;
}

/** The words marked in a field, in document order: its highlight ranges in a region, its mirror's marks in a text box. */
export async function marks(page: Page, selector: string): Promise<string[]> {
  const region = await page.locator(selector).evaluate((element) => {
    if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) return null;
    const highlight = CSS.highlights.get("arabiccheck");
    if (highlight === undefined) return [];
    const ranges = [...(highlight as unknown as Set<Range>)].filter((range) => element.contains(range.commonAncestorContainer));
    return ranges.sort((a, b) => a.compareBoundaryPoints(Range.START_TO_START, b)).map((range) => range.toString());
  });
  if (region !== null) return region;
  return withDom(page, async (root, send) => {
    const mirror = await mirrorFor(page, root, send, selector);
    return mirror === undefined ? [] : findAll(mirror, hasClass("mark")).map(textOf);
  });
}

/** Waits until a field marks this word: the checkers' first answer can take a while. */
export const marked = (page: Page, selector: string, typed: string): Promise<void> =>
  expect.poll(async () => (await marks(page, selector)).includes(typed), { timeout: 60_000 }).toBe(true);

/** Where a marked word is on screen: the centre of its first box. */
export async function markPoint(page: Page, selector: string, typed: string): Promise<{ x: number; y: number }> {
  const inRegion = await page.locator(selector).evaluate((element, word) => {
    if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) return null;
    const highlight = CSS.highlights.get("arabiccheck") as unknown as Set<Range> | undefined;
    const range = [...(highlight ?? [])].find((r) => element.contains(r.commonAncestorContainer) && r.toString() === word);
    const rect = range?.getClientRects()[0];
    return rect === undefined ? undefined : { x: (rect.left + rect.right) / 2, y: (rect.top + rect.bottom) / 2 };
  }, typed);
  if (inRegion === undefined) throw new Error(`"${typed}" isn't marked in ${selector}`);
  if (inRegion !== null) return inRegion;
  return withDom(page, async (root, send) => {
    const mirror = await mirrorFor(page, root, send, selector);
    const mark = mirror === undefined ? undefined : findAll(mirror, hasClass("mark")).find((node) => textOf(node) === typed);
    if (mark === undefined) throw new Error(`"${typed}" isn't marked in ${selector}`);
    const box = await boxOf(send, mark);
    return { x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 };
  });
}

/** Clicks a marked word with the mouse. */
export async function clickMark(page: Page, selector: string, typed: string): Promise<void> {
  const point = await markPoint(page, selector, typed);
  await page.mouse.click(point.x, point.y);
}

/** Clicks the card button whose text includes `text`, with the mouse, where it is on screen. */
export async function clickUi(page: Page, text: string): Promise<void> {
  const point = await withDom(page, async (root, send) => {
    const card = cardOf(root);
    const button = card === undefined ? undefined : findAll(card, (node) => node.nodeName === "BUTTON").find((node) => textOf(node).includes(text));
    if (button === undefined) throw new Error(`no button with "${text}"`);
    const box = await boxOf(send, button);
    return { x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 };
  });
  await page.mouse.click(point.x, point.y);
}

/** The `open-card` shortcut as the background relays it (a browser shortcut can't be pressed from a test). */
export async function shortcut(background: Worker, page: Page): Promise<unknown> {
  return background.evaluate(async (url) => {
    const tab = (await chrome.tabs.query({})).find((t) => t.url === url);
    if (tab?.id === undefined) throw new Error(`no tab at ${url}`);
    return chrome.tabs.sendMessage(tab.id, { type: "open-card" });
  }, page.url());
}

/**
 * Waits until a frame of the page has its content script, listening: it answers the popup's ping. `page.goto` can
 * return before the content script runs, and focus before then is never seen (#70). The top frame by default, or the
 * frame whose address is `frameUrl` (found with `scripting.executeScript`, which reports each frame's id).
 */
export async function contentReady(background: Worker, page: Page, frameUrl?: string): Promise<void> {
  const ping = (url: string) =>
    background.evaluate(
      async ({ url, frameUrl }) => {
        const tab = (await chrome.tabs.query({})).find((each) => each.url === url);
        if (tab?.id === undefined) return false;
        let frameId = 0;
        if (frameUrl !== undefined) {
          const frames = await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, func: () => location.href });
          const found = frames.find((frame) => frame.result === frameUrl);
          if (found === undefined) return false;
          frameId = found.frameId;
        }
        return chrome.tabs.sendMessage(tab.id, { type: "ping" }, { frameId }).then(
          (reply) => typeof reply === "object" && reply !== null && (reply as { type?: unknown }).type === "pong",
          () => false,
        );
      },
      { url, frameUrl },
    );
  await expect.poll(() => ping(page.url())).toBe(true);
}

/** Focuses a text box with the caret at `caret`. */
export async function caretIn(page: Page, selector: string, caret: number): Promise<void> {
  await page.locator(selector).focus();
  await page.locator(selector).evaluate((element: HTMLTextAreaElement | HTMLInputElement, at) => element.setSelectionRange(at, at), caret);
}

/** Focuses a region with the caret `offset` characters into the first text inside `inner`. */
export async function caretInRegion(page: Page, selector: string, inner: string, offset: number): Promise<void> {
  await page.locator(selector).focus();
  await page.evaluate(
    ([inside, at]) => {
      const node = document.querySelector(inside)?.firstChild;
      if (node === null || node === undefined) throw new Error(`nothing in ${inside}`);
      const range = document.createRange();
      range.setStart(node, at);
      range.collapse(true);
      document.getSelection()?.removeAllRanges();
      document.getSelection()?.addRange(range);
    },
    [inner, offset] as const,
  );
}

export const activeId = (page: Page): Promise<string | undefined> => page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName);
