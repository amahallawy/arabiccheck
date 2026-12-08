// Which fields are checked (spec FR-001, FR-006, FR-014; design, Fields and text maps; AgDR-0024).
// One pure test over a description of the element; `content.ts` reads the description from the DOM.

/** What decides whether a field is checked, read from the element by `describeField`. */
export interface FieldDescription {
  /** Lowercase tag name. */
  readonly tag: string;
  /** An input's type, lowercase. */
  readonly type?: string;
  /** The root of a `contenteditable` region (its parent isn't editable). */
  readonly editableRoot: boolean;
  readonly readOnly: boolean;
  readonly disabled: boolean;
  /** The nearest `spellcheck` attribute on the element or an ancestor. */
  readonly spellcheck: string | null;
  readonly autocomplete: string | null;
  /** Inside a known code editor. */
  readonly inCodeEditor: boolean;
  /** At least 8 × 8 px and not `visibility: hidden`. */
  readonly visible: boolean;
  /** In Google Docs' hidden input frame, which only relays keys to the document's own canvas. */
  readonly docsInputFrame: boolean;
}

const TEXT_INPUTS = new Set(["text", "search"]);
const PRIVATE_AUTOCOMPLETE = new Set(["one-time-code", "current-password", "new-password"]);
export const CODE_EDITORS = ".cm-editor, .CodeMirror, .monaco-editor, .ace_editor";
/** The smallest field worth checking, in CSS pixels each way. */
export const MIN_FIELD_PX = 8;
/** The class of the `<iframe>` Google Docs types into. */
export const DOCS_INPUT_FRAME_CLASS = "docs-texteventtarget-iframe";

/** True for a field whose text may be checked; never for a password, card, code, read-only, hidden or no-spellcheck field (FR-006). */
export function isSupportedField(field: FieldDescription): boolean {
  const kind = field.tag === "textarea" || (field.tag === "input" && TEXT_INPUTS.has(field.type ?? "text")) || field.editableRoot;
  if (!kind || field.readOnly || field.disabled || field.inCodeEditor || !field.visible || field.docsInputFrame) return false;
  if (field.spellcheck?.trim().toLowerCase() === "false") return false;
  const tokens = (field.autocomplete ?? "").toLowerCase().split(/\s+/);
  return !tokens.some((token) => token.startsWith("cc-") || PRIVATE_AUTOCOMPLETE.has(token));
}

/** What `describeField` reads of an element. */
export interface FieldElement {
  readonly tagName: string;
  readonly type?: unknown;
  readonly readOnly?: unknown;
  readonly disabled?: unknown;
  readonly isContentEditable?: boolean;
  readonly parentElement: { readonly isContentEditable?: boolean } | null;
  getAttribute(name: string): string | null;
  closest(selectors: string): { getAttribute(name: string): string | null } | null;
}

/** What `describeField` needs from the page around the element: its layout and its frame. */
export interface FieldPlace {
  readonly visible: boolean;
  readonly docsInputFrame: boolean;
}

export function describeField(element: FieldElement, place: FieldPlace): FieldDescription {
  const tag = element.tagName.toLowerCase();
  return {
    tag,
    ...(tag === "input" && typeof element.type === "string" ? { type: element.type.toLowerCase() } : {}),
    editableRoot: element.isContentEditable === true && element.parentElement?.isContentEditable !== true,
    readOnly: element.readOnly === true,
    disabled: element.disabled === true,
    spellcheck: element.closest("[spellcheck]")?.getAttribute("spellcheck") ?? null,
    autocomplete: element.getAttribute("autocomplete"),
    inCodeEditor: element.closest(CODE_EDITORS) !== null,
    visible: place.visible,
    docsInputFrame: place.docsInputFrame,
  };
}

/** Whether a field with this box and computed `visibility` can be seen and typed in. */
export function isVisible(box: { readonly width: number; readonly height: number }, visibility: string): boolean {
  return box.width >= MIN_FIELD_PX && box.height >= MIN_FIELD_PX && visibility !== "hidden" && visibility !== "collapse";
}

/** Whether this frame is Google Docs' input frame, from its own `<iframe>` element's class (none at the top or across origins). */
export function isDocsInputFrame(frameClass: string | undefined): boolean {
  return (frameClass ?? "").split(/\s+/).includes(DOCS_INPUT_FRAME_CLASS);
}
