// The checker host (Part C, #52; AgDR-0018, AgDR-0023): one host for every tab, each field's own
// latest answer, a changed model file turning off only what it belongs to, and no request leaving
// the browser while it starts and checks (SC-005).
import type { Page } from "@playwright/test";
import { cp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { errorsOf, expect, EXTENSION, test } from "./fixtures.ts";

// Only the calls these tests make, in the service worker and the extension's pages.
declare const chrome: {
  runtime: {
    sendMessage(message: unknown): Promise<unknown>;
    connect(info: { name: string }): { postMessage(message: unknown): void; onMessage: { addListener(listener: (message: unknown) => void): void } };
    getContexts(filter: { contextTypes: string[] }): Promise<unknown[]>;
  };
};

/** What an extension page keeps while it acts as a content script would: its port and what came back. */
interface Probe {
  readonly probe: { readonly received: Message[]; readonly port: { postMessage(message: unknown): void } };
}
interface Message {
  readonly type: string;
  readonly lang?: string;
  readonly part?: string;
  readonly file?: string;
  readonly message?: string;
  readonly field?: string;
  readonly version?: number;
  readonly suggestions?: readonly { readonly lang: string; readonly replacement: string }[];
}

/** Opens a page of the extension and connects to the host from it, as a content script does: ensure-host, then a port. */
async function connected(page: Page, extensionId: string): Promise<void> {
  await page.goto(`chrome-extension://${extensionId}/popup/popup.html`);
  await page.evaluate(async () => {
    const reply = (await chrome.runtime.sendMessage({ type: "ensure-host" })) as { type?: string } | undefined;
    if (reply?.type !== "host-ready") throw new Error(`ensure-host answered ${JSON.stringify(reply)}`);
    const port = chrome.runtime.connect({ name: "check" });
    const received: unknown[] = [];
    port.onMessage.addListener((message) => received.push(message));
    Object.assign(globalThis, { probe: { received, port } });
  });
}

const send = (page: Page, message: object): Promise<void> =>
  page.evaluate((message) => (globalThis as unknown as Probe).probe.port.postMessage(message), message);
const received = (page: Page): Promise<Message[]> => page.evaluate(() => (globalThis as unknown as Probe).probe.received);
const answers = async (page: Page, type: "result" | "deep-result"): Promise<Message[]> =>
  (await received(page)).filter((message) => message.type === type);
const readyLanguages = (messages: readonly Message[]): string[] =>
  messages.flatMap((m) => (m.type === "ready" && m.lang !== undefined ? [m.lang] : [])).sort();

test("loads the models once for every tab, and answers each field with its own latest check (FR-007)", async ({
  context,
  background,
  extensionId,
}) => {
  const [a, b] = [await context.newPage(), await context.newPage()];
  const errors = [...errorsOf(a), ...errorsOf(b)];
  await connected(a, extensionId);
  await connected(b, extensionId);
  await send(a, { type: "check", field: "1", version: 1, text: "I got a letter form the bank" });
  await send(a, { type: "check", field: "1", version: 2, text: "I got a letter form the bank and recieve it" });
  await send(b, { type: "check", field: "1", version: 1, text: "ذهبت الى المدرسه. تتزايد الأعداد المتناقصة ببطء." });

  await expect.poll(async () => (await answers(a, "result")).at(-1)?.version, { timeout: 30_000 }).toBe(2);
  await expect.poll(async () => (await answers(b, "deep-result")).length, { timeout: 30_000 }).toBe(1);

  const latest = (await answers(a, "result")).at(-1);
  expect(latest?.field).toBe("1");
  expect(latest?.suggestions?.map((s) => s.replacement)).toEqual(expect.arrayContaining(["from", "receive"]));
  const [arabic] = await answers(b, "result");
  expect(arabic).toMatchObject({ field: "1", version: 1 });
  // Only the two mistakes: the list of missing words knows "المتناقصة" (AgDR-0034).
  expect(arabic?.suggestions?.map((s) => s.replacement)).toEqual(["إلى", "المدرسة"]);

  // One load: each language reported ready once, to each page (live or replayed), by one offscreen document.
  expect(readyLanguages(await received(a))).toEqual(["ar", "en"]);
  expect(readyLanguages(await received(b))).toEqual(["ar", "en"]);
  expect(await background.evaluate(async () => (await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] })).length)).toBe(1);
  expect(errors).toEqual([]);
});

