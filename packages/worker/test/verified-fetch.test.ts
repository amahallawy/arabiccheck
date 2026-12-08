// Model files checked against the packaged lock file before a checker reads them (AgDR-0023).
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { installVerifiedFetch, pinnedFiles, verifiedFetch, type Fetch } from "../src/verified-fetch.js";

const ROOT = "chrome-extension://abc/";
const MODELS = `${ROOT}models/`;
const LOCK_URL = `${MODELS}lock.json`;
const OPTIONS = { root: ROOT, models: MODELS, lock: LOCK_URL };

const bytes = (text: string): Uint8Array<ArrayBuffer> => new TextEncoder().encode(text);
const sha = (data: Uint8Array): string => createHash("sha256").update(data).digest("hex");

const WORDS = bytes("form\nfrom\n");
const KNOWN = bytes("زيد\n");
const LOCK = {
  schema: 1,
  sets: [
    { id: "en", files: [{ name: "words.txt", size: WORDS.length, sha256: sha(WORDS) }] },
    { id: "ar-known", files: [{ name: "known-words.txt", size: KNOWN.length, sha256: sha(KNOWN).toUpperCase() }] },
  ],
};

/** A fetch over a map of URLs, recording every URL asked for. */
function files(served: Record<string, Uint8Array<ArrayBuffer> | string | number>) {
  const asked: string[] = [];
  const fetch: Fetch = async (input) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    asked.push(url);
    const body = served[url];
    if (body === undefined) return new Response("missing", { status: 404 });
    if (typeof body === "number") return new Response("", { status: body });
    return new Response(body, { headers: { "content-type": "text/plain" } });
  };
  return { fetch, asked };
}

const PACKAGE = {
  [LOCK_URL]: JSON.stringify(LOCK),
  [`${MODELS}en/words.txt`]: WORDS,
  [`${MODELS}ar-known/known-words.txt`]: KNOWN,
  [`${ROOT}ort/ort-wasm-simd-threaded.wasm`]: bytes("wasm"),
};

