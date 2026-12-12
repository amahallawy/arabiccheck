// The suggestion card (Part E, #54; spec Story 4, FR-003, FR-004, FR-005, FR-009, FR-013; AgDR-0020, AgDR-0025):
// accept, ignore, always ignore and undo on the test page, by keyboard and by mouse, in both UI languages. The list and
// card sit in a closed shadow root, which page scripts can't open: these tests read it over the DevTools protocol.
import { chromium, type BrowserContext, type Page, type Worker } from "@playwright/test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { errorsOf, expect, EXTENSION, test } from "./fixtures.ts";

declare const chrome: {
  runtime: { sendMessage(message: unknown): Promise<unknown> };
  tabs: { query(query: object): Promise<{ id?: number; url?: string }[]>; sendMessage(tabId: number, message: unknown): Promise<unknown> };
  storage: { local: { get(key: string): Promise<Record<string, unknown>> } };
};

/** A node of `DOM.getDocument` with `pierce`, which includes closed shadow roots. */
interface DomNode {
  readonly nodeId: number;
  readonly nodeType: number;
  readonly nodeName: string;
  readonly nodeValue: string;
  readonly attributes?: readonly string[];
  readonly children?: readonly DomNode[];
  readonly shadowRoots?: readonly DomNode[];
}

const attr = (node: DomNode, name: string): string | undefined => {
  const list = node.attributes ?? [];
  for (let i = 0; i < list.length; i += 2) if (list[i] === name) return list[i + 1];
  return undefined;
};
const kids = (node: DomNode): readonly DomNode[] => [...(node.shadowRoots ?? []), ...(node.children ?? [])];
const textOf = (node: DomNode): string => (node.nodeType === 3 ? node.nodeValue : kids(node).map(textOf).join(""));
function findAll(node: DomNode, test: (node: DomNode) => boolean, out: DomNode[] = []): DomNode[] {
  if (test(node)) out.push(node);
  for (const child of kids(node)) findAll(child, test, out);
  return out;
}
const hasClass = (name: string) => (node: DomNode): boolean => (attr(node, "class") ?? "").split(" ").includes(name);

/** Runs `use` over the page's whole DOM, closed shadow roots included, in one DevTools session. */
async function withDom<T>(page: Page, use: (root: DomNode, send: (method: string, params: object) => Promise<unknown>) => Promise<T>): Promise<T> {
  const session = await page.context().newCDPSession(page);
  try {
    const { root } = (await session.send("DOM.getDocument", { depth: -1, pierce: true })) as { root: DomNode };
    return await use(root, (method, params) => session.send(method as "DOM.getBoxModel", params));
  } finally {
    await session.detach();
  }
}

/** The extension's UI in the top frame: the list's entries and the open card, if any. */
interface Ui {
  readonly list: string[];
  readonly card: {
    readonly lang: string | undefined;
    readonly dir: string | undefined;
    readonly label: string | undefined;
    readonly words: string;
    readonly kind?: { readonly text: string; readonly lang: string | undefined; readonly dir: string | undefined };
    readonly actions: { readonly lang: string | undefined; readonly dir: string | undefined; readonly buttons: string[]; readonly labels: string[] };
    readonly message?: string;
  } | null;
}

function uiOf(root: DomNode): { list: DomNode | undefined; card: DomNode | undefined } {
  const host = findAll(root, (node) => node.nodeName === "ARABICCHECK-UI")[0];
  const shadow = host?.shadowRoots?.[0];
  if (shadow === undefined) return { list: undefined, card: undefined };
  const visible = (node: DomNode | undefined): DomNode | undefined => (node === undefined || attr(node, "hidden") !== undefined ? undefined : node);
  return { list: visible(findAll(shadow, hasClass("list"))[0]), card: visible(findAll(shadow, hasClass("card"))[0]) };
}

