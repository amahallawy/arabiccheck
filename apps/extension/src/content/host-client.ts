// The content script's connection to the checker host (AgDR-0018, AgDR-0023): `ensure-host`,
// then a port; reconnecting after the port closes; Firefox's keep-alive.
import { CHECK_PORT, isEnsureHostReply, type FromHost, type PortCheck, type ToHost } from "../shared/messages.ts";

/** What the client needs of a `runtime.Port`. */
export interface ClientPort {
  postMessage(message: ToHost): void;
  readonly onMessage: { addListener(listener: (message: unknown) => void): void };
  readonly onDisconnect: { addListener(listener: () => void): void };
}

/** What the client needs of `runtime`. */
export interface ClientRuntime {
  sendMessage(message: unknown): Promise<unknown>;
  connect(info: { readonly name: string }): ClientPort;
}

export interface HostClientOptions {
  /** Each answer and status the host sends. */
  onMessage(message: FromHost): void;
  /**
   * The port closed (Firefox unloaded its event page, the offscreen document went, the page went into the
   * back-forward cache). Checks in flight are lost: re-send the field's text on the next input or focus.
   */
  onDisconnect(): void;
  readonly setInterval?: (callback: () => void, ms: number) => unknown;
  readonly clearInterval?: (handle: unknown) => void;
}

export interface HostClient {
  /** Opens the port if it isn't open: `ensure-host`, then connect. Rejects when the host can't start. */
  connect(): Promise<void>;
  /** Sends a check, opening the port first if needed. */
  check(check: Omit<PortCheck, "type">): Promise<void>;
  /** On while a supported field in a visible tab has focus: posts `keep-alive` every 20 s (AgDR-0018). */
  keepAlive(on: boolean): void;
  readonly connected: boolean;
}

export const KEEP_ALIVE_MS = 20_000;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

export function createHostClient(runtime: ClientRuntime, options: HostClientOptions): HostClient {
  const every = options.setInterval ?? ((callback, ms) => setInterval(callback, ms));
  const stop = options.clearInterval ?? ((handle) => clearInterval(handle as ReturnType<typeof setInterval>));
  let port: ClientPort | undefined;
  let opening: Promise<ClientPort> | undefined;
  let timer: unknown;
  let wantKeepAlive = false;

  /** Forgets a port that closed or can no longer be posted to. */
  function lost(gone: ClientPort): void {
    if (port !== gone) return;
    port = undefined;
    sync();
    options.onDisconnect();
  }

  function post(target: ClientPort, message: ToHost): boolean {
    try {
      target.postMessage(message);
      return true;
    } catch {
      lost(target); // posting to a port that already closed throws
      return false;
    }
  }

  function sync(): void {
    if (wantKeepAlive && port !== undefined) {
      timer ??= every(() => {
        if (port !== undefined) post(port, { type: "keep-alive" });
      }, KEEP_ALIVE_MS);
    } else if (timer !== undefined) {
      stop(timer);
      timer = undefined;
    }
  }

  async function connect(): Promise<ClientPort> {
    const reply = await runtime.sendMessage({ type: "ensure-host" });
    if (!isEnsureHostReply(reply)) throw new Error("the checker host didn't answer");
    if (reply.type === "host-error") throw new Error(`the checker host couldn't start: ${reply.message}`);
    const fresh = runtime.connect({ name: CHECK_PORT });
    fresh.onMessage.addListener((message) => {
      if (port === fresh && isObject(message)) options.onMessage(message as unknown as FromHost);
    });
    fresh.onDisconnect.addListener(() => lost(fresh));
    port = fresh;
    sync();
    return fresh;
  }

  const open = (): Promise<ClientPort> =>
    port !== undefined ? Promise.resolve(port) : (opening ??= connect().finally(() => (opening = undefined)));

  return {
    async connect() {
      await open();
    },
    async check(check) {
      // A port can close between two checks without our hearing yet: then connect again, once.
      for (let attempt = 0; attempt < 2; attempt++) {
        if (post(await open(), { type: "check", ...check })) return;
      }
      throw new Error("couldn't reach the checker host");
    },
    keepAlive(on) {
      wantKeepAlive = on;
      sync();
    },
    get connected() {
      return port !== undefined;
    },
  };
}
