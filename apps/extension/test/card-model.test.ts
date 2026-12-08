// What the card shows and where, without the DOM (AgDR-0025).
import { describe, expect, it } from "vitest";
import { cardContent, failureText, follow, GAP, MARGIN, pick, place, uiLanguage } from "../src/content/card-model.ts";
import type { Suggestion } from "../src/content/field-checks.ts";

const s = (start: number, typed: string, replacement: string, extra: Partial<Suggestion> = {}): Suggestion => ({
  start,
  end: start + typed.length,
  typed,
  replacement,
  lang: "ar",
  kind: "spelling",
  score: 1,
  scoreKind: "rank",
  checker: "test@0",
  ...extra,
});

/** Messages as the browser gives them: each name's English text, "" for one it doesn't have. */
const english: Record<string, string> = {
  lang: "en",
  dir: "ltr",
  cardTitle: "Suggestion",
  cardAccept: "Accept",
  cardIgnore: "Ignore",
  cardAlwaysIgnore: "Always ignore",
  cardClose: "Close",
  cardSpelling: "Spelling",
  cardRealWord: "Word that may not fit here",
  cardDetailHamza: "Hamza",
  cardDetailTypo: "Typo",
  cardReverted: "Couldn't apply this here.",
  cardChanged: "The editor changed more than this word.",
};
const arabic: Record<string, string> = { ...english, lang: "ar", dir: "rtl", cardAccept: "قبول", cardSpelling: "إملاء", cardDetailHamza: "الهمزة" };
const messages = (table: Record<string, string>) => ({ getMessage: (name: string): string => table[name] ?? "" });

// "ذهبت الى المدرسه في الرياظ"
const SHOWN = [s(5, "الى", "إلى"), s(9, "المدرسه", "المدرسة"), s(20, "الرياظ", "الرياض")];

describe("pick", () => {
  it("opens the suggestion at the caret, either edge included", () => {
    expect(pick(SHOWN, 10)?.typed).toBe("المدرسه");
    expect(pick(SHOWN, 5)?.typed).toBe("الى");
    expect(pick(SHOWN, 8)?.typed).toBe("الى");
  });

  it("else the next one after the caret, else the first", () => {
    expect(pick(SHOWN, 18)?.typed).toBe("الرياظ");
    expect(pick(SHOWN, 0)?.typed).toBe("الى");
    expect(pick(SHOWN, 30)?.typed).toBe("الى");
    expect(pick(SHOWN, undefined)?.typed).toBe("الى");
    expect(pick([], 3)).toBeUndefined();
  });
});

describe("follow", () => {
  it("finds the same suggestion after an edit moved it, the nearest when the word is there twice", () => {
    const twice = [s(5, "الى", "إلى"), s(18, "الى", "إلى")];
    expect(follow(twice, s(16, "الى", "إلى"))?.start).toBe(18);
    expect(follow(twice, s(4, "الى", "إلى"))?.start).toBe(5);
  });

  it("loses it when the words, kind or language differ", () => {
    const previous = s(5, "الى", "إلى");
    expect(follow([s(5, "الى", "الي")], previous)).toBeUndefined();
    expect(follow([s(5, "الى", "إلى", { kind: "real-word" })], previous)).toBeUndefined();
    expect(follow([s(5, "الى", "إلى", { lang: "en" })], previous)).toBeUndefined();
    expect(follow([], previous)).toBeUndefined();
  });
});

describe("cardContent", () => {
  it("follows the suggestion's direction, and gives the labels the UI language's", () => {
    const card = cardContent(s(5, "الى", "إلى", { detail: "hamza" }), messages(english));
    expect(card).toMatchObject({ lang: "ar", dir: "rtl", arrow: "←", ui: { lang: "en", dir: "ltr" }, typed: "الى", replacement: "إلى" });
    expect(card.kind).toEqual(["Spelling", "Hamza"]);
    expect([card.title, card.accept, card.ignore, card.always, card.close]).toEqual(["Suggestion", "Accept", "Ignore", "Always ignore", "Close"]);

    const englishInArabic = cardContent(s(0, "form", "from", { lang: "en", kind: "real-word" }), messages(arabic));
    expect(englishInArabic).toMatchObject({ lang: "en", dir: "ltr", arrow: "→", ui: { lang: "ar", dir: "rtl" }, accept: "قبول" });
    expect(englishInArabic.kind).toEqual(["Word that may not fit here"]);
  });

  it("names the Arabic edit kinds it knows, typos for dots and keyboard slips, and nothing for others", () => {
    const kinds = (detail: string): readonly string[] => cardContent(s(0, "x", "y", { detail }), messages(english)).kind;
    expect(kinds("dots")).toEqual(["Spelling", "Typo"]);
    expect(kinds("keyboard")).toEqual(["Spelling", "Typo"]);
    expect(kinds("something-new")).toEqual(["Spelling"]);
    // A label the locale lacks is left out rather than shown empty.
    expect(kinds("taa_marbuta")).toEqual(["Spelling"]);
  });

  it("falls back to English, left to right, without a language", () => {
    expect(uiLanguage(messages({}))).toEqual({ lang: "en", dir: "ltr" });
  });
});

describe("failureText", () => {
  it("says what went wrong for a reverted or changed field, and nothing otherwise", () => {
    expect(failureText("reverted", messages(english))).toBe("Couldn't apply this here.");
    expect(failureText("changed", messages(english))).toBe("The editor changed more than this word.");
    for (const outcome of ["done", "stale", "typed"] as const) expect(failureText(outcome, messages(english))).toBeUndefined();
  });
});

describe("place", () => {
  const view = { width: 800, height: 600 };
  const size = { width: 200, height: 100 };
  const anchor = { left: 300, top: 100, right: 400, bottom: 120 };

  it("goes under the anchor, on its start edge", () => {
    expect(place(anchor, size, view, "ltr")).toEqual({ left: 300, top: 120 + GAP });
    expect(place(anchor, size, view, "rtl")).toEqual({ left: 200, top: 120 + GAP });
  });

  it("goes above when there's no room below but there is above", () => {
    const low = { left: 300, top: 520, right: 400, bottom: 540 };
    expect(place(low, size, view, "ltr").top).toBe(520 - GAP - 100);
    const tall = { left: 300, top: 50, right: 400, bottom: 540 };
    expect(place(tall, size, view, "ltr").top).toBe(600 - 100 - MARGIN);
  });

  it("stays inside the window", () => {
    expect(place({ left: 750, top: 0, right: 790, bottom: 20 }, size, view, "ltr").left).toBe(800 - 200 - MARGIN);
    expect(place({ left: 0, top: 0, right: 50, bottom: 20 }, size, view, "rtl").left).toBe(MARGIN);
  });
});