test("answers the popup's status: not started, then each language ready", async ({ context, background, extensionId }) => {
  const status = () => background.evaluate(() => chrome.runtime.sendMessage({ type: "status" }).catch((error: unknown) => String(error)));
  // Before any check there is no host to answer.
  expect(await status()).toMatch(/Receiving end does not exist/);
  const page = await context.newPage();
  await connected(page, extensionId);
  expect(await status()).toEqual({ type: "status", started: false, statuses: [], checks: 0 });
  await send(page, { type: "check", field: "1", version: 1, text: "form" });
  await expect
    .poll(async () => readyLanguages(((await status()) as { statuses?: Message[] }).statuses ?? []), { timeout: 30_000 })
    .toEqual(["ar", "en"]);
});

test.describe("with every request recorded, loopback included", () => {
  test.use({ recordRequests: true });

  test("starting and checking on the test page makes no request but the test page's own (SC-005)", async ({
    context,
    background,
    recorder,
    testPage,
  }) => {
    const page = await context.newPage();
    const errors = errorsOf(page);
    await page.goto(testPage);
    await page.locator("#textarea").click();
    await page.keyboard.type(" وكتبت الى");
    await page.locator("#input").click();
    await page.keyboard.type(" form");
    await page.locator("#plain").click();
    await page.keyboard.type(" text");
    const status = () => background.evaluate(() => chrome.runtime.sendMessage({ type: "status" }).catch(() => undefined));
    await expect
      .poll(async () => readyLanguages(((await status()) as { statuses?: Message[] } | undefined)?.statuses ?? []), { timeout: 30_000 })
      .toEqual(["ar", "en"]);
    // Time for the deep check's files to load and the checks to run, so a stray request would be recorded.
    await page.waitForTimeout(2_000);
    const own = `http://${new URL(testPage).host}/`;
    expect(recorder?.requests.some((request) => request.includes(own))).toBe(true); // the proxy was in the path
    expect(recorder?.requests.filter((request) => !request.startsWith(`GET ${own}`))).toEqual([]);
    expect(errors).toEqual([]);
  });
});

test.describe("with a changed English word list and changed Arabic word pieces", () => {
  const changed = join(tmpdir(), "arabiccheck-e2e-changed-models");
  test.use({ extensionPath: changed });

  test.beforeAll(async () => {
    await rm(changed, { recursive: true, force: true });
    await cp(EXTENSION, changed, { recursive: true });
    for (const file of ["models/en/words.txt", "models/ar-pieces/vocab.txt"]) {
      const bytes = await readFile(join(changed, file));
      bytes[0] = bytes[0] === 0x41 ? 0x42 : 0x41; // same size, different bytes: only the hash can tell
      await writeFile(join(changed, file), bytes);
    }
  });
  test.afterAll(() => rm(changed, { recursive: true, force: true }));

  test("turns off English and only the Arabic deep check, naming each file (FR-016)", async ({ context, extensionId }) => {
    const page = await context.newPage();
    await connected(page, extensionId);
    await send(page, { type: "check", field: "1", version: 1, text: "ذهبت الى المدرسه. I got a letter form the bank" });
    await expect.poll(async () => (await answers(page, "result")).length, { timeout: 30_000 }).toBe(1);
    await expect
      .poll(async () => (await received(page)).filter((m) => m.type === "load-error").map((m) => `${m.lang}${m.part ? `:${m.part}` : ""} ${m.file}`).sort())
      .toEqual(["ar:deep vocab.txt", "en words.txt"]);
    const errors = (await received(page)).filter((m) => m.type === "load-error");
    for (const error of errors) expect(error.message).toContain("SHA-256 doesn't match the lock file");
    expect(readyLanguages(await received(page))).toEqual(["ar"]);
    const [result] = await answers(page, "result");
    expect(new Set(result?.suggestions?.map((s) => s.lang))).toEqual(new Set(["ar"]));
    expect(result?.suggestions?.map((s) => s.replacement)).toContain("إلى");
  });
});
