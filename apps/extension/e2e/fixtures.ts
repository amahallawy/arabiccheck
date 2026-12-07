// Fixtures for the extension's e2e tests: Playwright's `chromium` channel, which still loads
// unpacked extensions, in a persistent context with dist/chrome (design, Tests; AgDR-0022).
import { chromium, test as base, type BrowserContext, type Page, type Worker } from "@playwright/test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { serveStatic } from "../scripts/lib/static-server.ts";
import { recordingProxy, type RecordingProxy } from "./proxy.ts";

/**
 * Playwright 1.65.0's own `--disable-features` list (chromiumSwitches in playwright-core), which keeps Chromium's
 * background requests (network time, search preconnects, optimization hints) off. Chromium keeps only the last
 * `--disable-features` it is given, so the SC-005 run repeats this list and adds AutofillServerCommunication:
 * Chromium otherwise asks content-autofill.googleapis.com about a page's form fields when one gets focus, with or
 * without the extension. Compare this list with playwright-core's when upgrading Playwright.
 */
const PLAYWRIGHT_DISABLED_FEATURES = [
  "AvoidUnnecessaryBeforeUnloadCheckSync",
  "DestroyProfileOnBrowserClose",
  "HttpsUpgrades",
  "HttpsFirstBalancedModeAutoEnable",
  "LensOverlay",
  "MediaRouter",
  "PaintHolding",
  "ThirdPartyStoragePartitioning",
  "AvoidCorsURLLoaderRestartOnRedirect",
  "TcpPortRandomizationWin",
  "OptimizationHints",
  "NetworkTimeServiceQuerying",
  "AimEnabled",
  "PreconnectToSearch",
  "msForceBrowserSignIn",
  "msEdgeUpdateLaunchServicesPreferredVersion",
];

/**
 * A browser profile for the SC-005 run with no spell-check dictionary. On Linux (CI) Chromium has no system
 * spell-checker and downloads a Hunspell dictionary (redirector.gvt1.com/edgedl/chrome/dict/) for every entry in
 * `spellcheck.dictionaries`, with or without the extension, and spell-checking off or not; on Windows and macOS it uses
 * the system's and asks nothing. An empty list isn't enough: Chromium fills it from the older `spellcheck.dictionary`,
 * which defaults to the UI language, so that is emptied too (AgDR-0023).
 */
async function quietProfile(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "arabiccheck-e2e-profile-"));
  await mkdir(join(dir, "Default"));
  const preferences = {
    browser: { enable_spellchecking: false },
    spellcheck: { dictionaries: [], dictionary: "", use_spelling_service: false },
  };
  await writeFile(join(dir, "Default", "Preferences"), JSON.stringify(preferences));
  return dir;
}

export const EXTENSION = fileURLToPath(new URL("../dist/chrome", import.meta.url));
const TEST_PAGE = fileURLToPath(new URL("../test-page/", import.meta.url));

interface TestFixtures {
  /** The browser's UI language, which picks the extension's messages: `test.use({ uiLanguage: "ar" })`. */
  readonly uiLanguage: string;
  /** The unpacked extension to load: dist/chrome, or a changed copy of it. */
  readonly extensionPath: string;
  /** Send every request through a recording proxy, loopback included (SC-005): `test.use({ recordRequests: true })`. */
  readonly recordRequests: boolean;
  /** The proxy's record, when `recordRequests` is on. */
  readonly recorder: RecordingProxy | undefined;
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
  extensionPath: [EXTENSION, { option: true }],
  recordRequests: [false, { option: true }],
  recorder: async ({ recordRequests, testPage }, use) => {
    if (!recordRequests) return use(undefined);
    const proxy = await recordingProxy(new URL(testPage).host);
    await use(proxy);
    await proxy.close();
  },
  context: async ({ uiLanguage, extensionPath, recorder }, use) => {
    // Playwright's own temporary profile, or one with Chromium's spell-checking off when requests are recorded.
    const profile = recorder === undefined ? "" : await quietProfile();
    const context = await chromium.launchPersistentContext(profile, {
      channel: "chromium",
      locale: uiLanguage,
      // Chromium takes its UI language from --lang on Windows and macOS, from LANGUAGE on Linux (CI).
      env: { ...process.env, LANGUAGE: uiLanguage },
      args: [
        `--lang=${uiLanguage}`,
        `--disable-extensions-except=${extensionPath}`,
        `--load-extension=${extensionPath}`,
        // Every request through the recorder, loopback too: Chromium bypasses loopback unless told not to.
        ...(recorder === undefined
          ? []
          : [
              `--proxy-server=${recorder.url}`,
              "--proxy-bypass-list=<-loopback>",
              `--disable-features=${[...PLAYWRIGHT_DISABLED_FEATURES, "AutofillServerCommunication"].join(",")}`,
            ]),
      ],
    });
    await use(context);
    await context.close();
    if (profile !== "") await rm(profile, { recursive: true, force: true });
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
