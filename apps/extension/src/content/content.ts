// The content script: one classic script, in every frame (AgDR-0021). It answers the popup's ping (design, Popup),
// finds the fields it may check when the writer focuses them, keeps each field's text map and shown suggestions in
// step with every edit, and sends each field's text to the checker host 250 ms after the last edit (design, Fields
// and text maps; AgDR-0023, AgDR-0024). Parts E and F draw and apply the suggestions it keeps.
import { api } from "../shared/api.ts";
import { isPing, type FromHost, type PongMessage, type PortCheck } from "../shared/messages.ts";
import { FieldChecks } from "./field-checks.ts";
import { describeField, isDocsInputFrame, isSupportedField, isVisible } from "./fields.ts";
import { createHostClient } from "./host-client.ts";
import { buildTextMap, offsetOf, type MapNode, type TextMap } from "./text-map.ts";

const DEBOUNCE_MS = 250;

/** One copy of the content script running in this frame. */
interface Running {
  /** False once its extension was reloaded, updated or removed: it can reach nothing any more. */
  alive(): boolean;
  /** Removes its listeners, observers and timers. */
  stop(): void;
  /** The tab's top-level site, as the host last said (Part G's per-site switch). */
  site(): string;
}

/** A field the writer has focused. */
interface Field {
  readonly element: HTMLElement;
  readonly checks: FieldChecks;
  /** A region's latest text map; text boxes have none. */
  map: TextMap | undefined;
  timer: ReturnType<typeof setTimeout> | undefined;
  /** The connection its text was last sent on; a field sent on an earlier one re-sends on its next focus. */
  sentOn: number;
  observer: MutationObserver | undefined;
}

/** The marker this frame's copies share: one global scope per extension per frame. */
const holder = globalThis as typeof globalThis & { __arabiccheckContent?: Running };
const alive = (): boolean => api.runtime.id !== undefined;

