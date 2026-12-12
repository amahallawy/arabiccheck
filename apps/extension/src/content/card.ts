// The suggestion card (design, The card; AgDR-0025) and the layer that holds text boxes' mirrors (AgDR-0026): plain
// DOM in one closed shadow root on an element attached to <html>, so the page's styles and scripts can't reach in.
// Built from card-model.ts; the extension's e2e tests drive it (this file is the DOM layer, like the playground's
// main.ts).
import type { Messages } from "../shared/localize.ts";
import { cardContent, place, uiLanguage, type Box } from "./card-model.ts";
import type { Suggestion } from "./field-checks.ts";

/** What the writer did in the card. */
export interface UiHandlers {
  accept(): void;
  ignore(): void;
  always(): void;
  /** Escape, or the Close button after a failure. */
  close(): void;
}

/** The host element's tag: a custom element name, so it is never one the page styles by tag. */
export const UI_TAG = "arabiccheck-ui";

const STYLE = `
:host { all: initial; position: fixed; inset: 0 auto auto 0; width: 0; height: 0; z-index: 2147483647; }
.marks { position: fixed; inset: 0 auto auto 0; width: 0; height: 0; pointer-events: none; }
.card {
  position: fixed; box-sizing: border-box; max-width: min(22rem, calc(100vw - 16px));
  color-scheme: light dark; background: Canvas; color: CanvasText;
  border: 1px solid GrayText; border-radius: 6px; box-shadow: 0 2px 10px rgb(0 0 0 / 0.25);
  font: 14px/1.5 system-ui, "Segoe UI", Tahoma, "Noto Sans Arabic", sans-serif;
}
.card { padding: 10px 12px; min-width: 12rem; }
[hidden] { display: none !important; }
button {
  font: inherit; color: inherit; background: ButtonFace; border: 1px solid GrayText; border-radius: 4px;
  padding: 2px 10px; cursor: pointer;
}
button:focus-visible { outline: 2px solid Highlight; outline-offset: 1px; }
button.primary { background: Highlight; color: HighlightText; border-color: Highlight; }
.words { font-size: 16px; display: flex; gap: 0.5em; align-items: baseline; flex-wrap: wrap; }
.typed { text-decoration: line-through; opacity: 0.75; }
.replacement { font-weight: 600; }
.kind { font-size: 12px; opacity: 0.8; margin: 2px 0 8px; }
.actions { display: flex; flex-wrap: wrap; gap: 6px; }
.message { margin: 0 0 8px; }
`;

export class SuggestionUi {
  readonly host: HTMLElement;
  readonly #root: ShadowRoot;
  readonly #marks: HTMLElement;
  readonly #card: HTMLElement;
  readonly #messages: Messages;
  readonly #handlers: UiHandlers;

