// Saves what the fast check, without its deep check, changes in the simulator's texts:
//
//   node training/slips/fast-check.ts <calibration-dir> <out.json>
//
// The texts are the five Arabic evaluation sets, joined into paragraphs as the evaluation does, and each
// row of <calibration-dir>/news.json and un.json. It runs the built packages (`npm run build`) and the
// downloaded models (`npm run fetch-models`). Offsets are UTF-16 code units.
//
// The output holds the texts themselves, so it stays in training/slips/.cache/ and is never committed.

import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { paragraphs, PARAGRAPH_WORDS } from "../../eval/src/paragraphs.ts";
import { parseCases, type SetKind } from "../../eval/src/sets.ts";
import { loadArabicChecker } from "../../packages/checker-ar/dist/index.js";
import { loadEnglishChecker } from "../../packages/checker-en/dist/index.js";
import { createHandler, type FromWorker } from "../../packages/worker/dist/index.js";
import { startModelServer } from "../../scripts/lib/model-server.ts";

const ARABIC_SETS: readonly (readonly [string, SetKind])[] = [
  ["ar-clean", "clean"],
  ["ar-confusables", "clean"],
  ["ar-errors", "errors"],
  ["ar-owner-text", "errors"],
  ["ar-owner-1000", "errors"],
];
/** Correct text with no marked mistakes. */
const CALIBRATION_SETS = ["news", "un"];

interface Text {
  readonly set: string;
  readonly text: string;
  readonly expected: string;
}

async function setTexts(): Promise<Text[]> {
  const texts: Text[] = [];
  for (const [set, kind] of ARABIC_SETS) {
    const content = await readFile(new URL(`../../eval/sets/${set}.jsonl`, import.meta.url), "utf8");
    for (const paragraph of paragraphs(parseCases(content, set, kind), PARAGRAPH_WORDS)) {
      const expected = paragraph.parts.map((part) => part.testCase.expected).join(" ");
      texts.push({ set, text: paragraph.text, expected });
    }
  }
  return texts;
}

async function calibrationTexts(folder: string): Promise<Text[]> {
  const texts: Text[] = [];
  for (const set of CALIBRATION_SETS) {
    const rows = JSON.parse(await readFile(join(folder, `${set}.json`), "utf8")) as { text: string }[];
    texts.push(...rows.map(({ text }) => ({ set, text, expected: text })));
  }
  return texts;
}

const [folder, output] = process.argv.slice(2);
if (folder === undefined || output === undefined) {
  console.error("usage: node training/slips/fast-check.ts <calibration-dir> <out.json>");
  process.exit(1);
}
const texts = [...(await setTexts()), ...(await calibrationTexts(folder))];

const server = await startModelServer();
const en = `${server.baseUrl}en/`;
const ar = `${server.baseUrl}ar/`;
const posted: FromWorker[] = [];
// The product's own worker logic, with no deep check: the Arabic checker is given no deep model.
const handler = createHandler(
  {
    en: () => loadEnglishChecker({ baseUrl: en, mode: "careful" }),
    ar: () => loadArabicChecker({ baseUrl: ar }),
  },
  (message) => posted.push(message),
);
await handler.handle({ type: "init", models: { en, ar } });
for (const message of posted) {
  // A checker that failed to load would silently check nothing.
  if (message.type === "load-error") throw new Error(`${message.lang}: ${message.message}`);
}

const rows = [];
for (const [version, { set, text, expected }] of texts.entries()) {
  posted.length = 0;
  await handler.handle({ type: "check", version, text });
  const result = posted.find((message) => message.type === "result");
  if (result === undefined || result.errors.length > 0 || result.deepPending === true) {
    throw new Error(`${set}: text ${version} was not checked: ${JSON.stringify(result?.errors)}`);
  }
  const changes = result.suggestions.map((s) => [s.start, s.end, s.replacement]);
  rows.push({ set, text, expected, changes });
}

await writeFile(output, JSON.stringify(rows));
console.log(`${rows.length} texts`);
await server.close();
process.exit(0); // the models' runtime would keep the process running
