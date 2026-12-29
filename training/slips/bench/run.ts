// Memory and time in the browser, with today's deep model or the slips model (the plan's Task 8).
// A developer tool, not part of the build. Run from the repository's root:
//
//   node training/slips/bench/run.ts --deep old|new|both [--model <slips.onnx>]... [--repeat 3]
//   node training/slips/bench/run.ts --deep new --model <slips.onnx> --read "<text>"
//
// --model is needed for the new side, and can be given more than once. `both` alternates old and each
// new file. Each run is a fresh browser and prints one line of JSON, with the deep model's file name
// and SHA-256; a table labelled by those names follows. --read prints what the browser makes of a text (letter
// ids, pieces, likeliest other word and its lead), to compare with text.py and rules.py.
//
// Both sides build the same page and worker, with the English and Arabic fast models and 4 threads
// (worker.ts). A time is the worker's own time for the deep check, as speed.spec.ts reads it, on its
// two texts: a warm-up and 5 runs each. Memory is the private memory of the page's renderer process,
// which the worker and its threads live in. slips.ts says what the new side's time includes.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { basename, extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { chromium, type Browser, type CDPSession, type Page } from "@playwright/test";
import { build } from "vite";

type Side = "old" | "new";

declare const window: {
  bench: {
    ask(message: object): Promise<{ readings?: unknown[] }>;
    load(side: Side): Promise<void>;
    check(text: string): Promise<{ fastMs: number; deepMs: number; suggestions: number }>;
  };
};

const RUNS = 5;
const SETTLE_MS = 2000;
const SPIN_MS = 1000;

const path = (relative: string): string => fileURLToPath(new URL(relative, import.meta.url));
const ROOT = path("../../../");
const DIST = path("../.cache/bench/dist/");
const PUBLIC = join(ROOT, "apps/playground/public");

/** speed.spec.ts's two paragraphs of about 100 words. */
function paragraphs(): Record<string, string> {
  const cases = (file: string): { id: string; text: string }[] =>
    readFileSync(join(ROOT, "eval/sets", file), "utf8")
      .split("\n")
      .filter((line) => line.trim() !== "")
      .map((line) => JSON.parse(line) as { id: string; text: string });
  return {
    "owner text": cases("ar-owner-text.jsonl").filter((c) => c.id.endsWith("-1")).slice(0, 7).map((c) => c.text).join(" "),
    "correct text": cases("ar-clean.jsonl").slice(0, 19).map((c) => c.text).join(" "),
  };
}

const buildPage = () =>
  build({
    configFile: false,
    root: path("./"),
    base: "./",
    publicDir: false,
    logLevel: "error",
    // The workspace packages' source, and the runtime build that loads its files from ort/ (vite.config.ts).
    resolve: { conditions: ["@arabiccheck/source", "onnxruntime-web-use-extern-wasm", "module", "browser", "development|production"] },
    worker: { format: "es" },
    build: { target: "es2022", outDir: DIST, emptyOutDir: true },
  });

const TYPES: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".wasm": "application/wasm" };
const HEADERS = {
  // Cross-origin isolation, for several threads (AgDR-0011).
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
  // The browser itself refuses any request to another origin.
  "Content-Security-Policy": "default-src 'self'; script-src 'self' 'wasm-unsafe-eval' blob:; worker-src 'self' blob:",
  "Cache-Control": "no-store",
};

/** A deep model file. Its bytes are read once, so that what is measured is what the hash names. */
interface Model {
  readonly file: string;
  readonly sha256: string;
  readonly bytes: Buffer;
}

function readModel(file: string): Model {
  const bytes = readFileSync(file);
  return { file: basename(file), sha256: createHash("sha256").update(bytes).digest("hex"), bytes };
}

