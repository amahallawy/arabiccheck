// The options page's word list (AgDR-0027).
import { describe, expect, it } from "vitest";
import { candidate, shownWords } from "../src/options/options-model.ts";
import { MAX_WORD_LENGTH, MAX_WORDS } from "../src/shared/settings.ts";

describe("candidate", () => {
  it("takes a new word as typed, without the spaces around it", () => {
    expect(candidate(["teh"], "  الى ")).toEqual({ word: "الى" });
  });

  it("says nothing for an empty field", () => {
    expect(candidate([], "   ")).toBeUndefined();
  });

  it("says why a word can't be added", () => {
    expect(candidate([], "x".repeat(MAX_WORD_LENGTH + 1))).toEqual({ problem: "optionsTooLong" });
    expect(candidate([], "a\u0007b")).toEqual({ problem: "optionsNotAWord" });
    expect(candidate(["الى"], "الى")).toEqual({ problem: "optionsListed" });
    expect(candidate(Array.from({ length: MAX_WORDS }, (_, i) => `w${i}`), "new")).toEqual({ problem: "optionsFull" });
  });
});

describe("shownWords", () => {
  it("shows the newest word first, leaving the stored list as it is", () => {
    const words = ["a", "b", "c"];
    expect(shownWords(words)).toEqual(["c", "b", "a"]);
    expect(words).toEqual(["a", "b", "c"]);
  });
});
