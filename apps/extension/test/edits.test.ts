// Edits between two texts, suggestions moved through them, and long text's paragraphs (AgDR-0024).
import { describe, expect, it } from "vitest";
import { diff, follow, shift, type Edit } from "../src/content/edits.ts";
import { LONG_TEXT, paragraphAt, paragraphs } from "../src/content/paragraphs.ts";

/** A suggestion-like item over `word` in `text`. */
function over(text: string, word: string): { start: number; end: number; typed: string } {
  const start = text.indexOf(word);
  return { start, end: start + word.length, typed: word };
}

/** Applies a typed change to `before` and moves `items` through it, as the content script does. */
function edit(before: string, after: string, items: { start: number; end: number; typed: string }[]): { start: number; end: number; typed: string }[] {
  const found = diff(before, after);
  if (found === undefined) return items;
  return shift(items, found, after);
}

describe("diff", () => {
  it("takes the caret as the hint where text reads as more than one edit", () => {
    // "الى " typed before "المدرسه": without the caret, the common start runs into the word, since both begin "ال".
    expect(diff("ذهبت المدرسه", "ذهبت الى المدرسه")).toEqual({ start: 7, removed: 0, inserted: 4 });
    expect(diff("ذهبت المدرسه", "ذهبت الى المدرسه", 9)).toEqual({ start: 5, removed: 0, inserted: 4 });
    // Backspace after "aa" in "aaa": the caret says which "a" went.
    expect(diff("aaa b", "aa b", 1)).toEqual({ start: 1, removed: 1, inserted: 0 });
    // Typing over a selection; a caret outside the text is no hint.
    expect(diff("I got a letter form the bank", "I got a letter from the bank", 19)).toEqual({ start: 16, removed: 3, inserted: 3 });
    expect(diff("abc", "abXc", 99)).toEqual({ start: 2, removed: 0, inserted: 1 });
    expect(diff("abc", "abXc", -1)).toEqual({ start: 2, removed: 0, inserted: 1 });
  });

  it("finds one insertion, deletion or replacement from the common start and end", () => {
    expect(diff("I got a letter", "I a letter")).toEqual({ start: 2, removed: 4, inserted: 0 });
    expect(diff("form the bank", "from the bank")).toEqual({ start: 1, removed: 2, inserted: 2 });
    expect(diff("same", "same")).toBeUndefined();
    expect(diff("", "abc")).toEqual({ start: 0, removed: 0, inserted: 3 });
    expect(diff("abc", "")).toEqual({ start: 0, removed: 3, inserted: 0 });
  });

  it("never lets the common end overlap the common start", () => {
    expect(diff("aa", "aaa")).toEqual({ start: 2, removed: 0, inserted: 1 });
    expect(diff("aaa", "aa")).toEqual({ start: 2, removed: 1, inserted: 0 });
  });
});

describe("shift", () => {
  const before = "ذهبت الى المدرسه في الرياظ";
  const items = [over(before, "الى"), over(before, "المدرسه"), over(before, "الرياظ")];

  it("moves the suggestions after an edit typed before them, and keeps those before it", () => {
    const after = "ذهبت مع اخي الى المدرسه في الرياظ";
    const moved = edit(before, after, items);
    expect(moved.map((s) => after.slice(s.start, s.end))).toEqual(["الى", "المدرسه", "الرياظ"]);
    const late = edit(before, `${before} اليوم`, items);
    expect(late).toEqual(items);
  });

  it("drops a suggestion an edit lands inside, and only that one", () => {
    const after = "ذهبت الى المدرسة في الرياظ";
    const moved = edit(before, after, items);
    expect(moved.map((s) => s.typed)).toEqual(["الى", "الرياظ"]);
    expect(moved.map((s) => after.slice(s.start, s.end))).toEqual(["الى", "الرياظ"]);
  });

  it("keeps a word's suggestion when a space or punctuation is typed beside it, and drops it when a letter is", () => {
    const text = "I got a letter form the bank";
    const form = [over(text, "form")];
    expect(edit(text, "I got a letter form, the bank", form)).toEqual(form);
    expect(edit(text, "I got a letter forms the bank", form)).toEqual([]);
    expect(edit(text, "I got a letter xform the bank", form)).toEqual([]);
    expect(edit(text, "I got a letter  form the bank", form)).toEqual([{ ...form[0], start: 16, end: 20 }]);
    // An Arabic diacritic is part of the word: typing one onto it changes the word.
    const arabic = [over(before, "الى")];
    expect(edit(before, before.replace("الى", "الىً"), arabic)).toEqual([]);
  });

  it("drops what a deletion removes or joins, and moves what follows", () => {
    const text = "form the bank";
    const items2 = [over(text, "form"), over(text, "bank")];
    // Deleting the space joins "form" and "the": "form" changes, "bank" moves.
    const after = "formthe bank";
    expect(edit(text, after, items2).map((s) => after.slice(s.start, s.end))).toEqual(["bank"]);
  });
});

describe("follow", () => {
  const range = { start: 10, end: 20 };
  const at = (start: number, removed: number, inserted: number): Edit => ({ start, removed, inserted });

  it("moves a range through edits before it and keeps it for edits after it", () => {
    expect(follow(range, at(2, 0, 3))).toEqual({ start: 13, end: 23 });
    expect(follow(range, at(5, 5, 0))).toEqual({ start: 5, end: 15 });
    expect(follow(range, at(20, 0, 4))).toEqual(range);
    expect(follow(range, at(25, 2, 0))).toEqual(range);
  });

  it("stretches or shrinks a range for edits inside or across it", () => {
    expect(follow(range, at(12, 0, 5))).toEqual({ start: 10, end: 25 });
    expect(follow(range, at(10, 0, 2))).toEqual({ start: 10, end: 22 });
    expect(follow(range, at(15, 3, 0))).toEqual({ start: 10, end: 17 });
    expect(follow(range, at(8, 4, 1))).toEqual({ start: 8, end: 17 });
    expect(follow({ start: 4, end: 4 }, at(4, 0, 2))).toEqual({ start: 4, end: 6 });
  });
});

describe("paragraphs", () => {
  it("splits on line breaks and leaves out blank lines", () => {
    const text = "ذهبت الى المدرسه\n\n  \nI got a letter form the bank\nlast";
    expect(paragraphs(text).map((p) => text.slice(p.start, p.end))).toEqual(["ذهبت الى المدرسه", "I got a letter form the bank", "last"]);
    expect(paragraphs("")).toEqual([]);
    expect(paragraphs("one")).toEqual([{ start: 0, end: 3 }]);
    expect(paragraphs("a\n")).toEqual([{ start: 0, end: 1 }]);
  });

  it("finds the paragraph at an offset, else the next one, else the last", () => {
    const list = paragraphs("ab\n\ncd\nef");
    expect(paragraphAt(list, 0)).toEqual({ start: 0, end: 2 });
    expect(paragraphAt(list, 2)).toEqual({ start: 0, end: 2 });
    expect(paragraphAt(list, 3)).toEqual({ start: 4, end: 6 });
    expect(paragraphAt(list, 99)).toEqual({ start: 7, end: 9 });
    expect(paragraphAt([], 0)).toBeUndefined();
  });

  it("checks a field whole up to 2,000 characters", () => {
    expect(LONG_TEXT).toBe(2000);
  });
});
