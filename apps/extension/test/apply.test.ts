// Accepting a suggestion: what is selected and typed, and how the read-back is judged (AgDR-0020, AgDR-0025).
import { describe, expect, it } from "vitest";
import { applyFix, narrow, plan, sameText, type ApplyTarget, type Fix } from "../src/content/apply.ts";

const NBSP = String.fromCharCode(0xa0);
const TEXT = "ذهبت الى المدرسه";
const FIX: Fix = { start: 5, end: 8, typed: "الى", replacement: "إلى" };
/** A fix whose differing part ends where the span does, before a space. */
const SPACED = "ذهبت الى المدرسه في";
const LAST: Fix = { start: 9, end: 16, typed: "المدرسه", replacement: "المدرسة" };

interface Fake extends ApplyTarget {
  text: string;
  readonly calls: string[];
}

/** A text box that does what insertText does, then lets `editor` change the text while it settles. */
function fakeField(text: string, options: { editor?: (text: string) => string; typing?: number; selectable?: boolean; joined?: boolean } = {}): Fake {
  let selection = { start: 0, end: 0 };
  let typed = 0;
  const field: Fake = {
    text,
    calls: [],
    read: () => field.text,
    joined(end) {
      field.calls.push(`joined ${end}`);
      return options.joined ?? true;
    },
    select(start, end) {
      field.calls.push(`select ${start}-${end}`);
      selection = { start, end };
      return options.selectable ?? true;
    },
    caret(at) {
      field.calls.push(`caret ${at}`);
    },
    insert(inserted) {
      field.calls.push(`insert ${inserted}`);
      field.text = field.text.slice(0, selection.start) + inserted + field.text.slice(selection.end);
    },
    watch() {
      field.calls.push("watch");
      typed = 0;
      return () => typed;
    },
    async settle() {
      field.calls.push("settle");
      typed += options.typing ?? 0;
      if (options.editor !== undefined) field.text = options.editor(field.text);
    },
  };
  return field;
}

describe("narrow", () => {
  const at = (typed: string, replacement: string): Fix => narrow({ start: 10, end: 10 + typed.length, typed, replacement });

  it("leaves out what typed and replacement share at the start and the end", () => {
    expect(at("الى", "إلى")).toEqual({ start: 10, end: 11, typed: "ا", replacement: "إ" });
    expect(at("المدرسه", "المدرسة")).toEqual({ start: 16, end: 17, typed: "ه", replacement: "ة" });
    expect(at("teh", "the")).toEqual({ start: 11, end: 13, typed: "eh", replacement: "he" });
  });

  it("keeps the whole span when the first and last characters both differ", () => {
    expect(at("الي", "إلى")).toEqual({ start: 10, end: 13, typed: "الي", replacement: "إلى" });
  });

  it("deletes or inserts in place when one side is empty", () => {
    expect(at("مدرسسة", "مدرسة")).toEqual({ start: 14, end: 15, typed: "س", replacement: "" });
    expect(at("مدرة", "مدرسة")).toEqual({ start: 13, end: 13, typed: "", replacement: "س" });
  });

  it("never splits a letter from its diacritics, nor a surrogate pair", () => {
    expect(at("مدرسهٌ", "مدرسةٌ")).toEqual({ start: 14, end: 16, typed: "هٌ", replacement: "ةٌ" });
    expect(at("كَب", "كُب")).toEqual({ start: 10, end: 12, typed: "كَ", replacement: "كُ" });
    expect(at("a\u{1F600}b", "a\u{1F603}b")).toEqual({ start: 11, end: 13, typed: "\u{1F600}", replacement: "\u{1F603}" });
  });

  it("returns a fix that changes nothing as it is", () => {
    const same: Fix = { start: 0, end: 3, typed: "abc", replacement: "abc" };
    expect(narrow(same)).toBe(same);
  });
});

describe("plan", () => {
  it("selects the span alone at the end of the text or before a letter or punctuation", () => {
    expect(plan(TEXT, { start: 9, end: 16, typed: "المدرسه", replacement: "المدرسة" })).toEqual({ start: 9, end: 16, insert: "المدرسة" });
    expect(plan("الى،", { start: 0, end: 3, typed: "الى", replacement: "إلى" })).toEqual({ start: 0, end: 3, insert: "إلى" });
  });

  it("takes a space or no-break space after the span and types that same character again", () => {
    expect(plan(TEXT, FIX)).toEqual({ start: 5, end: 9, insert: "إلى " });
    expect(plan(`ذهبت الى${NBSP}المدرسه`, FIX)).toEqual({ start: 5, end: 9, insert: `إلى${NBSP}` });
  });

  it("leaves the space alone when an element ends between it and the span", () => {
    expect(plan(TEXT, FIX, false)).toEqual({ start: 5, end: 8, insert: "إلى" });
  });
});

