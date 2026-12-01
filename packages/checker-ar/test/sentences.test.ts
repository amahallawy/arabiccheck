import { describe, expect, it } from "vitest";
import { sentences } from "../src/sentences.js";

const pieces = (text: string): string[] => sentences(text).map(({ start, end }) => text.slice(start, end));

describe("sentences", () => {
  it("ends a sentence after . ! ? ؟ or … and the space after it, which it keeps", () => {
    expect(pieces("ذهبت إلى المدرسة. هل أنت بخير؟ نعم! حقا? ربما… لا")).toEqual([
      "ذهبت إلى المدرسة. ",
      "هل أنت بخير؟ ",
      "نعم! ",
      "حقا? ",
      "ربما… ",
      "لا",
    ]);
  });

  it("covers the whole text, so offsets map straight back", () => {
    const text = "  أولا.  ثانيا!\n\nثالثا";
    const spans = sentences(text);
    expect(spans[0]?.start).toBe(0);
    expect(spans.at(-1)?.end).toBe(text.length);
    for (let i = 1; i < spans.length; i++) expect(spans[i]?.start).toBe(spans[i - 1]?.end);
  });

  it("ends one at a line break, with or without punctuation", () => {
    expect(pieces("سطر أول\nسطر ثان.\n\nسطر ثالث")).toEqual(["سطر أول\n", "سطر ثان.\n\n", "سطر ثالث"]);
  });

  it("keeps closing quotes and brackets with the sentence they close", () => {
    expect(pieces("قال «ذهبت.» ثم (عاد!) وانتهى")).toEqual(["قال «ذهبت.» ", "ثم (عاد!) ", "وانتهى"]);
  });

  it("doesn't end one inside a number or at a mark with no space after it", () => {
    expect(pieces("الثمن 3.5 دينار، والموقع example.com مفيد. انتهى")).toEqual([
      "الثمن 3.5 دينار، والموقع example.com مفيد. ",
      "انتهى",
    ]);
  });

  it("keeps a run of marks together: ؟! and ...", () => {
    expect(pieces("حقا؟! نعم... لا")).toEqual(["حقا؟! ", "نعم... ", "لا"]);
  });

  it("gives one sentence for a sentence, and none for no text", () => {
    expect(pieces("ذهبت إلى المدرسة في الصباح الباكر.")).toEqual(["ذهبت إلى المدرسة في الصباح الباكر."]);
    expect(sentences("")).toEqual([]);
  });
});
