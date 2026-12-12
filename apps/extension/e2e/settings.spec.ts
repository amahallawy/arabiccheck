// The popup and options page (Part G, #56; spec Story 5, FR-009, FR-010, FR-013, FR-016; AgDR-0027): switching a site
// or everything off removes the marks at once and checks nothing; switching on checks again; the popup says where the
// extension can't run and which checker failed and why; the word list's words aren't flagged until removed; nothing
// goes to storage.sync. The popup is the real one, opened by the service worker (e2e/popup.ts).
import type { Page, Worker } from "@playwright/test";
import { cp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { errorsOf, expect, EXTENSION, test } from "./fixtures.ts";
import { openPopup } from "./popup.ts";
import { marked, marks } from "./ui.ts";

// Only the calls these tests make, in the service worker.
declare const chrome: {
  runtime: { sendMessage(message: unknown): Promise<unknown> };
  storage: {
    sync: { get(keys: null): Promise<Record<string, unknown>> };
    local: { get(keys: string): Promise<Record<string, unknown>> };
  };
};

/** How many checks the host has received: a count only. */
const checks = (background: Worker): Promise<number> =>
  background.evaluate(async () => ((await chrome.runtime.sendMessage({ type: "status" })) as { checks: number }).checks);
const synced = (background: Worker): Promise<Record<string, unknown>> => background.evaluate(() => chrome.storage.sync.get(null));

/** Types in a field, waits past the debounce, and says whether the host received any check meanwhile. */
async function checkedWhileTyping(page: Page, background: Worker, selector: string): Promise<boolean> {
  const before = await checks(background);
  await page.locator(selector).focus();
  await page.keyboard.press("End");
  await page.keyboard.type(" ثم الى البيت");
  await page.waitForTimeout(1000);
  return (await checks(background)) !== before;
}

async function testPageWithMarks(page: Page, testPage: string): Promise<void> {
  await page.goto(testPage);
  await page.locator("#plain").focus();
  await marked(page, "#plain", "الى");
  await page.locator("#textarea").focus();
  await marked(page, "#textarea", "الى");
}

test("switching a site off removes its marks at once and checks nothing there; switching it on checks again (Story 5 scenario 1)", async ({
  context,
  background,
  testPage,
}) => {
  const page = await context.newPage();
  await testPageWithMarks(page, testPage);

  let popup = await openPopup(context, background);
  expect(await popup.text()).toContain("Checking on 127.0.0.1.");
  await popup.click("site");
  await expect.poll(() => popup.text()).toContain("Checking is off on 127.0.0.1.");
  await expect.poll(async () => [...(await marks(page, "#textarea")), ...(await marks(page, "#plain"))]).toEqual([]);
  expect(await page.locator("arabiccheck-ui").count()).toBe(0);
  await popup.close();

  expect(await checkedWhileTyping(page, background, "#textarea")).toBe(false);
  expect(await marks(page, "#textarea")).toEqual([]);

  popup = await openPopup(context, background);
  expect(await popup.evaluate<boolean>("document.getElementById('site').checked")).toBe(false);
  await popup.click("site");
  await expect.poll(() => popup.text()).toContain("Checking on 127.0.0.1.");
  await popup.close();
  await page.locator("#textarea").focus();
  await marked(page, "#textarea", "الى");
  expect(await synced(background)).toEqual({});
});

test("switching checking off everywhere stops every tab's checks, and greys the site's switch (Story 5 scenario 2)", async ({
  context,
  background,
  testPage,
}) => {
  const pages = [await context.newPage(), await context.newPage()];
  for (const page of pages) await testPageWithMarks(page, testPage);

  let popup = await openPopup(context, background);
  await popup.click("everywhere");
  await expect.poll(() => popup.text()).toContain("Checking is off everywhere.");
  expect(await popup.evaluate<boolean>("document.getElementById('site').disabled")).toBe(true);
  await popup.close();
  for (const page of pages) {
    await expect.poll(async () => [...(await marks(page, "#textarea")), ...(await marks(page, "#plain"))]).toEqual([]);
  }
  for (const page of pages) {
    await page.bringToFront();
    expect(await checkedWhileTyping(page, background, "#textarea")).toBe(false);
  }

  popup = await openPopup(context, background);
  await popup.click("everywhere");
  await expect.poll(() => popup.text()).toContain("Checking on 127.0.0.1.");
  await popup.close();
  await pages[1]?.locator("#textarea").focus();
  if (pages[1] !== undefined) await marked(pages[1], "#textarea", "الى");
  expect(await synced(background)).toEqual({});
});

test("says the extension can't run on a browser page, and the checkers start with the first check", async ({ context, background }) => {
  const page = await context.newPage();
  await page.goto("chrome://version/");
  const popup = await openPopup(context, background);
  const text = await popup.text();
  expect(text).toContain("ArabicCheck can't run on this page. If it's a web page, reload it.");
  expect(text).toContain("The checkers start the first time you type in a box.");
  expect(await popup.evaluate<boolean>("document.getElementById('site-row').hidden")).toBe(true);
  await popup.close();
});

test("never flags a word added in the options page, and flags it again once removed (FR-009)", async ({ context, background, extensionId, testPage }) => {
  const page = await context.newPage();
  await page.goto(testPage);
  await page.locator("#textarea").focus();
  await marked(page, "#textarea", "الرياظ");

  const options = await context.newPage();
  const errors = errorsOf(options);
  await options.goto(`chrome-extension://${extensionId}/options/options.html`);
  await expect(options.locator("#empty")).toBeVisible();
  await options.locator("#word").fill(" الرياظ ");
  await options.locator("#word").press("Enter");
  await expect(options.locator("#words li span")).toHaveText(["الرياظ"]);
  await expect(options.locator("#word")).toHaveValue("");
  await options.locator("#word").fill("الرياظ");
  await options.locator("#word").press("Enter");
  await expect(options.locator("#problem")).toHaveText("That word is already on the list.");

  await page.bringToFront();
  await expect.poll(() => marks(page, "#textarea")).not.toContain("الرياظ");
  expect(await marks(page, "#textarea")).toContain("الى");

  await options.bringToFront();
  await options.getByRole("button", { name: /^Remove \u2068?الرياظ\u2069?$/ }).click();
  await expect(options.locator("#empty")).toBeVisible();
  await page.bringToFront();
  await marked(page, "#textarea", "الرياظ");
  expect(errors).toEqual([]);
  expect(await synced(background)).toEqual({});
});

test("relaxed leaves the listed forms alone and still flags other mistakes; strict MSA flags them again (Story 6)", async ({
  context,
  background,
  extensionId,
  testPage,
}) => {
  const page = await context.newPage();
  await page.goto(testPage);
  await page.locator("#textarea").focus();
  await marked(page, "#textarea", "الرياظ");
  expect(await marks(page, "#textarea")).toEqual(["الى", "المدرسه", "الرياظ"]);

  const options = await context.newPage();
  await options.goto(`chrome-extension://${extensionId}/options/options.html`);
  await expect(options.locator('input[name="mode"][value="strict"]')).toBeChecked();
  await options.locator('input[name="mode"][value="relaxed"]').check();
  await expect.poll(() => background.evaluate(() => chrome.storage.local.get("mode"))).toEqual({ mode: "relaxed" });

  await page.bringToFront();
  await expect.poll(() => marks(page, "#textarea")).toEqual(["الرياظ"]);

  await options.bringToFront();
  await options.locator('input[name="mode"][value="strict"]').check();
  await page.bringToFront();
  await expect.poll(() => marks(page, "#textarea"), { timeout: 30_000 }).toEqual(["الى", "المدرسه", "الرياظ"]);
  expect(await synced(background)).toEqual({});
});

test.describe("in Arabic", () => {
  test.use({ uiLanguage: "ar" });

  test("the popup and options page are in Arabic, right to left (FR-013)", async ({ context, background, extensionId, testPage }) => {
    const page = await context.newPage();
    await page.goto(testPage);
    const popup = await openPopup(context, background);
    expect(await popup.evaluate<string>("document.documentElement.dir")).toBe("rtl");
    expect(await popup.text()).toContain("التدقيق يعمل في 127.0.0.1.");
    await popup.close();
    const options = await context.newPage();
    await options.goto(`chrome-extension://${extensionId}/options/options.html`);
    await expect(options.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(options.locator("h2")).toHaveText(["مدى الصرامة", "قائمة كلماتك"]);
    await expect(options.locator(".mode strong")).toHaveText(["الفصحى الصارمة", "مرن"]);
  });
});

test.describe("with a changed English word list", () => {
  const changed = join(tmpdir(), "arabiccheck-e2e-popup-models");
  test.use({ extensionPath: changed });

  test.beforeAll(async () => {
    await rm(changed, { recursive: true, force: true });
    await cp(EXTENSION, changed, { recursive: true });
    const file = join(changed, "models/en/words.txt");
    const bytes = await readFile(file);
    bytes[0] = bytes[0] === 0x41 ? 0x42 : 0x41; // same size, different bytes: only the hash can tell
    await writeFile(file, bytes);
  });
  test.afterAll(() => rm(changed, { recursive: true, force: true }));

  test("the popup says English couldn't load and why, and Arabic is ready (FR-016)", async ({ context, background, testPage }) => {
    const page = await context.newPage();
    await page.goto(testPage);
    await page.locator("#textarea").focus();
    await marked(page, "#textarea", "الى");
    const popup = await openPopup(context, background);
    await expect.poll(() => popup.text(), { timeout: 30_000 }).toContain("Arabic: ready");
    const text = await popup.text();
    expect(text).toMatch(/English: couldn't load, so it isn't checked\. .*SHA-256 doesn't match the lock file/);
    await popup.close();
  });
});
