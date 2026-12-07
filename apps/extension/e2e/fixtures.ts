// Fixtures for the extension's e2e tests: Playwright's `chromium` channel, which still loads
// unpacked extensions, in a persistent context with dist/chrome (design, Tests; AgDR-0022).
import { chromium, test as base, type BrowserContext, type Page, type Worker } from "@playwright/test";
import { fileURLToPath } from "node:url";
import { serveStatic } from "../scripts/lib/static-server.ts";

const EXTENSION = fileURLToPath(new URL("../dist/chrome", import.meta.url));
const TEST_PAGE = fileURLToPath(new URL("../test-page/", import.meta.url));

interface TestFixtures {
  /** The browser's UI language, which picks the extension's messages: `test.use({ uiLanguage: "ar" })`. */
  readonly uiLanguage: string;
  readonly context: BrowserContext;
  /** The extension's service worker. */
  readonly background: Worker;
  readonly extensionId: string;
}

interface WorkerFixtures {
  /** The test page's URL on 127.0.0.1. */
  readonly testPage: string;
}

// Playwright reads the fixtures a function needs from its first parameter, which must be a
// destructuring pattern even when it needs none: hence `{}`.
export const test = base.extend<TestFixtures, WorkerFixtures>({
  testPage: [
    async ({}, use) => {
      const server = await serveStatic(TEST_PAGE);
      await use(server.url);
      await server.close();
    },
    { scope: "worker" },
  ],
  uiLanguage: ["en", { option: true }],
  context: async ({ uiLanguage }, use) => {
    const context = await chromium.launchPersistentContext("", {
      channel: "chromium",
      locale: uiLanguage,
      // Chromium takes its UI language from --lang on Windows and macOS, from LANGUAGE on Linux (CI).
      env: { ...process.env, LANGUAGE: uiLanguage },
      args: [`--lang=${uiLanguage}`, `--disable-extensions-except=${EXTENSION}`, `--load-extension=${EXTENSION}`],
    });
    await use(context);
    await context.close();
  },
  background: async ({ context }, use) => {
    const [worker] = context.serviceWorkers();
    await use(worker ?? (await context.waitForEvent("serviceworker")));
  },
  extensionId: async ({ background }, use) => {
    await use(new URL(background.url()).host);
  },
});

export { expect } from "@playwright/test";

/** Collects a page's uncaught errors and console errors, from the moment this is called. */
export function errorsOf(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`console: ${message.text()}`);
  });
  return errors;
}