/** Serves the built page, the playground's models and runtime, and the slips model, to this computer only. */
async function serve(model: Buffer | undefined): Promise<{ url: string; close(): void }> {
  const server = createServer((request, response) => {
    const name = decodeURIComponent(new URL(request.url ?? "/", "http://localhost").pathname).slice(1) || "index.html";
    const folder = resolve(/^(models|ort)\//.test(name) ? PUBLIC : DIST);
    const file = resolve(folder, name);
    const body = name === "slips.onnx" ? model : file.startsWith(folder + sep) && existsSync(file) ? readFileSync(file) : undefined;
    if (body === undefined) {
      response.writeHead(404, HEADERS).end();
      return;
    }
    response.writeHead(200, { ...HEADERS, "Content-Type": TYPES[extname(file)] ?? "application/octet-stream" });
    response.end(body);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`, close: () => void server.close() };
}

const renderers = async (cdp: CDPSession) =>
  (await cdp.send("SystemInfo.getProcessInfo")).processInfo.filter((p) => p.type === "renderer");

/** The renderer that does `work`: the one whose processor time grows while it runs. */
async function busyRenderer(cdp: CDPSession, work: () => Promise<unknown>): Promise<number> {
  const before = new Map((await renderers(cdp)).map((p) => [p.id, p.cpuTime]));
  await work();
  const [top] = (await renderers(cdp))
    .map((p) => ({ id: p.id, grew: p.cpuTime - (before.get(p.id) ?? 0) }))
    .sort((a, b) => b.grew - a.grew);
  if (top === undefined || top.grew < SPIN_MS / 4000) throw new Error("no renderer process got busy: can't tell which holds the page");
  return top.id;
}

async function rendererOfPage(browser: Browser, page: Page): Promise<number> {
  const cdp = await browser.newBrowserCDPSession();
  const ofPage = await busyRenderer(cdp, () =>
    page.evaluate((ms) => {
      const until = performance.now() + ms;
      while (performance.now() < until);
    }, SPIN_MS),
  );
  const ofWorker = await busyRenderer(cdp, () => page.evaluate((ms) => window.bench.ask({ bench: "spin", ms }), SPIN_MS));
  if (ofPage !== ofWorker) throw new Error(`the worker is in process ${ofWorker}, not the page's ${ofPage}`);
  return ofPage;
}

/** The process's private memory in bytes, from Windows. */
async function privateBytes(pid: number): Promise<number> {
  await new Promise((done) => setTimeout(done, SETTLE_MS));
  const out = execFileSync("powershell.exe", ["-NoProfile", "-Command", `(Get-Process -Id ${pid}).PrivateMemorySize64`], { encoding: "utf8" });
  const bytes = Number(out.trim());
  if (!(bytes > 0)) throw new Error(`Windows gave no private memory for process ${pid}: ${out}`);
  return bytes;
}

/** A fresh browser on the bench page, with the worker started and no model loaded. */
async function withPage<T>(url: string, work: (browser: Browser, page: Page) => Promise<T>): Promise<T> {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const problems: string[] = [];
    page.on("console", (message) => message.type() === "error" && problems.push(message.text()));
    page.on("pageerror", (error) => problems.push(error.message));
    await page.goto(url);
    await page.waitForFunction(() => window.bench !== undefined);
    if (!(await page.evaluate("crossOriginIsolated"))) throw new Error("the page is not cross-origin isolated: one thread only");
    try {
      return await work(browser, page);
    } catch (error) {
      throw new Error([String(error), ...problems].join("\n"), { cause: error });
    }
  } finally {
    await browser.close();
  }
}

const median = (values: readonly number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = (sorted.length - 1) / 2;
  return (sorted[Math.floor(middle)]! + sorted[Math.ceil(middle)]!) / 2;
};

interface Run {
  readonly side: Side;
  readonly run: number;
  readonly model: Omit<Model, "bytes">;
  readonly memoryBytes: { readonly beforeModels: number; readonly loaded: number; readonly afterChecks: number };
  readonly deep: Record<string, { readonly medianMs: number; readonly runsMs: number[]; readonly suggestions: number }>;
}

const measure = (url: string, side: Side, run: number, { file, sha256 }: Model): Promise<Run> =>
  withPage(url, async (browser, page) => {
    const pid = await rendererOfPage(browser, page);
    const beforeModels = await privateBytes(pid);
    await page.evaluate((s) => window.bench.load(s), side);
    const loaded = await privateBytes(pid);
    const deep: Run["deep"] = {};
    for (const [name, text] of Object.entries(paragraphs())) {
      const check = (value: string) => page.evaluate((t) => window.bench.check(t), value);
      await check(text); // warms the models up
      const results = [];
      // A trailing space on every other run, so each run is a new check of the same words.
      for (let i = 0; i < RUNS; i++) results.push(await check(i % 2 === 0 ? `${text} ` : text));
      const runsMs = results.map((r) => Math.round(r.deepMs));
      deep[name] = { medianMs: median(runsMs), runsMs, suggestions: results[0]!.suggestions };
    }
    return { side, run, model: { file, sha256 }, memoryBytes: { beforeModels, loaded, afterChecks: await privateBytes(pid) }, deep };
  });

function table(runs: readonly Run[]): void {
  const columns = (r: Run): number[] => [
    r.memoryBytes.beforeModels / 1e6,
    r.memoryBytes.loaded / 1e6,
    r.memoryBytes.afterChecks / 1e6,
    ...Object.values(r.deep).map((d) => d.medianMs),
  ];
  const label = (r: Run): string => (r.side === "old" ? "old" : r.model.file);
  const width = Math.max(...runs.map((r) => label(r).length)) + 8;
  const line = (name: string, values: readonly (number | string)[]) =>
    console.log(name.padEnd(width) + values.map((v) => String(typeof v === "number" ? Math.round(v) : v).padStart(14)).join(""));
  console.log("");
  line("model, run", ["before MB", "loaded MB", "10 checks MB", ...Object.keys(runs[0]!.deep).map((name) => `${name.split(" ")[0]} ms`)]);
  for (const r of runs) line(`${label(r)} ${r.run}`, columns(r));
  for (const name of new Set(runs.map(label))) {
    const own = runs.filter((r) => label(r) === name).map(columns);
    if (own.length > 1) line(`${name} median`, own[0]!.map((_, i) => median(own.map((values) => values[i]!))));
  }
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: { deep: { type: "string" }, model: { type: "string", multiple: true }, repeat: { type: "string", default: "1" }, read: { type: "string" } },
  });
  const sides: readonly Side[] = values.deep === "both" ? ["old", "new"] : values.deep === "old" || values.deep === "new" ? [values.deep] : [];
  const repeat = Number(values.repeat);
  if (sides.length === 0 || !Number.isInteger(repeat) || repeat < 1) {
    throw new Error("usage: run.ts --deep old|new|both [--model <slips.onnx>]... [--repeat N] [--read <text>]");
  }
  const files = sides.includes("new") ? (values.model ?? []) : [];
  if (sides.includes("new") && (files.length === 0 || !files.every((file) => existsSync(file)))) {
    throw new Error("the new side needs --model <slips.onnx>, and every file given must exist");
  }
  if (new Set(files.map((file) => basename(file))).size < files.length) throw new Error("the --model files need different names");
  if (values.read !== undefined && (values.deep !== "new" || files.length !== 1)) throw new Error("--read goes with --deep new and one --model");
  if (values.read === undefined && process.platform !== "win32") {
    throw new Error("memory is read through PowerShell's PrivateMemorySize64: run this on Windows");
  }
  const needed = ["ort/ort-wasm-simd-threaded.wasm", "models/en/words.txt", "models/ar/model.onnx", "models/ar-deep/vocab.txt"];
  if (sides.includes("old")) needed.push("models/ar-deep/mlm-int8.onnx", "models/ar-known/known-words.txt");
  const missing = needed.filter((file) => !existsSync(join(PUBLIC, file)));
  if (missing.length > 0) throw new Error(`missing in ${PUBLIC}: ${missing.join(", ")} (npm run fetch-models; npm run build)`);

  const models = files.map(readModel);
  await buildPage();
  if (values.read !== undefined) {
    const server = await serve(models[0]!.bytes);
    try {
      const readings = await withPage(server.url, async (_, page) => {
        await page.evaluate(() => window.bench.load("new"));
        return page.evaluate((text) => window.bench.ask({ bench: "read", text }), values.read!);
      });
      console.log(JSON.stringify(readings.readings));
    } finally {
      server.close();
    }
    return;
  }
  // One round: old, then each new file.
  const round: { side: Side; model: Model }[] = [
    ...(sides.includes("old") ? [{ side: "old" as const, model: readModel(join(PUBLIC, "models/ar-deep/mlm-int8.onnx")) }] : []),
    ...models.map((model) => ({ side: "new" as const, model })),
  ];
  const runs: Run[] = [];
  for (let run = 1; run <= repeat; run++) {
    for (const { side, model } of round) {
      const server = await serve(side === "new" ? model.bytes : undefined);
      try {
        runs.push(await measure(server.url, side, run, model));
      } finally {
        server.close();
      }
      console.log(JSON.stringify(runs.at(-1)));
    }
  }
  table(runs);
}

await main();
