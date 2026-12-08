// Which fields are checked (spec FR-006; design, Fields and text maps).
import { describe, expect, it } from "vitest";
import { describeField, isSupportedField, type FieldDescription, type FieldElement } from "../src/content/fields.ts";

const textarea: FieldDescription = {
  tag: "textarea",
  editableRoot: false,
  readOnly: false,
  disabled: false,
  spellcheck: null,
  autocomplete: null,
  inCodeEditor: false,
};

describe("isSupportedField", () => {
  it("checks textareas, text and search inputs, and contenteditable roots", () => {
    expect(isSupportedField(textarea)).toBe(true);
    expect(isSupportedField({ ...textarea, tag: "input", type: "text" })).toBe(true);
    expect(isSupportedField({ ...textarea, tag: "input", type: "search" })).toBe(true);
    expect(isSupportedField({ ...textarea, tag: "input" })).toBe(true);
    expect(isSupportedField({ ...textarea, tag: "div", editableRoot: true })).toBe(true);
    expect(isSupportedField({ ...textarea, spellcheck: "true" })).toBe(true);
  });

  it("leaves other elements and input types alone", () => {
    expect(isSupportedField({ ...textarea, tag: "div" })).toBe(false);
    for (const type of ["password", "email", "number", "url", "checkbox"]) {
      expect(isSupportedField({ ...textarea, tag: "input", type }), type).toBe(false);
    }
  });

  it("never checks FR-006's excluded fields", () => {
    expect(isSupportedField({ ...textarea, readOnly: true })).toBe(false);
    expect(isSupportedField({ ...textarea, disabled: true })).toBe(false);
    expect(isSupportedField({ ...textarea, spellcheck: "false" })).toBe(false);
    expect(isSupportedField({ ...textarea, spellcheck: " FALSE " })).toBe(false);
    expect(isSupportedField({ ...textarea, inCodeEditor: true })).toBe(false);
    for (const autocomplete of ["cc-number", "shipping cc-name", "one-time-code", "current-password", "section-a new-password"]) {
      expect(isSupportedField({ ...textarea, tag: "input", type: "text", autocomplete }), autocomplete).toBe(false);
    }
    expect(isSupportedField({ ...textarea, autocomplete: "off" })).toBe(true);
  });
});

describe("describeField", () => {
  function element(extra: Partial<FieldElement> & { attributes?: Record<string, string>; ancestors?: { selector: string; spellcheck?: string }[] }): FieldElement {
    const attributes = extra.attributes ?? {};
    return {
      tagName: "TEXTAREA",
      parentElement: null,
      getAttribute: (name) => attributes[name] ?? null,
      closest(selectors) {
        if (selectors === "[spellcheck]") {
          if ("spellcheck" in attributes) return { getAttribute: () => attributes["spellcheck"] ?? null };
          const ancestor = extra.ancestors?.find((a) => a.spellcheck !== undefined);
          return ancestor === undefined ? null : { getAttribute: () => ancestor.spellcheck ?? null };
        }
        return extra.ancestors?.some((a) => selectors.split(", ").includes(a.selector)) ? { getAttribute: () => null } : null;
      },
      ...extra,
    };
  }

  it("reads what the test needs from the element", () => {
    expect(describeField(element({ attributes: { autocomplete: "off" }, readOnly: true }))).toEqual({
      ...textarea,
      readOnly: true,
      autocomplete: "off",
    });
    expect(describeField(element({ tagName: "INPUT", type: "Search", disabled: true }))).toEqual({
      ...textarea,
      tag: "input",
      type: "search",
      disabled: true,
    });
  });

  it("takes the nearest spellcheck attribute, its own or an ancestor's", () => {
    expect(describeField(element({ ancestors: [{ selector: "form", spellcheck: "false" }] })).spellcheck).toBe("false");
    expect(describeField(element({ attributes: { spellcheck: "true" }, ancestors: [{ selector: "form", spellcheck: "false" }] })).spellcheck).toBe("true");
  });

  it("finds a contenteditable region's root and a code editor around the field", () => {
    expect(describeField(element({ tagName: "DIV", isContentEditable: true, parentElement: { isContentEditable: false } })).editableRoot).toBe(true);
    expect(describeField(element({ tagName: "B", isContentEditable: true, parentElement: { isContentEditable: true } })).editableRoot).toBe(false);
    expect(describeField(element({ ancestors: [{ selector: ".cm-editor" }] })).inCodeEditor).toBe(true);
  });
});
