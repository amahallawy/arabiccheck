// Fills an extension page's text from _locales (spec FR-013). The page's language and
// direction come from the messages the browser picked, not from the UI language: a writer
// whose browser is in neither Arabic nor English gets the English messages, left to right.

export interface Messages {
  getMessage(name: string): string;
}

/** The parts of a Document this reads and writes, so tests can pass a plain object. */
export interface LocalizableDocument {
  readonly documentElement: { lang: string; dir: string };
  querySelectorAll(selectors: string): Iterable<{ getAttribute(name: string): string | null; textContent: string | null }>;
}

/** Sets the page's `lang` and `dir`, and each `[data-i18n]` element's text to that message. */
export function localize(document: LocalizableDocument, messages: Messages): void {
  document.documentElement.lang = messages.getMessage("lang") || "en";
  document.documentElement.dir = messages.getMessage("dir") === "rtl" ? "rtl" : "ltr";
  for (const element of document.querySelectorAll("[data-i18n]")) {
    const name = element.getAttribute("data-i18n") ?? "";
    const message = messages.getMessage(name);
    // A missing message keeps the page's own English text; test/scripts/locales.test.ts
    // fails on any page that names a message the locales don't have.
    if (message !== "") element.textContent = message;
  }
}
