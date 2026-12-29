// SC-003: after loading, a check of one paragraph (about 100 words) takes under 100 ms.
// The two paragraphs from #21, read from the eval sets. AgDR-0011.
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

const cases = (file: string): { id: string; text: string }[] =>
  readFileSync(new URL(`../../../eval/sets/${file}`, import.meta.url), "utf8")
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as { id: string; text: string });

const PARAGRAPHS = {
  // The first sentence of the first 7 groups: 105 words with many mistakes.
  "owner text": cases("ar-owner-text.jsonl")
    .filter((c) => c.id.endsWith("-1"))
    .slice(0, 7)
    .map((c) => c.text)
    .join(" "),
  // 19 short correct sentences: 102 words.
  "correct text": cases("ar-clean.jsonl")
    .slice(0, 19)
    .map((c) => c.text)
    .join(" "),
};

const RUNS = 5;
/**
 * Shared CI runners are slower than the laptop SC-003 is about, so there the test only
 * reports the times, unless SC003_LIMIT_MS sets a limit.
 */
const LIMIT_MS = Number(process.env["SC003_LIMIT_MS"] ?? (process.env["CI"] ? 0 : 100));

/** Puts the text in the box and returns the check time the footer reports for it. */
async function timedCheck(page: Page, text: string): Promise<number> {
  const timing = page.locator("#timing");
  // Typing re-renders the line with the last result at once; the check renders it again
  // after the debounce. Two checks can take the same time, so clear the line once typing
  // has rendered, and wait for the check's.
  await page.locator("#text").fill(text);
  await timing.evaluate((element) => {
    element.textContent = "";
  });
  await expect(timing).toContainText("Last check:");
  const line = (await timing.textContent()) ?? "";
  expect(line).not.toContain("failed");
  const ms = /Last check: (\d+) ms/.exec(line)?.[1];
  if (ms === undefined) throw new Error(`no check time in "${line}"`);
  return Number(ms);
}

test("a check of a 100-word Arabic paragraph takes under 100 ms (SC-003)", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("#models")).toContainText("Arabic model: loaded", { timeout: 150_000 });
  // The headers that let onnxruntime use several threads reached the page.
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(true);

  for (const [name, text] of Object.entries(PARAGRAPHS)) {
    await timedCheck(page, text); // the first check of a text warms the model up
    const times: number[] = [];
    // A trailing space on every other run, so each run is a new check of the same words.
    for (let i = 0; i < RUNS; i++) times.push(await timedCheck(page, i % 2 === 0 ? `${text} ` : text));
    const median = [...times].sort((a, b) => a - b)[Math.floor(RUNS / 2)]!;
    const words = text.split(/\s+/).length;
    test.info().annotations.push({ type: "SC-003", description: `${name}, ${words} words: median ${median} ms (${times.join(", ")})` });
    if (LIMIT_MS > 0) expect(median, `${name}: ${times.join(", ")} ms`).toBeLessThan(LIMIT_MS);
  }
});

/** Puts the text in the box and returns the deep check's time once the footer reports it (AgDR-0016). */
async function timedDeepCheck(page: Page, text: string): Promise<number> {
  const timing = page.locator("#timing");
  await page.locator("#text").fill(text);
  await timing.evaluate((element) => {
    element.textContent = "";
  });
  await expect(timing).toContainText(/Deep check: \d+ ms/, { timeout: 60_000 });
  const line = (await timing.textContent()) ?? "";
  expect(line).not.toContain("failed");
  return Number(/Deep check: (\d+) ms/.exec(line)?.[1]);
}

// The deep check has no time limit (owner decision for #33): it runs after the check above. This reports its time.
test("reports how long the Arabic deep check takes on a 100-word paragraph", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("#models")).toContainText("Arabic model: loaded", { timeout: 150_000 });
  for (const [name, text] of Object.entries(PARAGRAPHS)) {
    await timedDeepCheck(page, text); // warms the model up
    const times: number[] = [];
    // Every sentence differs in each run: the checker remembers the ones it has read (AgDR-0032).
    for (let i = 1; i <= 3; i++) times.push(await timedDeepCheck(page, `${i} ${text.replace(/[.؟!]\s+/g, (end) => `${end}${i} `)}`));
    const median = [...times].sort((a, b) => a - b)[1]!;
    test.info().annotations.push({ type: "deep check", description: `${name}: median ${median} ms (${times.join(", ")})` });
  }
});
