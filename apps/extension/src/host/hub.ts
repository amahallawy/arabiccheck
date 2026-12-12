// The checker host's logic (AgDR-0018, AgDR-0023), apart from the browser so it can be tested:
// the ports content scripts open, the one worker that serves them all, sessions and statuses.
// host.ts wires it to `runtime` and a real Worker, in Chrome's offscreen document and in
// Firefox's event page alike.
import { isFromWorker, type FromWorker, type InitMessage, type StatusMessage, type ToWorker } from "@arabiccheck/worker";
import { CHECK_PORT, isToHost, type FromHost, type StatusReply } from "../shared/messages.ts";
import { normalizeHost } from "../shared/settings.ts";

/** What the hub needs of a `runtime.Port`. */
export interface HubPort {
  readonly name: string;
  /** Who opened it: a content script's tab, whose top-level URL names the site. */
  readonly sender?: { readonly tab?: { readonly url?: string } };
  postMessage(message: FromHost): void;
  readonly onMessage: { addListener(listener: (message: unknown) => void): void };
  readonly onDisconnect: { addListener(listener: () => void): void };
}

/** What the hub needs of the checker worker. */
export interface HubWorker {
  postMessage(message: ToWorker): void;
  terminate(): void;
}

export interface HubOptions {
  /** Sent to each worker first: the packaged models' and runtime's folders. */
  readonly init: InitMessage;
  /** Starts the checker worker, which passes each message it posts to `onMessage` and its failure to `onError`. */
  startWorker(onMessage: (data: unknown) => void, onError: (message: string) => void): HubWorker;
}

export interface Hub {
  /** A content script's port. Ports with another name are ignored. */
  connect(port: HubPort): void;
  /** The answer to the popup's `status`. */
  status(): StatusReply;
}

const LANGS = ["ar", "en"] as const;

/** The site a tab is on: its top-level URL's host name, normalized as the per-site switch keeps it; "" when it has none. */
export function siteOf(url: string | undefined): string {
  if (url === undefined || !URL.canParse(url)) return "";
  return normalizeHost(new URL(url).hostname) ?? "";
}

/** A language's fast status and its deep check's are kept apart: one doesn't replace the other. */
const statusKey = (status: StatusMessage): string =>
  status.type === "load-error" && status.part === "deep" ? `${status.lang}:deep` : status.lang;

/**
 * - The worker starts, and `init` goes to it, on the first check, never before (AgDR-0018): a host that wakes
 *   for anything else loads no model.
 * - Each check is stamped with the session `<port>/<field>` (`#sweep` added for the long-text sweep), and its
 *   answer goes back to that port with the field instead of the session.
 * - A new port gets its tab's site first, then each language's last status; statuses go to every port as they arrive.
 * - Each check received is counted, for the status reply.
 * - When a port disconnects, the worker gets `close` for each of its sessions.
 * - A worker that fails is reported as a load error for both languages, every port is told its checks were lost,
 *   and the next check starts a new one.
 */
export function createHub(options: HubOptions): Hub {
  let worker: HubWorker | undefined;
  let ports = 0;
  let checks = 0;
  const open = new Set<HubPort>();
  const statuses = new Map<string, StatusMessage>();
  const sessions = new Map<string, { readonly port: HubPort; readonly field: string; readonly background: boolean }>();

  /** A port can close at any moment; its own onDisconnect cleans up after it. */
  const send = (port: HubPort, message: FromHost): void => {
    try {
      port.postMessage(message);
    } catch {
      // Already disconnected.
    }
  };

  const report = (status: StatusMessage): void => {
    statuses.set(statusKey(status), status);
    for (const port of open) send(port, status);
  };

  function fromWorker(data: unknown): void {
    if (!isFromWorker(data)) return;
    if (data.type === "ready" || data.type === "load-error") return report(data);
    const target = data.session === undefined ? undefined : sessions.get(data.session);
    if (target === undefined) return; // its port has gone
    const { session: _session, ...answer } = data satisfies FromWorker;
    send(target.port, { ...answer, field: target.field, ...(target.background ? { background: true } : {}) });
  }

  function failed(message: string): void {
    worker?.terminate();
    worker = undefined;
    // The checks it held are gone: content scripts stop waiting for them (a long text's sweep would wait forever).
    for (const port of open) send(port, { type: "checks-lost" });
    for (const lang of LANGS) report({ type: "load-error", lang, message: `the checker stopped: ${message}` });
  }

  function started(): HubWorker {
    if (worker !== undefined) return worker;
    // A new worker reports its own deep checks afresh.
    for (const lang of LANGS) statuses.delete(`${lang}:deep`);
    // Callbacks from a worker that has since been replaced are ignored: a late error must not stop its successor.
    const fresh: HubWorker = options.startWorker(
      (data) => {
        if (worker === fresh) fromWorker(data);
      },
      (message) => {
        if (worker === fresh) failed(message);
      },
    );
    worker = fresh;
    fresh.postMessage(options.init);
    return fresh;
  }

  return {
    connect(port) {
      if (port.name !== CHECK_PORT) return;
      const id = String(++ports);
      const own = new Set<string>();
      open.add(port);
      // A tab whose URL the browser doesn't show the extension (site access withheld for it) has no known site: no
      // message, so a frame in it stays paused rather than being checked on a site switched off (AgDR-0027).
      const url = port.sender?.tab?.url;
      if (url !== undefined) send(port, { type: "site", host: siteOf(url) });
      for (const status of statuses.values()) send(port, status);
      port.onMessage.addListener((message) => {
        if (!isToHost(message) || message.type === "keep-alive") return; // keep-alive only keeps Firefox's event page loaded
        const background = message.background === true;
        const session = `${id}/${message.field}${background ? "#sweep" : ""}`;
        sessions.set(session, { port, field: message.field, background });
        own.add(session);
        checks += 1;
        started().postMessage({
          type: "check",
          version: message.version,
          text: message.text,
          session,
          ...(message.ignored === undefined ? {} : { ignored: message.ignored }),
          ...(background ? { background: true } : {}),
          ...(message.mode === "relaxed" ? { mode: "relaxed" } : {}),
        });
      });
      port.onDisconnect.addListener(() => {
        open.delete(port);
        for (const session of own) {
          sessions.delete(session);
          worker?.postMessage({ type: "close", session });
        }
      });
    },
    status() {
      return { type: "status", started: worker !== undefined, statuses: [...statuses.values()], checks };
    },
  };
}