describe("sameText", () => {
  it("counts a space and a no-break space as one character, and nothing else", () => {
    expect(sameText(`a b${NBSP}c`, `a${NBSP}b c`)).toBe(true);
    expect(sameText("a b", "a  b")).toBe(false);
    expect(sameText("a b", "a-b")).toBe(false);
    expect(sameText("ab", "ba")).toBe(false);
  });
});

describe("applyFix", () => {
  it("selects only the part that differs, types it, waits for the editor, then finds only the span changed", async () => {
    const field = fakeField(TEXT);
    expect(await applyFix(field, FIX)).toBe("done");
    expect(field.text).toBe("ذهبت إلى المدرسه");
    // The caret then goes after the whole replacement, not after the part typed.
    expect(field.calls).toEqual(["select 5-6", "insert إ", "watch", "settle", "caret 8"]);
  });

  it("leaves the caret where typing left it when the part ends where the span does, or the fix failed", async () => {
    const whole = fakeField("ذهبت الي المدرسه");
    expect(await applyFix(whole, { start: 5, end: 8, typed: "الي", replacement: "إلى" })).toBe("done");
    expect(whole.calls.some((call) => call.startsWith("caret"))).toBe(false);
    const reverted = fakeField(TEXT, { editor: () => TEXT });
    expect(await applyFix(reverted, FIX)).toBe("reverted");
    expect(reverted.calls.some((call) => call.startsWith("caret"))).toBe(false);
  });

  it("takes the space after the part when it ends where the span does and the space joins it", async () => {
    const field = fakeField(SPACED);
    expect(await applyFix(field, LAST)).toBe("done");
    expect(field.text).toBe("ذهبت الى المدرسة في");
    expect(field.calls).toEqual(["joined 16", "select 15-17", "insert ة ", "watch", "settle"]);
  });

  it("selects the part alone when the space after it is past the end of an element, and asks only when a space follows", async () => {
    const field = fakeField(SPACED, { joined: false });
    expect(await applyFix(field, LAST)).toBe("done");
    expect(field.calls.slice(0, 3)).toEqual(["joined 16", "select 15-16", "insert ة"]);
    const last = fakeField(TEXT);
    expect(await applyFix(last, LAST)).toBe("done");
    expect(last.calls[0]).toBe("select 15-16");
  });

  it("is done when the editor swapped a space for a no-break space beside the fix", async () => {
    const field = fakeField(SPACED, { editor: (text) => text.replace("ة ", `ة${NBSP}`) });
    expect(await applyFix(field, LAST)).toBe("done");
  });

  it("changes nothing when the span no longer holds the typed text, or can't be selected", async () => {
    const moved = fakeField("ذهبت إلى المدرسه");
    expect(await applyFix(moved, FIX)).toBe("stale");
    expect(moved.calls).toEqual([]);
    const unselectable = fakeField(TEXT, { selectable: false });
    expect(await applyFix(unselectable, FIX)).toBe("stale");
    expect(unselectable.text).toBe(TEXT);
    expect(unselectable.calls).toEqual(["select 5-6"]);
  });

  it("does nothing more when the writer typed while the editor settled", async () => {
    const field = fakeField(TEXT, { typing: 1, editor: (text) => `${text}!` });
    expect(await applyFix(field, FIX)).toBe("typed");
  });

  it("says when the editor put the text back as it was", async () => {
    const field = fakeField(TEXT, { editor: () => TEXT });
    expect(await applyFix(field, FIX)).toBe("reverted");
  });

  it("says when the editor changed more than the span, and undoes nothing itself", async () => {
    // Firefox: the space after a word whose element's whole text was replaced went too (AgDR-0025, Part E results).
    const field = fakeField(SPACED, { editor: (text) => text.replace("المدرسة ", "المدرسة") });
    expect(await applyFix(field, LAST)).toBe("changed");
    expect(field.text).toBe("ذهبت الى المدرسةفي");
    expect(field.calls.filter((call) => call.startsWith("insert"))).toHaveLength(1);
  });
});
