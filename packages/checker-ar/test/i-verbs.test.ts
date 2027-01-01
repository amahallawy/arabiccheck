import { describe, expect, it } from "vitest";
import { iVerbFix } from "../src/i-verbs.js";
import { readWordList } from "../src/spell.js";

const vocab = (
  "يشغل يكتب ينم يهز يتدرب ينتقل ينتظر يستخدم يتخذ اتخذت يترك يطلع اطلعت يلحق يلمسها يشتري يبن يبنه يبقى يسمه يجتمع ينضم يهتم يضغط يشترى يبقي " +
  "يفتح افتحت يفتحها يصنع يذهبوا يتفقا يهتز يتبع اتبعت يتبعه يحمر يصفر ينجر يقتحم ينتظرني يتقى يتقي ييفان"
).split(" ");
const words = readWordList(vocab.join("\n"), new Uint8Array(vocab.length).fill(1), (word) => word === "يركض" || word === "يقم");
/** The fix for the last word of `text`. */
const fixed = (text: string) => {
  const [word, before, earlier] = text.split(" ").reverse();
  return iVerbFix(word!, before, earlier, words)?.replacement;
};

describe("iVerbFix", () => {
  it("adds the hamza where the word before rules out a command", () => {
    expect(iVerbFix("اشغل", "أن", undefined, words)).toEqual({ replacement: "أشغل", detail: "hamza", score: 16 });
    for (const [text, want] of [["ان اكتب", "أكتب"], ["لم انم", "أنم"], ["وانا اهز", "أهز"], ["وبدأت اتدرب", "أتدرب"], ["كنت اركض", "أركض"], ["أن اترك", "أترك"], ["ان المسها", "ألمسها"], ["ولا اضغط", "أضغط"], ["أن افتح", "أفتح"], ["أن افتحها", "أفتحها"]]) {
      expect(fixed(text!), text).toBe(want);
    }
  });

  it("leaves a command, and a word at the start, alone", () => {
    for (const text of ["لي اكتب", "ثم اشغل", "اكتب", "أن اذهبوا", "إليه أن اصنع", "اليهم ان اصنع"]) expect(fixed(text), text).toBeUndefined();
  });

  it("leaves a past verb alone after أن and لا, but not after لم", () => {
    for (const verb of ["انتقل", "انتظر", "استخدم", "اجتمع", "اتخذ", "اطلع", "انضم", "اهتم", "اهتز", "اتبع", "اتبعه", "احمر", "اصفر", "انجر", "اقتحم"]) {
      for (const before of ["أن", "حتى", "لا", "فلا", "ولا"]) expect(fixed(`${before} ${verb}`), `${before} ${verb}`).toBeUndefined();
      expect(fixed(`لم ${verb}`), verb).toBe(`أ${verb.slice(1)}`);
    }
    expect(fixed("أن اتفقا")).toBeUndefined();
  });

  it("leaves someone else's verb after where I was alone", () => {
    expect(fixed("كنت انتظرني")).toBe("أنتظرني");
    expect(fixed("حيث كنت انتظرني")).toBeUndefined();
    expect(fixed("حيث كنت اكتب")).toBe("أكتب");
  });

  it("leaves nouns and names alone", () => {
    for (const text of ["أن الحق", "لا الحق", "أنا ابن", "أنا ابنه", "أن اسمه", "لم ايفان"]) expect(fixed(text), text).toBeUndefined();
  });

  it("puts ي for ى when the verb ends in ي and only the present can follow", () => {
    expect(fixed("لم اشترى")).toBe("أشتري");
    expect(fixed("لم ابقى")).toBe("أبقى");
    expect(fixed("أنا اتقى")).toBe("أتقى");
    for (const text of ["أن اشترى", "لا اشترى", "ولا اشترى"]) expect(fixed(text), text).toBeUndefined();
  });

  it("needs a known verb, and for two letters a common one", () => {
    for (const text of ["لم اصلاح", "لم اقم", "أن انم"]) expect(fixed(text), text).toBeUndefined();
  });
});
