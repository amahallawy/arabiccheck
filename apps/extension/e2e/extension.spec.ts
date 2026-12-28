// The extension loads in Chromium and its parts start (Part B, #51). Later parts add the
// checking, accepting and no-network tests on the same test page (design, Tests).
import { CHROME_ID } from "../scripts/lib/manifest.ts";
import { errorsOf, expect, test } from "./fixtures.ts";

// Only the calls these tests make, in the service worker and the extension's pages.
declare const chrome: {
  runtime: { getManifest(): { version: string; manifest_version: number } };
  tabs: {
    query(info: object): Promise<{ id?: number; url?: string }[]>;
    sendMessage(tabId: number, message: unknown, options?: { frameId?: number }): Promise<unknown>;
  };
};

test("loads with its fixed id, its service worker running", async ({ background, extensionId }) => {
  expect(extensionId).toBe(CHROME_ID);
  expect(new URL(background.url()).pathname).toBe("/background.js");
  expect(await background.evaluate(() => chrome.runtime.getManifest().manifest_version)).toBe(3);
});

test("runs its content script on the test page, which answers a ping", async ({ context, background, testPage }) => {
  const page = await context.newPage();
  const errors = errorsOf(page);
  await page.goto(testPage);
  const ping = (url: string) =>
    background.evaluate(async (url) => {
      const tab = (await chrome.tabs.query({})).find((each) => each.url === url);
      if (tab?.id === undefined) return "no tab";
      try {
        return await chrome.tabs.sendMessage(tab.id, { type: "ping" }, { frameId: 0 });
      } catch (error) {
        return `no answer: ${String(error)}`;
      }
    }, url);
  // The top frame answers with its host name, for the popup's site switch (AgDR-0027).
  await expect.poll(() => ping(testPage)).toEqual({ type: "pong", host: new URL(testPage).hostname });
  expect(errors).toEqual([]);
});

test("the test page has every field FR-015 asks for", async ({ context, testPage }) => {
  const page = await context.newPage();
  await page.goto(testPage);
  for (const field of ["textarea#textarea", "input#input[type=text]", "#plain[contenteditable]", "#formatted[contenteditable] b"]) {
    await expect(page.locator(field), field).toHaveCount(1);
  }
  // One excluded field of each FR-006 kind.
  const excluded = page.locator("section[aria-labelledby=excluded]");
  for (const field of [
    "input[type=password]",
    "[autocomplete^=cc-]",
    "[autocomplete=one-time-code]",
    "textarea[readonly]",
    "textarea[disabled]",
    "[spellcheck=false]",
  ]) {
    expect(await excluded.locator(field).count(), field).toBeGreaterThan(0);
  }
  await expect(page.locator("#textarea")).toHaveValue("ذهبت الى المدرسه في الرياظ");
  await expect(page.locator("#input")).toHaveValue("I got a letter form the bank and recieve it");
});

for (const [path, heading] of [
  ["popup/popup.html", "ArabicCheck"],
  ["options/options.html", "ArabicCheck settings"],
] as const) {
  test(`${path} shows its English text, left to right, without errors`, async ({ context, extensionId }) => {
    const page = await context.newPage();
    const errors = errorsOf(page);
    await page.goto(`chrome-extension://${extensionId}/${path}`);
    await expect(page.locator("h1")).toHaveText(heading);
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
    expect(errors).toEqual([]);
  });
}

test.describe("in a browser whose UI is Arabic", () => {
  test.use({ uiLanguage: "ar" });

  test("the extension's pages are in Arabic, right to left (FR-013)", async ({ context, extensionId }) => {
    const page = await context.newPage();
    const errors = errorsOf(page);
    await page.goto(`chrome-extension://${extensionId}/options/options.html`);
    await expect(page.locator("h1")).toHaveText("إعدادات ArabicCheck");
    await expect(page.locator("html")).toHaveAttribute("lang", "ar");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await page.goto(`chrome-extension://${extensionId}/popup/popup.html`);
    await expect(page.locator("p.note")).toHaveText("يدقّق العربية والإنجليزية على هذا الجهاز، ولا يغادره شيء مما تكتب.");
    expect(errors).toEqual([]);
  });
});

test("the checker host's page is cross-origin isolated, so the models can use threads", async ({ context, extensionId }) => {
  const page = await context.newPage();
  const errors = errorsOf(page);
  await page.goto(`chrome-extension://${extensionId}/host/host.html`);
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(true);
  expect(errors).toEqual([]);
});

test("the package holds every locked model byte for byte, the runtime with its notices, and a NOTICE naming each source", async ({
  context,
  extensionId,
}) => {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/options/options.html`);
  const report = await page.evaluate(async () => {
    const hex = (bytes: ArrayBuffer): string =>
      [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
    const lock = (await (await fetch("/models/lock.json")).json()) as {
      sets: { id: string; source: string; files: { name: string; size: number; sha256: string }[] }[];
    };
    const files: string[] = [];
    const mismatched: string[] = [];
    for (const set of lock.sets) {
      for (const file of set.files) {
        const path = `${set.id}/${file.name}`;
        files.push(path);
        const bytes = await (await fetch(`/models/${path}`)).arrayBuffer();
        const sha256 = hex(await crypto.subtle.digest("SHA-256", bytes));
        if (bytes.byteLength !== file.size || sha256 !== file.sha256) mismatched.push(path);
      }
    }
    const notice = await (await fetch("/NOTICE")).text();
    const runtime = await Promise.all(
      ["/ort/ort-wasm-simd-threaded.wasm", "/ort/ort-wasm-simd-threaded.mjs"].map(async (path) => (await fetch(path)).ok),
    );
    const runtimeNotices = await (await fetch("/ort/ThirdPartyNotices.txt")).text();
    return {
      files: files.length,
      mismatched,
      runtimeNotices: runtimeNotices.startsWith("THIRD PARTY SOFTWARE NOTICES"),
      unnamedSources: lock.sets.filter((set) => !notice.includes(set.source)).map((set) => set.id),
      runtime,
    };
  });
  expect(report.files).toBeGreaterThan(10);
  expect(report.mismatched).toEqual([]);
  expect(report.unnamedSources).toEqual([]);
  expect(report.runtime).toEqual([true, true]);
  expect(report.runtimeNotices).toBe(true);
});