function start(): Running {
  const cleanups: (() => void)[] = [];
  const listen = <K extends keyof DocumentEventMap>(type: K, listener: (event: DocumentEventMap[K]) => void): void => {
    // A copy orphaned by a reload, update or removal stops at its first event, before doing anything: it may not
    // share this frame's marker with the copy that replaced it.
    const guarded = (event: DocumentEventMap[K]): void => {
      if (!alive()) return running.stop();
      listener(event);
    };
    document.addEventListener(type, guarded, true);
    cleanups.push(() => document.removeEventListener(type, guarded, true));
  };

  // Weak, so a field the page discards (an editor a single-page app replaces) goes with its element.
  const fields = new WeakMap<HTMLElement, Field>();
  const byId = new Map<string, WeakRef<Field>>();
  let nextId = 0;
  let connection = 0;
  let focused: Field | undefined;
  let site = "";
  let warned = false;
  let stopped = false;
  let composing = false;
  // Google Docs' hidden input frame never holds the writer's text; its own <iframe> says which it is.
  const docsInputFrame = isDocsInputFrame(window.frameElement?.getAttribute("class") ?? undefined);

  const onPing = (message: unknown, _sender: unknown, sendResponse: (response?: unknown) => void): boolean | undefined => {
    if (!isPing(message)) return undefined;
    const pong: PongMessage = { type: "pong" };
    sendResponse(pong);
    return false;
  };
  api.runtime.onMessage.addListener(onPing);
  cleanups.push(() => api.runtime.onMessage.removeListener(onPing));

  /** Checks in flight won't answer (the connection or the checker went): every field re-sends on its next focus or edit. */
  function lost(): void {
    connection += 1;
    for (const ref of byId.values()) ref.deref()?.checks.reset();
  }

  const client = createHostClient(api.runtime, {
    onMessage: (message: FromHost) => {
      if (message.type === "site") {
        site = message.host;
      } else if (message.type === "checks-lost") {
        lost();
      } else if (message.type === "result" || message.type === "deep-result") {
        const field = byId.get(message.field)?.deref();
        if (field === undefined) return;
        field.checks.receive(message); // Parts E and F redraw from field.checks.shown
        sweep(field);
      }
    },
    onDisconnect: () => {
      if (!alive()) return running.stop();
      lost();
    },
  });

  function post(check: PortCheck): void {
    client.check(check).catch((error: unknown) => {
      // The host couldn't start; Part G's popup says why. Nothing is underlined meanwhile. Said once per page.
      if (!warned) console.warn("ArabicCheck:", error instanceof Error ? error.message : error);
      warned = true;
    });
  }

  const isTextBox = (element: HTMLElement): element is HTMLInputElement | HTMLTextAreaElement =>
    element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement;
  const display = (node: MapNode): string => (node instanceof Element ? getComputedStyle(node).display : "inline");

  /**
   * Whether the element is one this extension checks (FR-006, FR-014). Its size is measured only when `measure` is
   * set, on focus: measuring forces a layout, which typing must not wait for.
   */
  function supported(element: HTMLElement, measure: boolean): boolean {
    const visible = measure ? isVisible(element.getBoundingClientRect(), getComputedStyle(element).visibility) : true;
    return isSupportedField(describeField(element, { visible, docsInputFrame }));
  }

  /** Forgets a field: its pending check, its observer and its suggestions. */
  function drop(field: Field): void {
    clearTimeout(field.timer);
    field.observer?.disconnect();
    fields.delete(field.element);
    byId.delete(field.checks.field);
    if (focused === field) focused = undefined;
  }

  /**
   * The field, if it may still be checked: a field can become a password, read-only, disabled or `spellcheck="false"`
   * after it was first focused (a "show password" button, say), and then nothing more of it is read or sent (FR-006).
   */
  function still(field: Field | undefined): Field | undefined {
    if (field === undefined) return undefined;
    if (field.element.isConnected && supported(field.element, false)) return field;
    drop(field);
    return undefined;
  }

  /** The field's text now, and the caret in it when the writer's selection is there. */
  function read(field: Field): { readonly text: string; readonly caret: number | undefined } {
    const { element } = field;
    if (isTextBox(element)) return { text: element.value, caret: element.selectionEnd ?? undefined };
    const map = buildTextMap(element, { display });
    field.map = map;
    const selection = document.getSelection();
    const node = selection?.focusNode;
    const caret = node !== null && node !== undefined && element.contains(node) ? offsetOf(map, node, selection?.focusOffset ?? 0) : undefined;
    return { text: map.text, caret };
  }

  /** Brings the field's text up to date: shown suggestions follow the edit at once. True when it changed. */
  function reconcile(field: Field): boolean {
    const { text, caret } = read(field);
    return field.checks.update(text, caret);
  }

  function send(target: Field): void {
    clearTimeout(target.timer);
    target.timer = undefined;
    const field = still(target);
    if (field === undefined) return;
    const { text, caret } = read(field);
    field.checks.update(text, caret);
    field.sentOn = connection;
    post(field.checks.check(caret));
    sweep(field);
  }

  /** A long text's next paragraph, after the previous one's final answer; the worker serves it after foreground work. */
  function sweep(field: Field): void {
    const next = field.checks.sweep();
    if (next !== undefined) post(next);
  }

  function later(field: Field): void {
    clearTimeout(field.timer);
    field.timer = setTimeout(() => send(field), DEBOUNCE_MS);
  }

  /** The field for a focused element, asked afresh on every focus; undefined (and forgotten) when it isn't one. */
  function fieldFor(element: HTMLElement): Field | undefined {
    const seen = fields.get(element);
    if (!supported(element, true)) {
      if (seen !== undefined) drop(seen);
      return undefined;
    }
    if (seen !== undefined) return seen;
    for (const [id, ref] of byId) if (ref.deref() === undefined) byId.delete(id);
    const id = String(++nextId);
    const field: Field = { element, checks: new FieldChecks(id), map: undefined, timer: undefined, sentOn: -1, observer: undefined };
    fields.set(element, field);
    byId.set(id, new WeakRef(field));
    if (!isTextBox(element)) {
      // A region's text changed by the page itself (an editor re-rendering, a collaborator) fires no input event.
      // The observer is the field's own, so it goes with the element; stop() disconnects the ones still alive.
      field.observer = new MutationObserver(() => {
        if (!alive()) return running.stop();
        const live = still(field);
        if (live !== undefined && !composing && reconcile(live)) later(live);
      });
      field.observer.observe(element, { characterData: true, childList: true, subtree: true });
    }
    return field;
  }

  /** Elements found not to be fields while focused before this copy started; `focusin` asks again. */
  const refused = new WeakSet<HTMLElement>();

  /**
   * The field an event is for: `composedPath()[0]` sees into open shadow roots. A field seen focused counts; so does
   * the focused element when this copy started after it got focus (injected at install or update), asked once.
   */
  const known = (event: Event): Field | undefined => {
    const target = event.composedPath()[0];
    if (!(target instanceof HTMLElement)) return undefined;
    const field = fields.get(target);
    if (field !== undefined || refused.has(target) || target !== deepActiveElement()) return still(field);
    const adopted = fieldFor(target);
    if (adopted === undefined) refused.add(target);
    else focus(adopted);
    return adopted;
  };

  /** The focused element, through open shadow roots. */
  function deepActiveElement(): Element | null {
    let active = document.activeElement;
    while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
    return active;
  }

  /** Firefox unloads its event page about 30 s after the last extension event; the port's messages keep it loaded. */
  const keepAlive = (): void => client.keepAlive(focused !== undefined && document.visibilityState === "visible");

  /** A field got focus: its text is brought up to date, and sent if it wasn't on this connection. */
  function focus(field: Field | undefined): void {
    focused = field;
    if (field !== undefined) {
      reconcile(field);
      if (field.sentOn !== connection) send(field);
    }
    keepAlive();
  }

  listen("focusin", (event) => {
    // A composition can end without compositionend (a blur, an editor re-rendering): focus starts afresh.
    composing = false;
    const target = event.composedPath()[0];
    if (target instanceof HTMLElement) refused.delete(target);
    focus(target instanceof HTMLElement ? fieldFor(target) : undefined);
  });
  listen("focusout", () => {
    composing = false;
    focused = undefined;
    keepAlive();
  });
  listen("visibilitychange", keepAlive);
  listen("compositionstart", () => {
    composing = true;
  });
  listen("input", (event) => {
    const field = known(event);
    // An open IME composition isn't text yet; compositionend takes it.
    if (field === undefined || (event instanceof InputEvent && event.isComposing)) return;
    reconcile(field);
    later(field);
  });
  listen("compositionend", (event) => {
    composing = false;
    const field = known(event);
    if (field === undefined) return;
    reconcile(field);
    later(field);
  });

  const running: Running = {
    alive,
    site: () => site,
    stop() {
      if (stopped) return;
      stopped = true;
      if (holder.__arabiccheckContent === running) delete holder.__arabiccheckContent;
      client.keepAlive(false);
      for (const ref of byId.values()) {
        const field = ref.deref();
        clearTimeout(field?.timer);
        field?.observer?.disconnect();
      }
      // Newest first: the page's listeners go before the runtime one, the only call an orphaned copy's API may refuse.
      for (const cleanup of cleanups.reverse()) cleanup();
    },
  };
  return running;
}

// A copy injected into a frame that already has a live one steps aside; one orphaned by an update gives way.
const previous = holder.__arabiccheckContent;
if (previous === undefined || !previous.alive()) {
  previous?.stop();
  holder.__arabiccheckContent = start();
}
