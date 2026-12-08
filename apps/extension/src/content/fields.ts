// Which fields are checked (spec FR-001, FR-006; design, Fields and text maps). Part C has what
// the connection to the host needs; Part D adds visibility, Google Docs' input frame, discovery
// in shadow roots and frames, and text maps (AgDR-0023).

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
}

const TEXT_INPUTS = new Set(["text", "search"]);
const PRIVATE_AUTOCOMPLETE = new Set(["one-time-code", "current-password", "new-password"]);
export const CODE_EDITORS = ".cm-editor, .CodeMirror, .monaco-editor, .ace_editor";

/** True for a field whose text may be checked; never for a password, card, code, read-only or no-spellcheck field (FR-006). */
export function isSupportedField(field: FieldDescription): boolean {
  const kind = field.tag === "textarea" || (field.tag === "input" && TEXT_INPUTS.has(field.type ?? "text")) || field.editableRoot;
  if (!kind || field.readOnly || field.disabled || field.inCodeEditor) return false;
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

export function describeField(element: FieldElement): FieldDescription {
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
  };
}
