// Serves a folder on 127.0.0.1: the extension's test page, for the e2e tests and manual QA
// (spec FR-015, AgDR-0022). Only files inside the folder; GET and HEAD only.
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { extname, resolve, sep } from "node:path";

const TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
};

export interface StaticServer {
  /** Such as "http://127.0.0.1:4321/". */
  readonly url: string;
  close(): Promise<void>;
}

/** The file under `root` a request path names, or undefined if it names none (or leaves `root`). */
export function fileFor(root: string, requestUrl: string): string | undefined {
  let path: string;
  try {
    path = decodeURIComponent(new URL(requestUrl, "http://localhost").pathname);
  } catch {
    return undefined;
  }
  if (path.includes("\0")) return undefined;
  const base = resolve(root);
  const file = resolve(base, `.${path.endsWith("/") ? `${path}index.html` : path}`);
  return file.startsWith(base + sep) ? file : undefined;
}

export async function serveStatic(root: string, port = 0): Promise<StaticServer> {
  const server = createServer((request, response) => {
    const send = (status: number, body: string | Buffer, type = "text/plain; charset=utf-8"): void => {
      response.writeHead(status, { "content-type": type, "cache-control": "no-store" });
      response.end(request.method === "HEAD" ? undefined : body);
    };
    if (request.method !== "GET" && request.method !== "HEAD") return send(405, "Method not allowed");
    const file = fileFor(root, request.url ?? "/");
    if (file === undefined) return send(404, "Not found");
    readFile(file).then(
      (body) => send(200, body, TYPES[extname(file).toLowerCase()] ?? "application/octet-stream"),
      () => send(404, "Not found"),
    );
  });
  await new Promise<void>((ready, fail) => {
    server.once("error", fail);
    server.listen(port, "127.0.0.1", ready);
  });
  const { port: bound } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${bound}/`,
    close: () => new Promise<void>((done, fail) => server.close((error) => (error ? fail(error) : done()))),
  };
}
