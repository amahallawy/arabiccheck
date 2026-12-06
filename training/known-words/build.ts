// Builds the deep check's known-words list (AgDR-0017) from an Arabic Wikipedia pages-articles dump.
//
//   npm run build        (once: the list step uses @arabiccheck/checker-ar's own rule)
//   node training/known-words/build.ts count <arwiki-…-pages-articles.xml.bz2> training/known-words/exclude-pages.txt <counts.tsv>
//   node training/known-words/build.ts list <counts.tsv> apps/playground/public/models/ar/ <known-words.txt> [minPages]
//
// `count` needs bzcat on PATH. It counts each Arabic word (diacritics and tatweel removed) on article pages
// (namespace 0, no redirects), leaving out the listed page IDs, and writes "word<TAB>count<TAB>pages" sorted by
// count. `list` keeps the words on at least minPages pages (10) that the deep check could ask about, or whose و/ف
// form it could, and writes them sorted, one per line. The list is CC BY-SA 4.0, like the text it is counted from.
import { spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { readWordList, unknownCandidates } from "@arabiccheck/checker-ar";

const MARKS = /[ً-ْٰـ]/g; // diacritics, dagger alef, tatweel
const WORD = /[ء-غف-ي]+/g; // hamza to yaa, without tatweel
const MAX_WORD = 25;
/** Node's Map holds at most 2^24 entries; above this, words seen once are dropped to stay under it. */
const PRUNE_AT = 15_000_000;

async function count(dump: string, excludeFile: string, out: string): Promise<void> {
  const exclude = new Set(readFileSync(excludeFile, "utf8").split(/\r?\n/).map((l) => l.trim()).filter((l) => /^\d+$/.test(l)));
  const bz = spawn("bzcat", [dump], { stdio: ["ignore", "pipe", "inherit"] });
  // A missing bzcat fails at once ("error"); a damaged dump fails when bzcat exits non-zero.
  const exited = new Promise<number | null>((resolve, reject) => {
    bz.on("error", reject);
    bz.on("close", resolve);
  });
  exited.catch(() => undefined); // awaited below; this only stops an early failure being reported as unhandled
  const lines = createInterface({ input: bz.stdout, crlfDelay: Infinity });
  const counts = new Map<string, number>();
  const pages = new Map<string, number>();
  let inPage = false;
  let ns = "";
  let id = "";
  let redirect = false;
  let words = new Set<string>();
  let text: "none" | "keep" | "skip" = "none";
  let nPages = 0;
  let nLeftOut = 0;
  const add = (line: string): void => {
    for (const match of line.replace(MARKS, "").matchAll(WORD)) {
      const word = match[0];
      if (word.length > MAX_WORD) continue;
      counts.set(word, (counts.get(word) ?? 0) + 1);
      words.add(word);
    }
  };
  for await (const line of lines) {
    if (text !== "none") {
      const end = line.indexOf("</text>");
      if (text === "keep") add(end < 0 ? line : line.slice(0, end));
      if (end >= 0) text = "none";
      continue;
    }
    if (!inPage) {
      if (line.includes("<page>")) [inPage, ns, id, redirect, words] = [true, "", "", false, new Set()];
      continue;
    }
    if (!ns && line.includes("<ns>")) ns = line.replace(/.*<ns>(\d+)<\/ns>.*/, "$1");
    else if (!id && line.includes("<id>")) id = line.replace(/.*<id>(\d+)<\/id>.*/, "$1");
    else if (line.includes("<redirect")) redirect = true;
    else if (line.includes("<text")) {
      const start = line.indexOf("<text");
      if (/^<text[^>]*\/>/.test(line.slice(start))) continue;
      const counted = ns === "0" && !redirect && !exclude.has(id);
      const body = line.slice(line.indexOf(">", start) + 1);
      const end = body.indexOf("</text>");
      if (counted) add(end < 0 ? body : body.slice(0, end));
      if (end < 0) text = counted ? "keep" : "skip";
    } else if (line.includes("</page>")) {
      inPage = false;
      if (ns !== "0" || redirect) continue;
      if (exclude.has(id)) {
        nLeftOut++;
        continue;
      }
      nPages++;
      for (const word of words) pages.set(word, (pages.get(word) ?? 0) + 1);
      if (nPages % 100_000 === 0) console.log(`${nPages} pages, ${counts.size} words`);
      if (counts.size > PRUNE_AT) {
        for (const [word, n] of counts) {
          if (n !== 1) continue;
          counts.delete(word);
          pages.delete(word);
        }
      }
    }
  }
  const code = await exited;
  if (code !== 0) throw new Error(`bzcat exited with ${code}`);
  const rows = [...counts].sort((a, b) => b[1] - a[1]).map(([word, n]) => `${word}\t${n}\t${pages.get(word) ?? 0}`);
  writeFileSync(out, `word\tcount\tpages\n${rows.join("\n")}\n`);
  console.log(`${nPages} article pages (${nLeftOut} left out), ${counts.size} words → ${out}`);
}

function list(countsFile: string, vocabDir: string, out: string, minPages: number): void {
  const words = readWordList(readFileSync(join(vocabDir, "vocab.txt"), "utf8"), new Uint8Array(readFileSync(join(vocabDir, "valid.u8"))));
  const known = (word: string): boolean => words.id(word) !== undefined;
  const asked = (word: string): boolean => !known(word) && unknownCandidates(word, known).length > 0;
  const keep: string[] = [];
  for (const line of readFileSync(countsFile, "utf8").split("\n").slice(1)) {
    const [word, , pages] = line.split("\t");
    if (!word || !(Number(pages) >= minPages)) continue;
    if (asked(word) || asked(`و${word}`) || asked(`ف${word}`)) keep.push(word);
  }
  keep.sort();
  writeFileSync(out, `${keep.join("\n")}\n`);
  console.log(`${keep.length} words on at least ${minPages} pages → ${out}`);
}

const [command, ...args] = process.argv.slice(2);
if (command === "count" && args.length === 3) await count(args[0]!, args[1]!, args[2]!);
else if (command === "list" && (args.length === 3 || args.length === 4)) list(args[0]!, args[1]!, args[2]!, Number(args[3] ?? 10));
else {
  console.error("usage: build.ts count <dump.xml.bz2> <exclude-pages.txt> <counts.tsv> | list <counts.tsv> <vocabDir> <out.txt> [minPages]");
  process.exit(2);
}
