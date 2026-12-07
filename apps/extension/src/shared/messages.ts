// Messages between the extension's parts over runtime / tabs messaging. Part C adds the
// checker host's (ensure-host, status) and the port messages.

/** Popup → a tab's content script: are you there? No answer means a page extensions can't run on (design, Popup). */
export interface PingMessage {
  readonly type: "ping";
}

/** Content script → popup: the answer to a ping. */
export interface PongMessage {
  readonly type: "pong";
}

export function isPing(value: unknown): value is PingMessage {
  return typeof value === "object" && value !== null && (value as { type?: unknown }).type === "ping";
}
