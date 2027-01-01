import { describe, expect, it } from "vitest";
import { iVerbFix } from "../src/i-verbs.js";
import { readWordList } from "../src/spell.js";

const vocab = "يشغل يكتب ينم يهز يتدرب ينتقل ينتظر يستخدم يتخذ يترك يطلع يلحق يلمسها يشتري يبن يبنه يبقى يسمه يجتمع ينضم يهتم يضغط يشترى يبقي".split(" ");
const words = readWordList(vocab.join("\n"), new Uint8Array(vocab.length).fill(1), (word) => word === "يركض" || word === "يقم");
const fixed = (text: string) => {
  const [before, word] = text.split(" ");
  return iVerbFix(word!, before, words)?.replacement;
};

describe("iVerbFix", () => {
  it("adds the hamza where the word before rules out a command", () => {
    expect(iVerbFix("اشغل", "أن", words)).toEqual({ replacement: "أشغل", detail: "hamza", score: 16 });
    for (const [text, want] of [["ان اكتب", "أكتب"], ["لم انم", "أنم"], ["وانا اهز", "أهز"], ["وبدأت اتدرب", "أتدرب"], ["كنت اركض", "أركض"], ["أن اترك", "أترك"], ["ان المسها", "ألمسها"], ["ولا اضغط", "أضغط"]]) {
      expect(fixed(text!), text).toBe(want);
    }
  });

  it("leaves a command, and a word at the start, alone", () => {
    for (const text of ["لي اكتب", "ثم اشغل", "قالت اكتب"]) expect(fixed(text), text).toBeUndefined();
    expect(iVerbFix("اكتب", undefined, words)).toBeUndefined();
  });

  it("leaves a past verb alone after أن, but not after لم", () => {
    for (const verb of ["انتقل", "انتظر", "استخدم", "اجتمع", "اتخذ", "اطلع", "انضم", "اهتم"]) {
      expect(fixed(`أن ${verb}`), verb).toBeUndefined();
      expect(fixed(`لم ${verb}`), verb).toBe(`أ${verb.slice(1)}`);
    }
  });

  it("leaves nouns alone", () => {
    for (const text of ["أن الحق", "لا الحق", "أنا ابن", "أنا ابنه", "أن اسمه"]) expect(fixed(text), text).toBeUndefined();
  });

  it("puts ي for ى when the verb ends in ي", () => {
    expect(fixed("لا اشترى")).toBe("أشتري");
    expect(fixed("أن اشترى")).toBeUndefined();
    expect(fixed("ولا اشترى")).toBeUndefined();
    expect(fixed("لم ابقى")).toBe("أبقى");
  });

  it("needs a known verb, and for two letters a common one", () => {
    expect(fixed("لم اصلاح")).toBeUndefined();
    expect(fixed("لم اقم")).toBeUndefined();
    expect(fixed("أن انم")).toBeUndefined();
  });
});