const ui = (page: Page): Promise<Ui> =>
  withDom(page, async (root) => {
    const { list, card } = uiOf(root);
    const entries = list === undefined ? [] : findAll(list, (node) => node.nodeName === "BUTTON").map(textOf);
    if (card === undefined) return { list: entries, card: null };
    const kind = findAll(card, hasClass("kind"))[0];
    const actions = findAll(card, hasClass("actions"))[0];
    const message = findAll(card, hasClass("message"))[0];
    const buttons = actions === undefined ? [] : findAll(actions, (node) => node.nodeName === "BUTTON");
    return {
      list: entries,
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

/** Clicks the list entry or card button whose text includes `text`, with the mouse, where it is on screen. */
async function clickUi(page: Page, text: string): Promise<void> {
  const point = await withDom(page, async (root, send) => {
    const { list, card } = uiOf(root);
    const button = [list, card].flatMap((part) => (part === undefined ? [] : findAll(part, (node) => node.nodeName === "BUTTON"))).find((node) => textOf(node).includes(text));
    if (button === undefined) throw new Error(`no button with "${text}"`);
    const { model } = (await send("DOM.getBoxModel", { nodeId: button.nodeId })) as { model: { content: number[] } };
    const [x1 = 0, y1 = 0, , , x3 = 0, y3 = 0] = model.content;
    return { x: (x1 + x3) / 2, y: (y1 + y3) / 2 };
  });
  await page.mouse.click(point.x, point.y);
}

/** The `open-card` shortcut as the background relays it (a browser shortcut can't be pressed from a test). */
async function shortcut(background: Worker, page: Page): Promise<unknown> {
  return background.evaluate(async (url) => {
    const tab = (await chrome.tabs.query({})).find((t) => t.url === url);
    if (tab?.id === undefined) throw new Error(`no tab at ${url}`);
    return chrome.tabs.sendMessage(tab.id, { type: "open-card" });
  }, page.url());
}

/** Focuses a text box with the caret at `caret`. */
async function caretIn(page: Page, selector: string, caret: number): Promise<void> {
  await page.locator(selector).focus();
  await page.locator(selector).evaluate((element: HTMLTextAreaElement | HTMLInputElement, at) => element.setSelectionRange(at, at), caret);
}

/** Focuses a region with the caret `offset` characters into the first text inside `inner`. */
async function caretInRegion(page: Page, selector: string, inner: string, offset: number): Promise<void> {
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

/** Waits until the list shows a suggestion with this replacement: the checkers' first answer can take a while. */
const listed = (page: Page, replacement: string): Promise<void> =>
  expect.poll(async () => (await ui(page)).list.some((entry) => entry.includes(replacement)), { timeout: 60_000 }).toBe(true);

const activeId = (page: Page): Promise<string | undefined> => page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName);

test.describe("in an English browser", () => {
  test("accepts by keyboard in a text box: focus moves into the card, Enter accepts, Ctrl+Z undoes (FR-003, FR-004)", async ({ context, background, testPage }) => {
    const page = await context.newPage();
    const errors = errorsOf(page);
    await page.goto(testPage);
    const textarea = page.locator("#textarea");
    await caretIn(page, "#textarea", 6); // inside الى
    await listed(page, "إلى");

    expect(await shortcut(background, page)).toEqual({ opened: true });
    const { card } = await ui(page);
    // Arabic suggestion: the card is right to left and Arabic; its labels are the UI's, English, left to right.
    expect(card).toMatchObject({ lang: "ar", dir: "rtl", label: "Suggestion", actions: { lang: "en", dir: "ltr", buttons: ["accept", "ignore", "always"], labels: ["Accept", "Ignore", "Always ignore"] } });
    expect(card?.words).toContain("الى");
    expect(card?.words).toContain("إلى");
    expect(card?.kind).toMatchObject({ lang: "en", dir: "ltr" });
    expect(card?.kind?.text).toContain("Spelling");
    expect(await activeId(page)).toBe("ARABICCHECK-UI");

    await page.keyboard.press("Enter");
    await expect(textarea).toHaveValue("ذهبت إلى المدرسه في الرياظ");
    expect(await activeId(page)).toBe("textarea");
    // The caret is after the whole fix, as typing it would leave it, though only its first letter was replaced.
    expect(await textarea.evaluate((box: HTMLTextAreaElement) => [box.selectionStart, box.selectionEnd])).toEqual([8, 8]);
    expect((await ui(page)).card).toBeNull();

    await page.keyboard.press("Control+z");
    await expect(textarea).toHaveValue("ذهبت الى المدرسه في الرياظ");
    expect(errors).toEqual([]);
  });

  test("keeps focus in the card with Tab, and Escape closes it and gives focus back to the field, unchanged", async ({ context, background, testPage }) => {
    const page = await context.newPage();
    await page.goto(testPage);
    await caretIn(page, "#textarea", 6);
    await listed(page, "إلى");
    await shortcut(background, page);
    for (let i = 0; i < 4; i += 1) await page.keyboard.press("Tab"); // round the three buttons and on
    expect(await activeId(page)).toBe("ARABICCHECK-UI");
    await page.keyboard.press("Shift+Tab");
    expect(await activeId(page)).toBe("ARABICCHECK-UI");

    await page.keyboard.press("Escape");
    expect((await ui(page)).card).toBeNull();
    expect(await activeId(page)).toBe("textarea");
    await expect(page.locator("#textarea")).toHaveValue("ذهبت الى المدرسه في الرياظ");
    expect(await page.locator("#textarea").evaluate((element: HTMLTextAreaElement) => element.selectionStart)).toBe(6);
  });

  test("accepts in the formatted region, keeping the bold and the link, and Ctrl+Z undoes it (Story 2)", async ({ context, background, testPage }) => {
    const page = await context.newPage();
    const errors = errorsOf(page);
    await page.goto(testPage);
    const paragraph = page.locator("#formatted p");
    const original = await paragraph.innerHTML();
    await caretInRegion(page, "#formatted", "#formatted b", 1); // inside الى, which is bold
    await listed(page, "إلى");

    expect(await shortcut(background, page)).toEqual({ opened: true });
    await page.keyboard.press("Enter");
    await expect(paragraph).toHaveText("ذهبت إلى المدرسه في الرياظ");
    // Only the word changed: the bold, the space after it and the link are as they were.
    expect(await paragraph.innerHTML()).toBe(original.replace("<b>الى</b>", "<b>إلى</b>"));
    // The caret is at the end of the bold word, so what is typed next follows the fix.
    expect(await page.evaluate(() => {
      const selection = getSelection();
      return [selection?.isCollapsed, selection?.focusNode?.parentElement?.tagName, selection?.focusNode?.textContent, selection?.focusOffset];
    })).toEqual([true, "B", "إلى", 3]);

    await page.keyboard.press("Control+z");
    await expect(paragraph).toHaveText("ذهبت الى المدرسه في الرياظ");
    expect(await paragraph.innerHTML()).toBe(original);
    expect(errors).toEqual([]);
  });

  test("opens the card from the list and accepts by mouse, without taking focus from the field", async ({ context, testPage }) => {
    const page = await context.newPage();
    await page.goto(testPage);
    const paragraph = page.locator("#formatted p");
    const original = await paragraph.innerHTML();
    await caretInRegion(page, "#formatted", "#formatted b", 0);
    await listed(page, "المدرسة");

    await clickUi(page, "المدرسة");
    expect((await ui(page)).card?.words).toContain("المدرسه");
    expect(await activeId(page)).toBe("formatted");
    await clickUi(page, "Accept");
    await expect(page.locator("#formatted a")).toHaveText("المدرسة");
    // The link fills the word: it stays, with the space after it.
    expect(await paragraph.innerHTML()).toBe(original.replace(">المدرسه</a>", ">المدرسة</a>"));
    expect(await activeId(page)).toBe("formatted");
  });

  test("ignores a word in its field only", async ({ context, background, testPage }) => {
    const page = await context.newPage();
    await page.goto(testPage);
    await caretIn(page, "#ignore", 6); // ذهبت الى البيت ثم الى المدرسه
    await listed(page, "المدرسة");
    expect((await ui(page)).list.filter((entry) => entry.includes("إلى"))).toHaveLength(2);

    await shortcut(background, page);
    await page.keyboard.press("Tab"); // Ignore
    await page.keyboard.press("Enter");
    await expect.poll(async () => (await ui(page)).list).toEqual([expect.stringContaining("المدرسة")]);
    expect(await activeId(page)).toBe("ignore");

    // Another field still shows it.
    await caretIn(page, "#textarea", 0);
    await listed(page, "إلى");
  });

  test("says when the editor undoes the fix, and leaves that field alone afterwards (FR-004, FR-014)", async ({ context, background, testPage }) => {
    const page = await context.newPage();
    await page.goto(testPage);
    // An editor that puts its text back after every edit.
    await page.evaluate(() => {
      const plain = document.querySelector("#plain");
      const original = plain?.textContent ?? "";
      plain?.addEventListener("input", () => {
        if (plain.textContent !== original) plain.textContent = original;
      });
    });
    await caretInRegion(page, "#plain", "#plain", 6);
    await listed(page, "إلى");

    await shortcut(background, page);
    await page.keyboard.press("Enter");
    await expect.poll(async () => (await ui(page)).card?.message ?? "").toContain("Couldn't apply this here");
    expect((await ui(page)).card?.actions.buttons).toEqual(["close"]);
    expect(await activeId(page)).toBe("ARABICCHECK-UI");
    await expect(page.locator("#plain")).toHaveText("ذهبت الى المدرسه في الرياظ");

    await page.keyboard.press("Enter"); // Close
    expect((await ui(page)).card).toBeNull();
    expect(await activeId(page)).toBe("plain");
    expect((await ui(page)).list).toEqual([]);
  });
});

test.describe("in an Arabic browser", () => {
  test.use({ uiLanguage: "ar" });

  test("shows an English suggestion's card left to right, with Arabic labels right to left (FR-013)", async ({ context, background, testPage }) => {
    const page = await context.newPage();
    await page.goto(testPage);
    await caretIn(page, "#input", 16); // inside "form"
    await listed(page, "from");
    expect(await shortcut(background, page)).toEqual({ opened: true });
    const { card } = await ui(page);
    expect(card).toMatchObject({ lang: "en", dir: "ltr", label: "اقتراح", actions: { lang: "ar", dir: "rtl", labels: ["قبول", "تجاهل", "تجاهل دائمًا"] } });
    expect(card?.kind).toMatchObject({ lang: "ar", dir: "rtl" });
    await page.keyboard.press("Escape");
    expect(await activeId(page)).toBe("input");
  });
});

/** The browser with the extension on a profile kept on disk, so a second launch is a restart. */
function launch(profile: string): Promise<BrowserContext> {
  return chromium.launchPersistentContext(profile, {
    channel: "chromium",
    locale: "en",
    env: { ...process.env, LANGUAGE: "en" },
    args: ["--lang=en", `--disable-extensions-except=${EXTENSION}`, `--load-extension=${EXTENSION}`],
  });
}

const serviceWorker = async (context: BrowserContext): Promise<Worker> => context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
const storedWords = (background: Worker): Promise<unknown> => background.evaluate(async () => (await chrome.storage.local.get("words"))["words"]);

test("always ignore stops a word in every field, and still does after a browser restart (FR-009)", async ({ testPage }) => {
  const profile = await mkdtemp(join(tmpdir(), "arabiccheck-e2e-words-"));
  try {
    const first = await launch(profile);
    try {
      const background = await serviceWorker(first);
      const page = await first.newPage();
      await page.goto(testPage);
      await caretIn(page, "#ignore", 6);
      await listed(page, "المدرسة");
      await shortcut(background, page);
      await page.keyboard.press("Tab");
      await page.keyboard.press("Tab"); // Always ignore
      await page.keyboard.press("Enter");
      await expect.poll(() => storedWords(background)).toEqual(["الى"]);
      await expect.poll(async () => (await ui(page)).list).toEqual([expect.stringContaining("المدرسة")]);

      await caretIn(page, "#textarea", 0);
      await listed(page, "الرياض");
      expect((await ui(page)).list.some((entry) => entry.includes("إلى"))).toBe(false);
    } finally {
      await first.close();
    }

    const second = await launch(profile);
    try {
      const background = await serviceWorker(second);
      expect(await storedWords(background)).toEqual(["الى"]);
      const page = await second.newPage();
      await page.goto(testPage);
      await caretIn(page, "#textarea", 0);
      await listed(page, "الرياض");
      expect((await ui(page)).list.some((entry) => entry.includes("إلى"))).toBe(false);
    } finally {
      await second.close();
    }
  } finally {
    await rm(profile, { recursive: true, force: true });
  }
});
