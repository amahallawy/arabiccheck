// The extension's model files are checked before any checker reads them (AgDR-0018, AgDR-0023).
// tinyfix and tinyfix-ar call the global `fetch` themselves and take no fetch option, so the
// extension's worker entry replaces `globalThis.fetch` with `verifiedFetch` before the checkers load.

export type Fetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface VerifiedFetchOptions {
  /** The package's root URL, such as "chrome-extension://<id>/". Nothing outside it loads. */
  readonly root: string;
  /** The models folder under `root`, such as "chrome-extension://<id>/models/". */
  readonly models: string;
  /** The packaged lock file, `models/lock.json` (a copy of `models.lock.json`). */
  readonly lock: string;
  /** Lowercase hex SHA-256 of some bytes. WebCrypto's by default. */
  readonly sha256?: (bytes: ArrayBuffer) => Promise<string>;
}

/** One model file as the lock pins it. */
interface Pinned {
  /** The lock's set id, which is the file's folder under `models/`, such as "ar-slips". */
  readonly set: string;
  readonly name: string;
  readonly size: number;
  readonly sha256: string;
}

type JsonObject = Record<string, unknown>;
const isObject = (value: unknown): value is JsonObject => typeof value === "object" && value !== null && !Array.isArray(value);

/** The pinned files by their path under `models/` ("en/words.txt"). Throws on a lock that isn't shaped as expected. */
export function pinnedFiles(lock: unknown): ReadonlyMap<string, Pinned> {
  const sets = isObject(lock) ? lock["sets"] : undefined;
  if (!Array.isArray(sets)) throw new Error("it has no sets");
  const pinned = new Map<string, Pinned>();
  for (const set of sets) {
    const id = isObject(set) ? set["id"] : undefined;
    const files = isObject(set) ? set["files"] : undefined;
    if (typeof id !== "string" || !Array.isArray(files)) throw new Error("a set has no id or files");
    for (const file of files) {
      if (!isObject(file)) throw new Error(`a file of ${id} isn't an object`);
      const { name, size, sha256 } = file;
      if (typeof name !== "string" || typeof size !== "number" || typeof sha256 !== "string") {
        throw new Error(`a file of ${id} has no name, size or sha256`);
      }
      pinned.set(`${id}/${name}`, { set: id, name, size, sha256: sha256.toLowerCase() });
    }
  }
  return pinned;
}

async function webCryptoSha256(bytes: ArrayBuffer): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

const urlOf = (input: string | URL | Request): string =>
  typeof input === "string" ? input : input instanceof URL ? input.href : input.url;

/**
 * `fetch`, for the extension's worker:
 * - a file under `models/` must be in the lock file with the same size and SHA-256; it comes back as a new
 *   `Response` of the bytes that were checked. Any difference throws "couldn't load <file> from <set>: …", which
 *   the worker reports as that language's load error, naming the file;
 * - the lock file itself and the package's other files (`ort/`) pass through unchanged;
 * - any URL outside the package is refused: nothing the writer types, and nothing else, leaves the device.
 */
export function verifiedFetch(fetch: Fetch, options: VerifiedFetchOptions): Fetch {
  const sha256 = options.sha256 ?? webCryptoSha256;
  let lock: Promise<ReadonlyMap<string, Pinned>> | undefined;
  const pinned = (): Promise<ReadonlyMap<string, Pinned>> =>
    (lock ??= fetch(options.lock)
      .then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return pinnedFiles(await response.json());
      })
      .catch((error: unknown) => {
        lock = undefined; // a later file tries again
        throw new Error(`couldn't load lock.json from models: ${error instanceof Error ? error.message : String(error)}`);
      }));

  return async (input, init) => {
    const url = new URL(urlOf(input), options.root);
    const path = url.href.split(/[?#]/, 1)[0]!;
    if (!path.startsWith(options.root)) {
      throw new Error(`ArabicCheck refused to fetch ${url.href}: only the extension's own files load (offline rule)`);
    }
    // The URL that was checked, so the original fetch can't resolve it differently.
    const target = typeof input === "string" || input instanceof URL ? url.href : input;
    if (!path.startsWith(options.models) || path === options.lock) return fetch(target, init);

    const relative = decodeURIComponent(path.slice(options.models.length));
    const slash = relative.lastIndexOf("/");
    const folder = slash < 0 ? "models" : relative.slice(0, slash);
    const name = relative.slice(slash + 1);
    const file = (await pinned()).get(relative);
    if (file === undefined) throw new Error(`couldn't load ${name} from ${folder}: it isn't in the packaged lock file`);

    const response = await fetch(target, init);
    if (!response.ok) return response; // the checker reports the HTTP status, naming the file
    const bytes = await response.arrayBuffer();
    if (bytes.byteLength !== file.size) {
      throw new Error(`couldn't load ${name} from ${folder}: it has ${bytes.byteLength} bytes, the lock file says ${file.size}`);
    }
    if ((await sha256(bytes)) !== file.sha256) {
      throw new Error(`couldn't load ${name} from ${folder}: its SHA-256 doesn't match the lock file`);
    }
    return new Response(bytes, { status: response.status, statusText: response.statusText, headers: response.headers });
  };
}

/** Replaces `scope.fetch` with `verifiedFetch` over the original. Call it before any checker loads. */
export function installVerifiedFetch(scope: { fetch: Fetch }, options: VerifiedFetchOptions): void {
  scope.fetch = verifiedFetch(scope.fetch.bind(scope), options);
}
