// The fields the content script checks and the ones it leaves alone (Part D, #53; spec FR-006, FR-014, SC-003;
// AgDR-0024), counted at the host: its status reply says how many checks it has received, never their text.
import { chromium, type Page, type Worker } from "@playwright/test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { errorsOf, expect, EXTENSION, test } from "./fixtures.ts";
import { contentReady, marked } from "./ui.ts";

declare const chrome: {
  runtime: { sendMessage(message: unknown): Promise<unknown> };
};

/** How many checks the host has received; 0 while there is no host, which is the case until a field is checked. */
async function checks(background: Worker): Promise<number> {
  const reply = await background.evaluate(() => chrome.runtime.sendMessage({ type: "status" }).catch(() => undefined));
  return (reply as { checks?: number } | undefined)?.checks ?? 0;
}

/** Each excluded field of the test page (FR-006 and the code editor, FR-014), with what typing adds to it. */
const EXCLUDED = ["#password", "#card", "#otp", "#new-password", "#readonly", "#disabled", "#no-spellcheck", "#no-spellcheck-inherited", "#code"];

async function typeInto(page: Page, selector: string, text: string): Promise<void> {
  await page.locator(selector).focus();
  await page.keyboard.press("End");
  await page.keyboard.type(text);
}

/** Every element's tag and attributes, in order, without text or form values: what an added element or attribute changes. */
const shape = (page: Page): Promise<string> =>
  page.evaluate(() =>
    [...document.querySelectorAll("*")]
      .map((element) => `${element.tagName}${[...element.attributes].map((a) => ` ${a.name}=${JSON.stringify(a.value)}`).join("")}`)
      .join("\n"),
  );

test("sends no text from any excluded field, and counts the first checked one (FR-006)", async ({ context, background, testPage }) => {
  const page = await context.newPage();
  const errors = errorsOf(page);
  await page.goto(testPage);
  for (const selector of EXCLUDED) await typeInto(page, selector, " recieve الى");
  await page.waitForTimeout(1_000); // four times the 250 ms debounce
  expect(await checks(background)).toBe(0);

  await typeInto(page, "#textarea", " وكتبت");
  await expect.poll(() => checks(background)).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test("stops checking a field the moment it becomes a password, while typing and on its next focus (FR-006)", async ({ context, background, testPage }) => {
  const page = await context.newPage();
  await page.goto(testPage);
  await typeInto(page, "#input", " recieve");
  await expect.poll(() => checks(background)).toBeGreaterThan(0);
  await page.waitForTimeout(1_000);
  const before = await checks(background);
  // A "hide password" button: the same box, now a password.
  await page.evaluate(() => document.querySelector("#input")?.setAttribute("type", "password"));
  await page.keyboard.type(" secret");
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await typeInto(page, "#input", " more");
  await page.waitForTimeout(1_000);
  expect(await checks(background)).toBe(before);
});

test("leaves excluded fields as they were: no element or attribute added, no key or input stopped", async ({ context, testPage }) => {
  const page = await context.newPage();
  await page.addInitScript(() => {
    // The page's own last listeners see whether anything before them stopped an event.
    const stopped: string[] = [];
    for (const type of ["keydown", "keypress", "beforeinput", "input", "keyup", "focusin", "click"]) {
      window.addEventListener(type, (event) => {
        if (event.defaultPrevented) stopped.push(type);
      });
    }
    Object.assign(window, { stopped });
  });
  await page.goto(testPage);
  const before = await shape(page);
  const values = await page.evaluate((selectors) => selectors.map((s) => (document.querySelector(s) as HTMLInputElement | null)?.value ?? null), EXCLUDED);

  for (const selector of EXCLUDED) await typeInto(page, selector, " abc");
  await page.waitForTimeout(500);

  expect(await shape(page)).toBe(before);
  expect(await page.evaluate(() => (window as unknown as { stopped: string[] }).stopped)).toEqual([]);
  // Each field holds exactly what typing gave it: the editable ones their text plus " abc", the others unchanged.
  const after = await page.evaluate((selectors) => selectors.map((s) => (document.querySelector(s) as HTMLInputElement | null)?.value ?? null), EXCLUDED);
  const editable = new Set(["#password", "#card", "#otp", "#new-password", "#no-spellcheck", "#no-spellcheck-inherited"]);
  expect(after).toEqual(values.map((value, i) => (editable.has(EXCLUDED[i] ?? "") ? `${value ?? ""} abc` : value)));
  expect(await page.locator("#code").textContent()).toBe("const recieve = form; abc");
});

test("checks a region inside a frame as a field of its own", async ({ context, background, testPage }) => {
  const page = await context.newPage();
  await page.goto(testPage);
  const frame = page.frameLocator("#framed");
  await frame.locator("#in-frame").click();
  await page.keyboard.press("End");
  await page.keyboard.type(" اليوم");
  await expect.poll(() => checks(background)).toBeGreaterThan(0);
});

test("checks a box in a frame that was focused and left before the frame knew its site (#70)", async ({ context, background, testPage }) => {
  const page = await context.newPage();
  await page.goto(testPage);
  await contentReady(background, page);
  await contentReady(background, page, "about:srcdoc");
  const frame = page.frame({ url: "about:srcdoc" });
  if (frame === null) throw new Error("no srcdoc frame");
  // The frame learns its site from the checker host only after its first focused box asks; focus leaves at once.
  await frame.locator("#in-frame").focus();
  await page.locator("#correct").focus();
  await expect
    .poll(
      () =>
        frame.evaluate(() => {
          const highlight = CSS.highlights.get("arabiccheck") as unknown as Set<Range> | undefined;
          return [...(highlight ?? [])].map((range) => range.toString());
        }),
      { timeout: 60_000 },
    )
    .toContain("الرياظ");
});

test("checks long text by paragraph, the edited one first and the rest swept after it", async ({ context, background, testPage }) => {
  const page = await context.newPage();
  await page.goto(testPage);
  const paragraphs = await page.locator("#long p").count();
  expect(paragraphs).toBeGreaterThan(10);
  await page.locator("#long p").first().click();
  await page.keyboard.press("End");
  await page.keyboard.type(" اليوم");
  // The edited paragraph, then every other one, one at a time: at least one check per paragraph.
  await expect.poll(() => checks(background), { timeout: 45_000 }).toBeGreaterThanOrEqual(paragraphs);
});

/**
 * Installs the extension into a running browser over the DevTools protocol (Chrome's `Extensions.loadUnpacked`),
 * through the browser's own endpoint: a command-line extension can't be reloaded in Chromium, so a fresh install
 * stands in for "the extension arrives while the tab is open". Node's built-in WebSocket; no dependency.
 */
async function installOverDevTools(profile: string, path: string): Promise<void> {
  // Two lines: the port, then the browser endpoint's path.
  const [port, endpoint] = (await readFile(join(profile, "DevToolsActivePort"), "utf8")).split(/\r?\n/);
  const socket = new WebSocket(`ws://127.0.0.1:${port}${endpoint}`);
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });
  const reply = new Promise<string>((resolve) => socket.addEventListener("message", (event) => resolve(String(event.data)), { once: true }));
  socket.send(JSON.stringify({ id: 1, method: "Extensions.loadUnpacked", params: { path } }));
  const answer = JSON.parse(await reply) as { result?: { id?: string }; error?: { message?: string } };
  socket.close();
  if (answer.result?.id === undefined) throw new Error(`Extensions.loadUnpacked failed: ${answer.error?.message ?? "no id"}`);
}

