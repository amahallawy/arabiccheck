// Accepting a suggestion: what is selected and typed, and how the read-back is judged (AgDR-0020, AgDR-0025).
import { describe, expect, it } from "vitest";
import { applyFix, plan, sameText, type ApplyTarget, type Fix } from "../src/content/apply.ts";

const NBSP = String.fromCharCode(0xa0);
const TEXT = "ذهبت الى المدرسه";
const FIX: Fix = { start: 5, end: 8, typed: "الى", replacement: "إلى" };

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
  it("selects, types, waits for the editor, then finds only the span changed", async () => {
    const field = fakeField(TEXT);
    expect(await applyFix(field, FIX)).toBe("done");
    expect(field.text).toBe("ذهبت إلى المدرسه");
    expect(field.calls).toEqual(["joined 8", "select 5-9", "insert إلى ", "watch", "settle"]);
  });

  it("selects the span alone when the space after it is past the end of an element, and asks only when a space follows", async () => {
    const field = fakeField(TEXT, { joined: false });
    expect(await applyFix(field, FIX)).toBe("done");
    expect(field.calls.slice(0, 3)).toEqual(["joined 8", "select 5-8", "insert إلى"]);
    const last = fakeField(TEXT);
    expect(await applyFix(last, { start: 9, end: 16, typed: "المدرسه", replacement: "المدرسة" })).toBe("done");
    expect(last.calls[0]).toBe("select 9-16");
  });

  it("is done when the editor swapped a space for a no-break space beside the fix", async () => {
    const field = fakeField(TEXT, { editor: (text) => text.replace("إلى ", `إلى${NBSP}`) });
    expect(await applyFix(field, FIX)).toBe("done");
  });

  it("changes nothing when the span no longer holds the typed text, or can't be selected", async () => {
    const moved = fakeField("ذهبت إلى المدرسه");
    expect(await applyFix(moved, FIX)).toBe("stale");
    expect(moved.calls).toEqual([]);
    const unselectable = fakeField(TEXT, { selectable: false });
    expect(await applyFix(unselectable, FIX)).toBe("stale");
    expect(unselectable.text).toBe(TEXT);
    expect(unselectable.calls).toEqual(["joined 8", "select 5-9"]);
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
    // Firefox in Gmail: the space after the word went too (AgDR-0020, Part A results).
    const field = fakeField(TEXT, { editor: (text) => text.replace("إلى ", "إلى") });
    expect(await applyFix(field, FIX)).toBe("changed");
    expect(field.text).toBe("ذهبت إلىالمدرسه");
    expect(field.calls.filter((call) => call.startsWith("insert"))).toHaveLength(1);
  });
});
