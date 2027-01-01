import { describe, expect, it } from "vitest";
import { iVerbFix } from "../src/i-verbs.js";
import { readWordList } from "../src/spell.js";

const vocab = (
  "يشغل يكتب ينم يهز يتدرب ينتقل ينتظر يستخدم يتخذ اتخذت يترك يطلع اطلعت يلحق يلمسها يشتري يبن يبنه يبقى يسمه يجتمع ينضم يهتم يضغط يشترى يبقي " +
  "يفتح افتحت يفتحها يصنع يذهبوا يتفقا يهتز يتبع اتبعت يتبعه يحمر يصفر ينجر يقتحم ينتظرني يتقى يتقي ييفان يعتقد يحتاج يستطيع يتصل اتصلت يخرجن يخرج يضرب يسكت يظن يعلن ينتهي يستدعي"
).split(" ");
const words = readWordList(vocab.join("\n"), new Uint8Array(vocab.length).fill(1), (word) => word === "يركض" || word === "يقم");
/** The fix for the last word of `text`. */
const fixed = (text: string) => {
  const [word, ...context] = text.split(" ").reverse();
  return iVerbFix(word!, context, words)?.replacement;
};

describe("iVerbFix", () => {
  it("adds the hamza where the word before rules out a command", () => {
    expect(iVerbFix("اشغل", ["أن"], words)).toEqual({ replacement: "أشغل", detail: "hamza", score: 16 });
    for (const [text, want] of [["ان اكتب", "أكتب"], ["لم انم", "أنم"], ["وانا اهز", "أهز"], ["وبدأت اتدرب", "أتدرب"], ["كنت اركض", "أركض"], ["أن اترك", "أترك"], ["ان المسها", "ألمسها"], ["ولا اضغط", "أضغط"], ["أن افتح", "أفتح"], ["أن افتحها", "أفتحها"]]) {
      expect(fixed(text!), text).toBe(want);
    }
  });

  it("leaves a command, and a word at the start, alone", () => {
    for (const text of ["لي اكتب", "ثم اشغل", "اكتب", "أن اذهبوا", "إليه أن اصنع", "اليهم ان اصنع", "إلى موسى أن اضرب", "له أن اسكت", "أمرهن أن اخرجن"]) expect(fixed(text), text).toBeUndefined();
  });

  it("leaves a past verb alone after أن and لا, but not after لم", () => {
    for (const verb of ["انتقل", "انتظر", "استخدم", "اجتمع", "اتخذ", "اطلع", "انضم", "اهتم", "اهتز", "اتبع", "اتبعه", "احمر", "اصفر", "انجر", "اقتحم"]) {
      for (const before of ["أن", "حتى", "لا", "فلا", "ولا"]) expect(fixed(`${before} ${verb}`), `${before} ${verb}`).toBeUndefined();
      expect(fixed(`لم ${verb}`), verb).toBe(`أ${verb.slice(1)}`);
    }
    expect(fixed("أن اتفقا")).toBeUndefined();
  });

  it("knows where only \"I\" can follow, whatever the verb looks like", () => {
    for (const [text, want] of [["لا اعتقد", "أعتقد"], ["ولا اعتقد", "أعتقد"], ["لا احتاج", "أحتاج"], ["أريد أن اشتري", "أشتري"], ["أريد أن انتظر", "أنتظر"], ["طلب مني ان اتصل", "أتصل"], ["يجب علي أن انتظر", "أنتظر"], ["يجب أن اعلن", "أعلن"]]) {
      expect(fixed(text!), text).toBe(want);
    }
    for (const text of ["ولا احتاج", "أن اعتقد", "بعد أن اتصل", "بعد أن انتظر", "قبل أن اتصل", "أخبرني علي أن اتصل", "قالت منى أن انتظر", "أريد أن اشترى"]) expect(fixed(text), text).toBeUndefined();
  });

  it("leaves a past verb typed with ي for ى, and a passive, alone", () => {
    for (const text of ["إلى أن انتهي", "إلى أن اشتري", "ولا اشتري", "لا انتهي", "أن استدعي", "بان اشتري"]) expect(fixed(text), text).toBeUndefined();
  });

  it("leaves someone else's verb after where I was alone", () => {
    expect(fixed("كنت انتظرني")).toBe("أنتظرني");
    expect(fixed("حيث كنت انتظرني")).toBeUndefined();
    expect(fixed("أين ما كنت انتظرني")).toBeUndefined();
    expect(fixed("ما كنت انتظر")).toBe("أنتظر");
    expect(fixed("حيث كنت اكتب")).toBe("أكتب");
    expect(fixed("سكنت اكتب")).toBeUndefined();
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