test("puts itself into a page that was open before it was installed, without a reload", async ({ testPage }) => {
  // Its own browser: the extension must not be there when the page loads, so Chromium runs no declared content script in it.
  const profile = await mkdtemp(join(tmpdir(), "arabiccheck-e2e-install-"));
  const context = await chromium.launchPersistentContext(profile, {
    channel: "chromium",
    ignoreDefaultArgs: ["--disable-extensions"],
    args: ["--enable-unsafe-extension-debugging", "--remote-debugging-port=0"],
  });
  try {
    const page = await context.newPage();
    const errors = errorsOf(page);
    await page.goto(testPage);
    await installOverDevTools(profile, EXTENSION);
    const background = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
    await expect.poll(() => page.evaluate(() => document.readyState)).toBe("complete");
    // The injected copy takes the page as it is: typing in a field it never saw load is checked.
    await expect
      .poll(async () => {
        await typeInto(page, "#textarea", " و");
        return checks(background);
      }, { timeout: 30_000 })
      .toBeGreaterThan(0);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
    await rm(profile, { recursive: true, force: true });
  }
});

test("runs no main-thread task over 50 ms while typing in short, formatted and long fields and drawing their marks (SC-003)", async ({ context, background, testPage }) => {
  const page = await context.newPage();
  await page.addInitScript(() => {
    const tasks: { start: number; duration: number }[] = [];
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) tasks.push({ start: entry.startTime, duration: entry.duration });
    }).observe({ type: "longtask", buffered: true });
    Object.assign(window, { tasks });
  });
  await page.goto(testPage);
  await page.waitForTimeout(500); // the page's own load is not typing
  const from = await page.evaluate(() => performance.now());

  for (const selector of ["#textarea", "#input", "#styled-rtl", "#formatted", "#long"]) {
    await page.locator(selector).click();
    await page.keyboard.press("End");
    await page.keyboard.type(" ذهبت الى المدرسه and recieve it", { delay: 30 });
  }
  await expect.poll(() => checks(background), { timeout: 30_000 }).toBeGreaterThan(0);
  // The marks are drawn while the page is measured (Part F); a text box's only while it shows.
  await page.locator("#textarea").scrollIntoViewIfNeeded();
  await marked(page, "#textarea", "الرياظ");
  await marked(page, "#formatted", "recieve");
  await page.waitForTimeout(1_500); // answers arriving and the long text's sweep, while the page stays idle

  const tasks = await page.evaluate((from) => (window as unknown as { tasks: { start: number; duration: number }[] }).tasks.filter((t) => t.start >= from), from);
  expect(tasks).toEqual([]);
});
