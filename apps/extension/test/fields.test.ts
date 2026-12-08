// Which fields are checked (spec FR-006; design, Fields and text maps).
import { describe, expect, it } from "vitest";
import {
  describeField,
  isDocsInputFrame,
  isSupportedField,
  isVisible,
  type FieldDescription,
  type FieldElement,
} from "../src/content/fields.ts";

const textarea: FieldDescription = {
  tag: "textarea",
  editableRoot: false,
  readOnly: false,
  disabled: false,
  spellcheck: null,
  autocomplete: null,
  inCodeEditor: false,
  visible: true,
  docsInputFrame: false,
};
const PLACE = { visible: true, docsInputFrame: false };
const read = (element: FieldElement): FieldDescription => describeField(element, PLACE);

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
    expect(read(element({ attributes: { autocomplete: "off" }, readOnly: true }))).toEqual({
      ...textarea,
      readOnly: true,
      autocomplete: "off",
    });
    expect(read(element({ tagName: "INPUT", type: "Search", disabled: true }))).toEqual({
      ...textarea,
      tag: "input",
      type: "search",
      disabled: true,
    });
  });

  it("takes the nearest spellcheck attribute, its own or an ancestor's", () => {
    expect(read(element({ ancestors: [{ selector: "form", spellcheck: "false" }] })).spellcheck).toBe("false");
    expect(read(element({ attributes: { spellcheck: "true" }, ancestors: [{ selector: "form", spellcheck: "false" }] })).spellcheck).toBe("true");
  });

  it("finds a contenteditable region's root and a code editor around the field", () => {
    expect(read(element({ tagName: "DIV", isContentEditable: true, parentElement: { isContentEditable: false } })).editableRoot).toBe(true);
    expect(read(element({ tagName: "B", isContentEditable: true, parentElement: { isContentEditable: true } })).editableRoot).toBe(false);
    expect(read(element({ ancestors: [{ selector: ".cm-editor" }] })).inCodeEditor).toBe(true);
  });
});

describe("hidden fields and Google Docs' input frame", () => {
  it("leaves fields that can't be seen, and the Docs input frame, alone", () => {
    expect(isSupportedField({ ...textarea, visible: false })).toBe(false);
    expect(isSupportedField({ ...textarea, tag: "div", editableRoot: true, docsInputFrame: true })).toBe(false);
  });

  it("passes the page's layout and frame through", () => {
    const description = describeField({ tagName: "TEXTAREA", parentElement: null, getAttribute: () => null, closest: () => null }, {
      visible: false,
      docsInputFrame: true,
    });
    expect(description).toMatchObject({ visible: false, docsInputFrame: true });
  });

  it("counts a field as visible from 8 × 8 px, unless its visibility hides it", () => {
    expect(isVisible({ width: 8, height: 8 }, "visible")).toBe(true);
    expect(isVisible({ width: 7.5, height: 300 }, "visible")).toBe(false);
    expect(isVisible({ width: 300, height: 0 }, "visible")).toBe(false);
    expect(isVisible({ width: 300, height: 40 }, "hidden")).toBe(false);
    expect(isVisible({ width: 300, height: 40 }, "collapse")).toBe(false);
  });

  it("knows the Docs input frame by its iframe's class only", () => {
    expect(isDocsInputFrame("docs-texteventtarget-iframe")).toBe(true);
    expect(isDocsInputFrame("a docs-texteventtarget-iframe b")).toBe(true);
    expect(isDocsInputFrame("docs-texteventtarget-iframe-x")).toBe(false);
    expect(isDocsInputFrame("")).toBe(false);
    expect(isDocsInputFrame(undefined)).toBe(false);
  });
});
