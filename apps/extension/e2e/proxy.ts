// A recording HTTP proxy for the SC-005 test (design, Tests; AgDR-0023). Chromium sends every
// request through it, loopback included, so a request from the offscreen document or its worker,
// which Playwright's page events don't see, is recorded too. Only the test page's own host is
// forwarded; anything else is recorded and refused.
import { createServer, request } from "node:http";
import type { AddressInfo } from "node:net";

export interface RecordingProxy {
  /** "http://127.0.0.1:<port>", for --proxy-server. */
  readonly url: string;
  /** Every request, as "GET http://host/path" or "CONNECT host:443". */
  readonly requests: readonly string[];
  close(): Promise<void>;
}

/** Forwards plain HTTP requests to `allowedHost` ("127.0.0.1:4180"), and records every request it sees. */
export async function recordingProxy(allowedHost: string): Promise<RecordingProxy> {
  const requests: string[] = [];
  const server = createServer((incoming, answer) => {
    requests.push(`${incoming.method ?? "?"} ${incoming.url ?? ""}`);
    let target: URL;
    try {
      target = new URL(incoming.url ?? "");
    } catch {
      answer.writeHead(400).end();
      return;
    }
    if (target.host !== allowedHost) {
      answer.writeHead(403).end();
      return;
    }
    const upstream = request(
      { host: target.hostname, port: target.port, path: `${target.pathname}${target.search}`, method: incoming.method, headers: incoming.headers },
      (reply) => {
        answer.writeHead(reply.statusCode ?? 502, reply.headers);
        reply.pipe(answer);
      },
    );
    upstream.on("error", () => answer.writeHead(502).end());
    incoming.pipe(upstream);
  });
  // HTTPS goes through CONNECT: recorded, never tunnelled.
  server.on("connect", (incoming, socket) => {
    requests.push(`CONNECT ${incoming.url ?? ""}`);
    socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
