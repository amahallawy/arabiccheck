// Release figures for the QA pass (AgDR-0029, docs/qa/m1-release.md). Run after `npm run build`:
//
//   npm run measure -w @arabiccheck/extension            3 cold starts
//   npm run measure -w @arabiccheck/extension -- --runs 5
//
// SC-004: the unpacked size of dist/chrome and dist/firefox.
// SC-003: in Playwright's Chromium with dist/chrome, the time from focusing the test page's plain Arabic box to its
// first underline, (a) after the browser starts with the extension already installed, and (b) after the checker
// host was closed, as when the browser stops the background part. Focus starts the first check, so this counts from
// before the first keystroke. Memory (SC-004) is read from the browser's task manager, as in AgDR-0023.
import { chromium, type BrowserContext, type Page } from "@playwright/test";
import { mkdtemp, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { serveStatic } from "./lib/static-server.ts";

const app = fileURLToPath(new URL("..", import.meta.url));
const EXTENSION = join(app, "dist", "chrome");

async function sizeOf(dir: string): Promise<number> {
  let total = 0;
  for (const entry of await readdir(dir, { withFileTypes: true, recursive: true })) {
    if (entry.isFile()) total += (await stat(join(entry.parentPath, entry.name))).size;
  }
  return total;
}

const mb = (bytes: number): string => `${(bytes / 1_000_000).toFixed(1)} MB`;

function launch(profile: string): Promise<BrowserContext> {
  return chromium.launchPersistentContext(profile, {
    channel: "chromium",
    args: [`--disable-extensions-except=${EXTENSION}`, `--load-extension=${EXTENSION}`],
  });
}

/** Milliseconds from focusing the plain Arabic box to its first underline. */
async function firstUnderline(page: Page): Promise<number> {
  const started = performance.now();
  await page.locator("#plain").focus();
  await page.waitForFunction(
    () => {
      const highlight = CSS.highlights.get("arabiccheck") as unknown as Set<Range> | undefined;
      const plain = document.getElementById("plain");
      return plain !== null && [...(highlight ?? [])].some((range) => plain.contains(range.commonAncestorContainer));
    },
    undefined,
    { polling: "raf", timeout: 30_000 },
  );
  return Math.round(performance.now() - started);
}

/** Closes the checker host (Chrome's offscreen document), as the browser may when it stops the background part. */
async function closeHost(context: BrowserContext): Promise<void> {
  const browser = context.browser();
  if (browser === null) throw new Error("no browser");
  const cdp = await browser.newBrowserCDPSession();
  const { targetInfos } = (await cdp.send("Target.getTargets")) as { targetInfos: { targetId: string; url: string }[] };
  const host = targetInfos.find((target) => target.url.endsWith("/host/host.html"));
  if (host === undefined) throw new Error("no checker host to close");
  await cdp.send("Target.closeTarget", { targetId: host.targetId });
  await cdp.detach();
}

const { values } = parseArgs({ options: { runs: { type: "string", default: "3" } } });
const runs = Number.parseInt(values.runs, 10);
if (!Number.isInteger(runs) || runs < 1) throw new Error("--runs takes a whole number from 1");

console.log(`SC-004 size: dist/chrome ${mb(await sizeOf(EXTENSION))}, dist/firefox ${mb(await sizeOf(join(app, "dist", "firefox")))} unpacked (target under 50 MB)`);

const server = await serveStatic(join(app, "test-page"));
const profile = await mkdtemp(join(tmpdir(), "arabiccheck-measure-"));
try {
  // Install once, so each later start is a browser restart with the extension in place.
  const first = await launch(profile);
  await first.close();
  const starts: number[] = [];
  const restarts: number[] = [];
  for (let run = 0; run < runs; run++) {
    const context = await launch(profile);
    try {
      const page = await context.newPage();
      await page.goto(server.url);
      starts.push(await firstUnderline(page));
      await closeHost(context);
      await page.locator("#plain").blur();
      await page.reload();
      restarts.push(await firstUnderline(page));
    } finally {
      await context.close();
    }
  }
  const line = (label: string, times: readonly number[]): string =>
    `${label}: ${times.join(", ")} ms (worst ${Math.max(...times)} ms; target under 3000 ms)`;
  console.log(`SC-003 ${line("after a browser start", starts)}`);
  console.log(`SC-003 ${line("after the checker host was closed", restarts)}`);
} finally {
  await server.close();
  // Chromium may hold the profile for a moment after closing, on Windows.
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
