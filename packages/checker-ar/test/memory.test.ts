import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { startModelServer, type ModelServer } from "../../../scripts/lib/model-server.js";
import { loadArabicChecker, type ArabicChecker } from "../src/index.js";

// In a file of its own: the runtime starts once per file, and its memory has to be caught as it does.
let server: ModelServer;
let checker: ArabicChecker | undefined;
beforeAll(async () => {
  server = await startModelServer();
});
afterAll(async () => {
  vi.restoreAllMocks();
  await checker?.dispose();
  await server?.close();
});

it("keeps the model runtime's memory under 80 MB with both models loaded and used (AgDR-0038)", async () => {
  const memories: WebAssembly.Memory[] = [];
  const keep = (values: object) => {
    for (const value of Object.values(values)) if (value instanceof WebAssembly.Memory) memories.push(value);
  };
  const instantiate = WebAssembly.instantiate as (source: BufferSource, imports?: WebAssembly.Imports) => Promise<WebAssembly.WebAssemblyInstantiatedSource>;
  vi.spyOn(WebAssembly, "instantiate").mockImplementation((async (source: BufferSource, imports: WebAssembly.Imports = {}) => {
    Object.values(imports).forEach(keep);
    const result = await instantiate(source, imports);
    keep(result.instance.exports);
    return result;
  }) as unknown as typeof WebAssembly.instantiate);

  checker = await loadArabicChecker({
    baseUrl: `${server.baseUrl}ar/`,
    deepBaseUrl: `${server.baseUrl}ar-slips/`,
    piecesBaseUrl: `${server.baseUrl}ar-pieces/`,
    moreWordsBaseUrl: `${server.baseUrl}ar-words/`,
  });
  const text = "سقط القلم على الأرد أمام المعلم. ".repeat(20);
  const found = await checker.deepCheck!(text, await checker.check(text));
  expect(found?.some((s) => s.replacement === "الأرض")).toBe(true);

  expect(memories.length).toBeGreaterThan(0);
  // 60 MB now; 104 when the deep check's weights are unpacked at load. It only ever grows, so this is its peak.
  expect(Math.max(...memories.map((memory) => memory.buffer.byteLength)) / 1e6).toBeLessThan(80);
}, 30_000);