  constructor(messages: Messages, handlers: UiHandlers) {
    this.#messages = messages;
    this.#handlers = handlers;
    this.host = document.createElement(UI_TAG);
    this.#root = this.host.attachShadow({ mode: "closed" });
    const style = document.createElement("style");
    style.textContent = STYLE;
    const ui = uiLanguage(messages);
    // The mirrors come first, so the card is drawn over them.
    this.#marks = element("div", { class: "marks", "aria-hidden": "true" });
    this.#card = element("div", { class: "card", role: "dialog", hidden: "" });
    this.#root.append(style, this.#marks, this.#card);

    // A click on the card never takes focus or the selection from the field, and these events stop at the
    // shadow root, so the page's bubbling and target listeners never see clicks or keys inside: a page closing its own
    // menus on an outside click stays as it is. Its capture listeners on window or document still see them first.
    for (const type of ["pointerdown", "mousedown"] as const) {
      this.#root.addEventListener(type, (event) => {
        event.preventDefault();
        event.stopPropagation();
      });
    }
    for (const type of ["pointerup", "mouseup", "click", "keyup", "keypress", "input"] as const) {
      this.#root.addEventListener(type, (event) => event.stopPropagation());
    }
    this.#root.addEventListener("keydown", (event: Event) => {
      if (!(event instanceof KeyboardEvent)) return;
      event.stopPropagation();
      if (event.key === "Escape") {
        event.preventDefault();
        this.#handlers.close();
      } else if (event.key === "Tab") {
        this.#trapTab(event);
      }
    });
  }

  /** Whether the card is showing. */
  get cardOpen(): boolean {
    return !this.#card.hidden;
  }

  /** Whether focus is inside the card. */
  get focused(): boolean {
    return this.host.ownerDocument.activeElement === this.host;
  }

  /** The layer for text boxes' mirrors (underlines.ts), under the card; its styles come with `sheet`. */
  marks(sheet: CSSStyleSheet): HTMLElement {
    this.#attach();
    if (!this.#root.adoptedStyleSheets.includes(sheet)) this.#root.adoptedStyleSheets = [...this.#root.adoptedStyleSheets, sheet];
    return this.#marks;
  }

  /** Opens the card for one suggestion; it takes focus (its first button) only when `focus` is set. */
  openCard(s: Suggestion, anchor: Box, focus: boolean): void {
    this.#attach();
    const content = cardContent(s, this.#messages);
    const labels = { lang: content.ui.lang, dir: content.ui.dir };
    const words = element("div", { class: "words" });
    words.append(element("span", { class: "typed" }, content.typed), element("span", { "aria-hidden": "true" }, content.arrow), element("span", { class: "replacement" }, content.replacement));
    const kind = element("div", { class: "kind", ...labels }, content.kind.join(" · "));
    const actions = element("div", { class: "actions", ...labels });
    actions.append(
      this.#button(content.accept, "accept", () => this.#handlers.accept(), true),
      this.#button(content.ignore, "ignore", () => this.#handlers.ignore()),
      this.#button(content.always, "always", () => this.#handlers.always()),
    );
    setAttributes(this.#card, { lang: content.lang, dir: content.dir, "aria-label": content.title });
    this.#card.replaceChildren(words, kind, actions);
    this.#card.hidden = false;
    this.#position(this.#card, anchor, content.dir);
    if (focus) this.#first()?.focus();
  }

  /** Replaces the card's buttons by what went wrong and a Close button, which takes focus when `focus` is set. */
  showFailure(text: string, focus: boolean): void {
    const ui = uiLanguage(this.#messages);
    const message = element("p", { class: "message", role: "alert", lang: ui.lang, dir: ui.dir }, text);
    const actions = element("div", { class: "actions", lang: ui.lang, dir: ui.dir });
    actions.append(this.#button(this.#messages.getMessage("cardClose"), "close", () => this.#handlers.close(), true));
    this.#card.querySelector(".kind")?.remove();
    this.#card.querySelector(".actions")?.replaceWith(message, actions);
    this.#card.hidden = false;
    if (focus) this.#first()?.focus();
  }

  closeCard(): void {
    this.#card.hidden = true;
    this.#card.replaceChildren();
  }

  /** Takes the card and the mirrors off the page. */
  destroy(): void {
    this.host.remove();
  }

  #attach(): void {
    if (!this.host.isConnected) document.documentElement.append(this.host);
  }

  #button(label: string, action: string, onClick: () => void, primary = false): HTMLButtonElement {
    const button = element("button", { type: "button", "data-action": action, ...(primary ? { class: "primary" } : {}) }, label);
    button.addEventListener("click", onClick);
    return button;
  }

  #first(): HTMLButtonElement | null {
    return this.#card.querySelector("button");
  }

  /** Tab and Shift+Tab go round the card's buttons, so focus stays in the card until it closes. */
  #trapTab(event: KeyboardEvent): void {
    const buttons = [...this.#card.querySelectorAll("button")];
    if (this.#card.hidden || buttons.length === 0) return;
    event.preventDefault();
    const index = buttons.indexOf(this.#root.activeElement as HTMLButtonElement);
    const next = (index + (event.shiftKey ? -1 : 1) + buttons.length) % buttons.length;
    buttons[next]?.focus();
  }

  #position(box: HTMLElement, anchor: Box, dir: "rtl" | "ltr"): void {
    const { width, height } = box.getBoundingClientRect();
    const view = { width: document.documentElement.clientWidth || window.innerWidth, height: window.innerHeight };
    const { left, top } = place(anchor, { width, height }, view, dir);
    box.style.left = `${left}px`;
    box.style.top = `${top}px`;
  }
}

function setAttributes(target: Element, attributes: Readonly<Record<string, string>>): void {
  for (const [name, value] of Object.entries(attributes)) target.setAttribute(name, value);
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, attributes: Readonly<Record<string, string>>, text?: string): HTMLElementTagNameMap[K] {
  const created = document.createElement(tag);
  setAttributes(created, attributes);
  if (text !== undefined) created.textContent = text;
  return created;
}