describe("verifiedFetch", () => {
  it("returns a model file whose size and SHA-256 match the lock, as the same bytes", async () => {
    const { fetch } = files(PACKAGE);
    const verified = verifiedFetch(fetch, OPTIONS);
    const response = await verified(`${MODELS}en/words.txt`);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(WORDS);
    expect(response.headers.get("content-type")).toBe("text/plain");
    expect(await (await verified(new URL(`${MODELS}ar-known/known-words.txt`))).text()).toBe("زيد\n");
  });

  it("reads the lock once", async () => {
    const { fetch, asked } = files(PACKAGE);
    const verified = verifiedFetch(fetch, OPTIONS);
    await verified(`${MODELS}en/words.txt`);
    await verified(`${MODELS}en/words.txt?again`);
    expect(asked.filter((url) => url === LOCK_URL)).toHaveLength(1);
  });

  it("refuses a changed file, naming it so the worker reports it (FR-016)", async () => {
    const changed = new Uint8Array(WORDS);
    changed[0] = "F".charCodeAt(0);
    const verified = verifiedFetch(files({ ...PACKAGE, [`${MODELS}en/words.txt`]: changed }).fetch, OPTIONS);
    await expect(verified(`${MODELS}en/words.txt`)).rejects.toThrow(
      "couldn't load words.txt from en: its SHA-256 doesn't match the lock file",
    );
  });

  it("refuses a file of the wrong size before hashing it", async () => {
    let hashed = false;
    const verified = verifiedFetch(files({ ...PACKAGE, [`${MODELS}en/words.txt`]: bytes("form\n") }).fetch, {
      ...OPTIONS,
      sha256: async () => {
        hashed = true;
        return "";
      },
    });
    await expect(verified(`${MODELS}en/words.txt`)).rejects.toThrow(
      `couldn't load words.txt from en: it has 5 bytes, the lock file says ${WORDS.length}`,
    );
    expect(hashed).toBe(false);
  });

  it("refuses a models file the lock doesn't name", async () => {
    const verified = verifiedFetch(files({ ...PACKAGE, [`${MODELS}en/extra.txt`]: bytes("x") }).fetch, OPTIONS);
    await expect(verified(`${MODELS}en/extra.txt`)).rejects.toThrow(
      "couldn't load extra.txt from en: it isn't in the packaged lock file",
    );
  });

  it("passes a missing model file's HTTP status on, for the checker to report", async () => {
    const verified = verifiedFetch(files({ ...PACKAGE, [`${MODELS}en/words.txt`]: 404 }).fetch, OPTIONS);
    expect((await verified(`${MODELS}en/words.txt`)).status).toBe(404);
  });

  it("names lock.json when the lock can't be read", async () => {
    const verified = verifiedFetch(files({ ...PACKAGE, [LOCK_URL]: "{" }).fetch, OPTIONS);
    await expect(verified(`${MODELS}en/words.txt`)).rejects.toThrow(/^couldn't load lock\.json from models: /);
    const missing = verifiedFetch(files({ [`${MODELS}en/words.txt`]: WORDS }).fetch, OPTIONS);
    await expect(missing(`${MODELS}en/words.txt`)).rejects.toThrow("couldn't load lock.json from models: HTTP 404");
  });

  it("reads the lock again after a failed read", async () => {
    let fail = true;
    const { fetch } = files(PACKAGE);
    const flaky: Fetch = async (input, init) => {
      if (fail && String(input) === LOCK_URL) {
        fail = false;
        return new Response("", { status: 503 });
      }
      return fetch(input, init);
    };
    const verified = verifiedFetch(flaky, OPTIONS);
    await expect(verified(`${MODELS}en/words.txt`)).rejects.toThrow("couldn't load lock.json from models: HTTP 503");
    expect(new Uint8Array(await (await verified(`${MODELS}en/words.txt`)).arrayBuffer())).toEqual(WORDS);
  });

  it("passes the package's other files through unchecked", async () => {
    const { fetch, asked } = files(PACKAGE);
    const verified = verifiedFetch(fetch, OPTIONS);
    expect(await (await verified(`${ROOT}ort/ort-wasm-simd-threaded.wasm`)).text()).toBe("wasm");
    expect(await (await verified(LOCK_URL)).json()).toEqual(LOCK);
    expect(asked).toEqual([`${ROOT}ort/ort-wasm-simd-threaded.wasm`, LOCK_URL]);
  });

  it("refuses any URL outside the package, without asking for it (offline rule)", async () => {
    const { fetch, asked } = files(PACKAGE);
    const verified = verifiedFetch(fetch, OPTIONS);
    for (const url of ["https://huggingface.co/x", "http://127.0.0.1:4180/", "chrome-extension://other/models/en/words.txt", "data:,x"]) {
      await expect(verified(url), url).rejects.toThrow(/^ArabicCheck refused to fetch .*offline rule/);
    }
    await expect(verified(new Request("https://example.com/"))).rejects.toThrow(/refused/);
    expect(asked).toEqual([]);
  });

  it("resolves relative URLs against the package root", async () => {
    const verified = verifiedFetch(files(PACKAGE).fetch, OPTIONS);
    expect(new Uint8Array(await (await verified("models/en/words.txt")).arrayBuffer())).toEqual(WORDS);
  });
});

describe("pinnedFiles", () => {
  it("keys each file by its folder and name, with a lowercase hash", () => {
    const pinned = pinnedFiles(LOCK);
    expect([...pinned.keys()]).toEqual(["en/words.txt", "ar-known/known-words.txt"]);
    expect(pinned.get("ar-known/known-words.txt")?.sha256).toBe(sha(KNOWN));
  });

  it("throws on a lock that isn't shaped as expected", () => {
    expect(() => pinnedFiles(null)).toThrow("it has no sets");
    expect(() => pinnedFiles({ sets: [{ files: [] }] })).toThrow("a set has no id or files");
    expect(() => pinnedFiles({ sets: [{ id: "en", files: ["x"] }] })).toThrow("a file of en isn't an object");
    expect(() => pinnedFiles({ sets: [{ id: "en", files: [{ name: "a" }] }] })).toThrow("a file of en has no name, size or sha256");
  });
});

describe("installVerifiedFetch", () => {
  it("replaces the scope's fetch, keeping the original underneath", async () => {
    const { fetch, asked } = files(PACKAGE);
    const scope = { fetch };
    installVerifiedFetch(scope, OPTIONS);
    expect(scope.fetch).not.toBe(fetch);
    await expect(scope.fetch("https://example.com/")).rejects.toThrow(/refused/);
    await scope.fetch(`${MODELS}en/words.txt`);
    expect(asked).toEqual([LOCK_URL, `${MODELS}en/words.txt`]);
  });
});
