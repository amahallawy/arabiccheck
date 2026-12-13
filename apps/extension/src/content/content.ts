// The content script: one classic script, in every frame (AgDR-0021). It answers the popup's ping (design, Popup),
// finds the fields it may check when the writer focuses them, keeps each field's text map and shown suggestions in
// step with every edit, and sends each field's text to the checker host 250 ms after the last edit (design, Fields
// and text maps; AgDR-0023, AgDR-0024). It underlines every checked field's suggestions (AgDR-0026), opens the card
// from a click on a mark or the `open-card` shortcut, and applies, ignores or always ignores a suggestion (AgDR-0020,
// AgDR-0025). It checks only where the settings say so, and pauses at once when its site, or everything, is switched
// off (AgDR-0027).
import { api } from "../shared/api.ts";
import {
  isOpenCard,
  isPing,
  isSettingsWriteReply,
  type AddWordMessage,
  type FromHost,
  type PongMessage,
  type PortCheck,
} from "../shared/messages.ts";
import { isCheckedOn, normalizeHost, parseSettings, type Settings } from "../shared/settings.ts";
import { applyFix, type ApplyTarget, type Outcome } from "./apply.ts";
import { failureText, follow, pick, type Box } from "./card-model.ts";
import { SuggestionUi } from "./card.ts";
import { FieldChecks, type Suggestion } from "./field-checks.ts";
import { describeField, isDocsInputFrame, isSupportedField, isVisible } from "./fields.ts";
import { createHostClient } from "./host-client.ts";
import { drawable, hit } from "./marks.ts";
import { buildTextMap, offsetOf, pointsOf, type MapNode, type TextMap } from "./text-map.ts";
import { Underlines, type Drawn } from "./underlines.ts";

const DEBOUNCE_MS = 250;

/** One copy of the content script running in this frame. */
interface Running {
  /** False once its extension was reloaded, updated or removed: it can reach nothing any more. */
  alive(): boolean;
  /** Removes its listeners, observers and timers. */
  stop(): void;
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

/** The card, while it is open. */
interface OpenCard {
  readonly field: Field;
  suggestion: Suggestion;
  /** A region's selection when the shortcut opened the card, given back when it closes. */
  readonly selection: Range | undefined;
  /** An accept is running: the card waits for its outcome. */
  busy: boolean;
  /** The accept failed and the card says so. */
  failed: boolean;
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
  /**
   * The tab's top-level host name: the top frame knows its own; a frame on another origin can't read it and learns it
   * from the host's `site` message, asked for on its first focused field (AgDR-0027). Empty for a page without one.
   */
  let site: string | undefined = window.top === window ? (normalizeHost(location.hostname) ?? "") : undefined;
  /** A frame asked the host for its site. */
  let askedSite = false;
  /** The settings, once storage.local has answered: nothing is checked before. */
  let settings: Settings | undefined;
  /** Checking on here: settings read, site known, and neither it nor everything switched off. */
  let checking = false;
  /**
   * Elements that got focus before the settings were read and the site known (#70): checked once they are, if checking
   * is on, even when focus has left them.
   */
  let earlyFocus: WeakRef<HTMLElement>[] = [];
  let warned = false;
  let stopped = false;
  let composing = false;
  /** The writer's word list (AgDR-0025), from storage.local. */
  let words: readonly string[] = [];
  /** Fields where an accept failed: not checked again until the page reloads (FR-014). */
  const unsupported = new WeakSet<HTMLElement>();
  let ui: SuggestionUi | undefined;
  let underlines: Underlines | undefined;
  let card: OpenCard | undefined;
  let renderQueued = false;
  let placeQueued = false;
  const messages = { getMessage: (name: string): string => api.i18n.getMessage(name) };
  // Google Docs' hidden input frame never holds the writer's text; its own <iframe> says which it is.
  const docsInputFrame = isDocsInputFrame(window.frameElement?.getAttribute("class") ?? undefined);

