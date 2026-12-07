// The content script: one classic script, in every frame (AgDR-0021). It answers the popup's
// ping (design, Popup), and from Part C connects to the checker host when a supported field
// first gets focus, and sends that field's text 250 ms after the last input (AgDR-0023).
// Part D replaces the field hook below with discovery and text maps; Parts E and F use the
// answers.
import { api } from "../shared/api.ts";
import { isPing, type PongMessage } from "../shared/messages.ts";
import { describeField, isSupportedField } from "./fields.ts";
import { createHostClient } from "./host-client.ts";

const DEBOUNCE_MS = 250;

api.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!isPing(message)) return undefined;
  const pong: PongMessage = { type: "pong" };
  sendResponse(pong);
  return false;
});

const ids = new WeakMap<HTMLElement, string>();
const versions = new Map<string, number>();
const timers = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>();
let fields = 0;
let focused: HTMLElement | undefined;
/** The port closed: each field's next focus or input re-sends its whole text. */
let reconnect = false;

const client = createHostClient(api.runtime, {
  onMessage: () => {
    // Parts E and F draw the answers.
  },
  onDisconnect: () => {
    reconnect = true;
  },
});

/** The field an event is for, when it is a supported one. `composedPath()[0]` sees into open shadow roots. */
function fieldOf(event: Event): HTMLElement | undefined {
  const element = event.composedPath()[0];
  return element instanceof HTMLElement && isSupportedField(describeField(element)) ? element : undefined;
}

function idOf(field: HTMLElement): string {
  let id = ids.get(field);
  if (id === undefined) {
    id = String(++fields);
    ids.set(field, id);
  }
  return id;
}

/** A text box's value, or the region's text until Part D's text maps. */
const textOf = (field: HTMLElement): string =>
  field instanceof HTMLTextAreaElement || field instanceof HTMLInputElement ? field.value : (field.textContent ?? "");

function send(field: HTMLElement): void {
  const id = idOf(field);
  const version = (versions.get(id) ?? 0) + 1;
  versions.set(id, version);
  client.check({ field: id, version, text: textOf(field) }).catch((error: unknown) => {
    // The host couldn't start; Part G's popup says why. Nothing is underlined meanwhile.
    console.warn("ArabicCheck:", error instanceof Error ? error.message : error);
  });
}

function later(field: HTMLElement): void {
  clearTimeout(timers.get(field));
  timers.set(field, setTimeout(() => send(field), DEBOUNCE_MS));
}

/** Firefox unloads its event page about 30 s after the last extension event; the port's messages keep it loaded. */
const keepAlive = (): void => client.keepAlive(focused !== undefined && document.visibilityState === "visible");

document.addEventListener(
  "focusin",
  (event) => {
    focused = fieldOf(event);
    if (focused !== undefined && (reconnect || !versions.has(idOf(focused)))) {
      reconnect = false;
      send(focused);
    }
    keepAlive();
  },
  true,
);
document.addEventListener(
  "focusout",
  () => {
    focused = undefined;
    keepAlive();
  },
  true,
);
document.addEventListener("visibilitychange", keepAlive);
document.addEventListener(
  "input",
  (event) => {
    const field = fieldOf(event);
    // An open IME composition isn't text yet; compositionend schedules the check.
    if (field === undefined || (event instanceof InputEvent && event.isComposing)) return;
    reconnect = false;
    later(field);
  },
  true,
);
document.addEventListener(
  "compositionend",
  (event) => {
    const field = fieldOf(event);
    if (field !== undefined) later(field);
  },
  true,
);
