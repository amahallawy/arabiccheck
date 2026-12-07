import { describe, expect, it } from "vitest";
import { localize, type LocalizableDocument } from "../src/shared/localize.ts";

interface FakeElement {
  readonly key: string | null;
  textContent: string | null;
  getAttribute(name: string): string | null;
}

const element = (key: string | null, text: string): FakeElement => ({
  key,
  textContent: text,
  getAttribute(name) {
    return name === "data-i18n" ? this.key : null;
  },
});

const page = (elements: FakeElement[]): LocalizableDocument & { elements: FakeElement[] } => ({
  documentElement: { lang: "", dir: "" },
  elements,
  querySelectorAll: () => elements,
});

const messages = (table: Record<string, string>) => ({ getMessage: (name: string) => table[name] ?? "" });

describe("localize", () => {
  it("sets the Arabic messages, lang and right-to-left", () => {
    const doc = page([element("optionsTitle", "ArabicCheck settings")]);
    localize(doc, messages({ lang: "ar", dir: "rtl", optionsTitle: "إعدادات ArabicCheck" }));
    expect(doc.documentElement).toEqual({ lang: "ar", dir: "rtl" });
    expect(doc.elements[0]?.textContent).toBe("إعدادات ArabicCheck");
  });

  it("sets English left-to-right", () => {
    const doc = page([]);
    localize(doc, messages({ lang: "en", dir: "ltr" }));
    expect(doc.documentElement).toEqual({ lang: "en", dir: "ltr" });
  });

  it("falls back to English left-to-right when the messages don't say", () => {
    const doc = page([]);
    localize(doc, messages({ dir: "sideways" }));
    expect(doc.documentElement).toEqual({ lang: "en", dir: "ltr" });
  });

  it("keeps the page's own text for a message that is missing", () => {
    const doc = page([element("nope", "Kept"), element(null, "Also kept")]);
    localize(doc, messages({}));
    expect(doc.elements.map((item) => item.textContent)).toEqual(["Kept", "Also kept"]);
  });
});