  const onMessage = (message: unknown, _sender: unknown, sendResponse: (response?: unknown) => void): boolean | undefined => {
    if (isOpenCard(message)) {
      // Only the frame that opened the card answers; the others stay silent, so the first answer is that one.
      if (!alive() || !openFromKeyboard()) return undefined;
      sendResponse({ opened: true });
      return false;
    }
    if (!isPing(message)) return undefined;
    const pong: PongMessage = { type: "pong", host: site ?? "" };
    sendResponse(pong);
    return false;
  };
  api.runtime.onMessage.addListener(onMessage);
  cleanups.push(() => api.runtime.onMessage.removeListener(onMessage));

  /** Every field ignores the word list's words; a field that lost one is checked again at once; the list redraws. */
  function useWords(next: readonly string[]): void {
    words = next;
    for (const ref of byId.values()) {
      const field = ref.deref();
      if (field?.checks.words(words) === true) send(field);
    }
    render();
  }

  /** Strict MSA or relaxed (AgDR-0028): every field takes it, and one it changed is checked again at once. */
  let mode: Settings["mode"] = "strict";
  function useMode(next: Settings["mode"]): void {
    mode = next;
    for (const ref of byId.values()) {
      const field = ref.deref();
      if (field?.checks.mode(mode) === true) send(field);
    }
  }

  const SETTINGS = ["enabled", "disabledHosts", "words", "mode"] as const;
  function useSettings(next: Settings): void {
    const before = settings;
    settings = next;
    if (before === undefined || before.words.join("\n") !== next.words.join("\n")) useWords(next.words);
    if (next.mode !== mode) useMode(next.mode);
    apply();
  }
  /** Changes heard before the first read answered: newer than what it may return, so laid over it. */
  const early: Record<string, unknown> = {};
  api.storage.local
    .get(SETTINGS)
    .then((stored) => {
      if (!stopped) useSettings(parseSettings({ ...stored, ...early }));
    })
    .catch((error: unknown) => {
      // An orphaned copy's storage refuses, and it stops at its next event; a live one says why it never checks.
      if (alive()) console.warn("ArabicCheck: couldn't read the settings:", error instanceof Error ? error.message : error);
    });
  const onStorage = (changes: Readonly<Record<string, { readonly newValue?: unknown }>>, area: string): void => {
    if (!alive()) return running.stop();
    if (area !== "local" || !SETTINGS.some((key) => key in changes)) return;
    const merged: Record<string, unknown> = settings === undefined ? early : { ...settings };
    for (const key of SETTINGS) if (key in changes) merged[key] = changes[key]?.newValue;
    if (settings !== undefined) useSettings(parseSettings(merged));
  };
  api.storage.onChanged.addListener(onStorage);
  cleanups.push(() => api.storage.onChanged.removeListener(onStorage));

  /** Checks in flight won't answer (the connection or the checker went): every field re-sends on its next focus or edit. */
  function lost(): void {
    connection += 1;
    for (const ref of byId.values()) ref.deref()?.checks.reset();
  }

  const client = createHostClient(api.runtime, {
    onMessage: (message: FromHost) => {
      if (message.type === "site") {
        site = message.host;
        apply();
      } else if (message.type === "checks-lost") {
        lost();
      } else if (message.type === "result" || message.type === "deep-result") {
        const field = byId.get(message.field)?.deref();
        if (field === undefined) return;
        if (field.checks.receive(message)) render();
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
      // The host couldn't start; the popup says why (AgDR-0027). Nothing is underlined meanwhile. Said once per page.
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
    if (unsupported.has(element)) return false;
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
    const changed = field.checks.update(text, caret);
    if (changed) render();
    return changed;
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
    field.checks.words(words);
    field.checks.mode(mode);
    fields.set(element, field);
    byId.set(id, new WeakRef(field));
    if (!isTextBox(element)) {
      // A region's text changed by the page itself (an editor re-rendering, a collaborator) fires no input event.
      // The observer is the field's own, so it goes with the element; stop() disconnects the ones still alive.
      field.observer = new MutationObserver(() => {
        if (!alive()) return running.stop();
        const live = still(field);
        if (live === undefined || composing) return;
        if (reconcile(live)) later(live);
        // The same text in new nodes: the marks' ranges went with the old ones.
        else if (underlines?.stale(live.element) === true) render();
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
    if (!checking) return undefined;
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

  /** A frame's first focused field asks the host which site the tab is on; the `site` message turns checking on. */
  function askSite(element: HTMLElement): void {
    if (site !== undefined || askedSite || settings?.enabled !== true || !supported(element, true)) return;
    askedSite = true;
    client.connect().catch((error: unknown) => {
      askedSite = false; // the next focus asks again
      if (!warned) console.warn("ArabicCheck:", error instanceof Error ? error.message : error);
      warned = true;
    });
  }

  /** Pauses or resumes checking when the settings or the site change (AgDR-0027). */
  function apply(): void {
    const on = settings !== undefined && site !== undefined && isCheckedOn(settings, site);
    // Once both are known the early focuses are settled: checked below when checking is on, forgotten when it is off.
    // Switched off everywhere, they are forgotten at once: a frame then never asks for its site.
    const settled = settings !== undefined && (site !== undefined || !settings.enabled);
    const waiting = settled && site !== undefined ? earlyFocus : [];
    if (settled) earlyFocus = [];
    if (!on && site === undefined) {
      // A frame whose field had focus before the settings were read, or while everything was off, asks for its site
      // now: for the focused element, or one it remembers from before.
      const active = deepActiveElement();
      for (const element of [active, ...earlyFocus.map((ref) => ref.deref())]) {
        if (element instanceof HTMLElement && element.isConnected) askSite(element);
      }
    }
    if (on === checking || stopped) return;
    checking = on;
    if (on) {
      // The focused field is checked at once, and fields focused before checking could start; the others on their
      // next focus or edit.
      const active = deepActiveElement();
      if (active instanceof HTMLElement) focus(fieldFor(active));
      for (const ref of waiting) {
        const element = ref.deref();
        if (element === undefined || element === active || !element.isConnected) continue;
        const field = fieldFor(element);
        if (field !== undefined && field.sentOn !== connection) send(field);
      }
      return;
    }
    // Off: nothing of the page is read or sent, and everything the extension drew goes.
    if (card !== undefined) closeCard();
    for (const ref of [...byId.values()]) {
      const field = ref.deref();
      if (field !== undefined) drop(field);
    }
    byId.clear();
    focused = undefined;
    keepAlive();
    underlines?.destroy();
    underlines = undefined;
    ui?.destroy();
    ui = undefined;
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
    render();
  }

  // ---- The underlines and the card (AgDR-0025, AgDR-0026) ----

  const isUi = (target: EventTarget | null | undefined): boolean => ui !== undefined && target === ui.host;
  const boxOf = (rect: DOMRect): Box => ({ left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom });

  function ensureUi(): SuggestionUi {
    ui ??= new SuggestionUi(messages, {
      accept: () => void accept(),
      ignore: () => ignore(false),
      always: () => ignore(true),
      close: () => closeCard(),
    });
    return ui;
  }

  /** The marks redraw once per frame at most, after the layout the browser does anyway. */
  function render(): void {
    if (renderQueued || stopped) return;
    renderQueued = true;
    requestAnimationFrame(() => {
      renderQueued = false;
      if (!stopped) draw();
    });
  }

  function draw(): void {
    if (card !== undefined && !card.busy && !card.failed) {
      const live = still(card.field);
      const now = live === undefined ? undefined : follow(live.checks.shown, card.suggestion);
      if (now === undefined) closeCard();
      else card.suggestion = now;
    }
    const drawn: Drawn[] = [];
    for (const ref of byId.values()) {
      const seen = ref.deref();
      const field = seen === undefined || seen.checks.shown.length === 0 ? undefined : still(seen);
      if (field === undefined) continue;
      const { element } = field;
      if (isTextBox(element)) drawn.push({ kind: "box", element, text: element.value, shown: field.checks.shown });
      else drawn.push({ kind: "region", element, marks: rangesOf(field) });
    }
    // Nothing is added to the page until there is something to draw.
    if (drawn.length > 0) underlines ??= new Underlines((sheet) => ensureUi().marks(sheet));
    underlines?.draw(drawn);
    underlines?.follow(focused?.element);
  }

  /** Scrolling and resizing move text boxes' mirrors, once per frame at most. */
  function place(): void {
    if (placeQueued || stopped || underlines === undefined) return;
    placeQueued = true;
    requestAnimationFrame(() => {
      placeQueued = false;
      if (!stopped) underlines?.place();
    });
  }

  /** Each drawable suggestion of a region as a DOM range, from one fresh text map. */
  function rangesOf(field: Field): { readonly suggestion: Suggestion; readonly range: Range }[] {
    const map = buildTextMap(field.element, { display });
    field.map = map;
    const out: { readonly suggestion: Suggestion; readonly range: Range }[] = [];
    for (const suggestion of drawable(map.text, field.checks.shown)) {
      const points = pointsOf(map, suggestion.start, suggestion.end);
      if (points === undefined) continue;
      const range = field.element.ownerDocument.createRange();
      range.setStart(points.start.node as unknown as Node, points.start.offset);
      range.setEnd(points.end.node as unknown as Node, points.end.offset);
      out.push({ suggestion, range });
    }
    return out;
  }

  /** Under the span's mark (its first box), or under the field when the span isn't drawn. */
  function spanBox(field: Field, s: Suggestion): Box {
    const same = (d: Suggestion): boolean => d.start === s.start && d.end === s.end && d.typed === s.typed;
    const box = underlines?.marksOf(field.element).find((mark) => same(mark.suggestion))?.boxes[0];
    if (box !== undefined) return box;
    if (!isTextBox(field.element)) {
      const rect = rangeOf(field, s.start, s.end)?.getBoundingClientRect();
      if (rect !== undefined && (rect.width > 0 || rect.height > 0)) return boxOf(rect);
    }
    return boxOf(field.element.getBoundingClientRect());
  }

  /** The checked field an event's target is in: the field itself, or an element inside a region. */
  function fieldAt(target: EventTarget | undefined): Field | undefined {
    for (let node = target instanceof Node ? target : null; node !== null; node = node.parentNode) {
      const field = node instanceof HTMLElement ? fields.get(node) : undefined;
      if (field !== undefined) return field;
    }
    return undefined;
  }

  /** A stretch of a region's text as a DOM range, from a fresh text map. */
  function rangeOf(field: Field, start: number, end: number): Range | undefined {
    const map = buildTextMap(field.element, { display });
    field.map = map;
    const points = pointsOf(map, start, end);
    if (points === undefined) return undefined;
    const range = field.element.ownerDocument.createRange();
    range.setStart(points.start.node as unknown as Node, points.start.offset);
    range.setEnd(points.end.node as unknown as Node, points.end.offset);
    return range;
  }

  function openCard(field: Field, s: Suggestion, keyboard: boolean, anchor?: Box): void {
    const selection = document.getSelection();
    const saved = keyboard && !isTextBox(field.element) && selection !== null && selection.rangeCount > 0 ? selection.getRangeAt(0).cloneRange() : undefined;
    card = { field, suggestion: s, selection: saved, busy: false, failed: false };
    ensureUi().openCard(s, anchor ?? spanBox(field, s), keyboard);
  }

  /** The shortcut: in the frame whose focused field has suggestions, the card for the one at the caret takes focus. */
  function openFromKeyboard(): boolean {
    if (!document.hasFocus() || focused === undefined || card?.busy === true) return false;
    const field = still(focused);
    if (field === undefined) return false;
    reconcile(field);
    const s = pick(field.checks.shown, read(field).caret);
    if (s === undefined) return false;
    openCard(field, s, true);
    return true;
  }

  /** Closes the card; when focus was in it, gives focus (and a region's selection, when unchanged) back to the field. */
  function closeCard(): void {
    const was = card;
    card = undefined;
    const hadFocus = ui?.focused === true;
    ui?.closeCard();
    if (was !== undefined && hadFocus) {
      was.field.element.focus({ preventScroll: true });
      if (was.selection !== undefined && !was.failed) {
        const selection = document.getSelection();
        selection?.removeAllRanges();
        selection?.addRange(was.selection);
      }
    }
    render();
  }

  /** The field as the accept flow sees it (AgDR-0020). */
  function targetFor(field: Field): ApplyTarget {
    const { element } = field;
    const doc = element.ownerDocument;
    return {
      read: () => read(field).text,
      joined(end) {
        if (isTextBox(element)) return true;
        const map = buildTextMap(element, { display });
        field.map = map;
        // An end point prefers the text before it, a start point the text after it: the span's last character's node,
        // then the next character's.
        const before = pointsOf(map, end - 1, end)?.end.node as Node | undefined;
        const after = pointsOf(map, end, end + 1)?.start.node as Node | undefined;
        return before !== undefined && after !== undefined && before.nodeType === Node.TEXT_NODE && (after === before || before.nextSibling === after);
      },
      select(start, end) {
        element.focus({ preventScroll: true });
        if (isTextBox(element)) {
          element.setSelectionRange(start, end);
          return true;
        }
        const range = rangeOf(field, start, end);
        const selection = doc.getSelection();
        if (range === undefined || selection === null) return false;
        selection.removeAllRanges();
        selection.addRange(range);
        return true;
      },
      caret(at) {
        if (isTextBox(element)) {
          element.setSelectionRange(at, at);
          return;
        }
        // An end point: in the text before it, so a caret after a bold word stays in the bold, as after typing.
        const map = buildTextMap(element, { display });
        field.map = map;
        const point = pointsOf(map, at, at)?.end;
        const selection = doc.getSelection();
        if (point === undefined || selection === null) return;
        selection.collapse(point.node as unknown as Node, point.offset);
      },
      insert(text) {
        // Deprecated, and still the only way that reaches editors as typing does, undo included (AgDR-0020).
        doc.execCommand("insertText", false, text);
      },
      watch() {
        let count = 0;
        const onInput = (event: Event): void => {
          if (event.isTrusted && event.composedPath().includes(element)) count += 1;
        };
        doc.addEventListener("input", onInput, true);
        return () => {
          doc.removeEventListener("input", onInput, true);
          return count;
        };
      },
      settle: () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 0)))),
    };
  }

  async function accept(): Promise<void> {
    const open = card;
    if (open === undefined || open.busy || open.failed) return;
    const field = still(open.field);
    const s = field === undefined ? undefined : (reconcile(field), follow(field.checks.shown, open.suggestion));
    if (field === undefined || s === undefined) return closeCard();
    const keyboard = ui?.focused === true;
    open.busy = true;
    let outcome: Outcome;
    try {
      outcome = await applyFix(targetFor(field), s);
    } finally {
      open.busy = false;
    }
    const failure = failureText(outcome, messages);
    if (failure !== undefined) {
      // The editor ignored the edit or changed more: this field is left alone until the page reloads (FR-014),
      // even when the card was closed meanwhile.
      unsupported.add(field.element);
      drop(field);
      render();
    }
    if (card !== open) return;
    if (failure === undefined) return closeCard();
    open.failed = true;
    ui?.showFailure(failure, keyboard);
    render();
  }

  /** Ignore in this field; always ignore everywhere, through the background's word list (FR-009). */
  function ignore(always: boolean): void {
    const open = card;
    if (open === undefined || open.busy || open.failed) return;
    const word = open.suggestion.typed;
    open.field.checks.ignore(word);
    if (always) {
      // Every field hears the stored list through storage.onChanged; until then, and if the word can't be stored
      // (too long, the list full), this field still ignores it.
      const message: AddWordMessage = { type: "add-word", word };
      api.runtime.sendMessage(message).then(
        (reply: unknown) => {
          if (!(isSettingsWriteReply(reply) && reply.changed) && !words.includes(word)) {
            console.warn("ArabicCheck: the word list didn't take this word; it is ignored in this field only.");
          }
        },
        (error: unknown) => {
          console.warn("ArabicCheck: couldn't save the word list:", error instanceof Error ? error.message : error);
        },
      );
    }
    closeCard();
  }

  listen("focusin", (event) => {
    // A composition can end without compositionend (a blur, an editor re-rendering): focus starts afresh.
    composing = false;
    const target = event.composedPath()[0];
    // Focus moving into the card keeps its field as the focused one.
    if (isUi(target)) return;
    if (card !== undefined && target !== card.field.element) closeCard();
    if (target instanceof HTMLElement) refused.delete(target);
    if (!checking && target instanceof HTMLElement) {
      askSite(target);
      // Before the settings are read or the site is known, remembered for when they are (#70); not while switched off
      // everywhere. Elements the page discarded are dropped as others are added.
      if ((settings === undefined || (site === undefined && settings.enabled)) && !earlyFocus.some((ref) => ref.deref() === target)) {
        earlyFocus = [...earlyFocus.filter((ref) => ref.deref()?.isConnected === true), new WeakRef(target)];
      }
    }
    focus(target instanceof HTMLElement && checking ? fieldFor(target) : undefined);
  });
  listen("focusout", (event) => {
    composing = false;
    if (isUi(event.relatedTarget)) return;
    focused = undefined;
    keepAlive();
    render();
  });
  listen("mousedown", (event) => {
    // A click anywhere but the card or its field closes the card.
    const target = event.composedPath()[0];
    if (card !== undefined && !isUi(target) && target !== card.field.element && !(target instanceof Node && card.field.element.contains(target))) closeCard();
  });
  listen("click", (event) => {
    // A click on a mark opens its card under it, without taking focus; anywhere else in that field closes the card.
    // The page's own handling of the click is left as it is: the caret goes where the writer clicked.
    if (!event.isTrusted || underlines === undefined) return;
    const field = fieldAt(event.composedPath()[0]);
    if (field === undefined || card?.busy === true) return;
    const found = hit({ x: event.clientX, y: event.clientY }, underlines.marksOf(field.element));
    if (found === undefined) {
      if (card !== undefined && card.field === field && !card.failed) closeCard();
      return;
    }
    const live = still(field);
    if (live === undefined) return;
    reconcile(live);
    const s = follow(live.checks.shown, found.suggestion);
    if (s !== undefined) openCard(live, s, false, found.box);
  });
  listen("scroll", place);
  const onResize = (): void => {
    if (!alive()) return running.stop();
    place();
  };
  window.addEventListener("resize", onResize);
  window.visualViewport?.addEventListener("resize", onResize);
  cleanups.push(() => {
    window.removeEventListener("resize", onResize);
    window.visualViewport?.removeEventListener("resize", onResize);
  });
  listen("keydown", (event) => {
    // Escape in the field closes a card opened by mouse; one opened by the shortcut has focus and handles its own.
    if (card !== undefined && event.key === "Escape" && event.composedPath().includes(card.field.element)) closeCard();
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
    stop() {
      if (stopped) return;
      stopped = true;
      if (holder.__arabiccheckContent === running) delete holder.__arabiccheckContent;
      client.keepAlive(false);
      card = undefined;
      underlines?.destroy();
      ui?.destroy();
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
