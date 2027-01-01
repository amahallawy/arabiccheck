import { describe, expect, it } from "vitest";
import { readWordList } from "../src/spell.js";
import { theyVerbCandidates, theyVerbFix } from "../src/they-verbs.js";
import { chooseVariant, THEY_LEAD } from "../src/variants.js";

const vocab = [
  ..."كانوا وكانوا جلسوا جلست يكتب يكتبوا يكتبون يجدوا قالوا قالت لعبوا لعبت لاعبوا لاعبت لاعبون اجعلوا يجعل تزوجوا تزوجت تعاون تعاونوا تعاونت جوشوا ساموا سامت ادعوا يدع أدعو يدعو يدعوا يصح يصبو نصبوا نصبت نشروا نشرت طالبوا طالبت الطالب شاهدوا شاهدت قلبه قلبوا قلبت لكانوا لكانت".split(" "),
  ...Array.from({ length: 40 }, () => "حشو"),
  "كانو",
  "وكانو",
];
const larger = new Set("صفقوا صفقت اعتذروا اعتذرت لعبون لعبو مصنعوا مصنعت مصنعون يصحوا عملاقوا أوكيناوا".split(" "));
const words = readWordList(vocab.join("\n"), new Uint8Array(vocab.length).fill(1), (word) => larger.has(word));
const fixed = (word: string) => theyVerbFix(word, words)?.replacement;

describe("theyVerbFix", () => {
  it("adds the final ا to a verb about them", () => {
    expect(theyVerbFix("جلسو", words)).toEqual({ replacement: "جلسوا", detail: "alif_fariqa", score: 16 });
    for (const word of ["صفقو", "قالو", "لعبو", "يكتبو", "يجدو", "اجعلو", "تزوجو", "تعاونو", "نشرو", "شاهدو", "فاعتذرو"]) expect(fixed(word), word).toBe(`${word}ا`);
  });

  it("leaves plural nouns, other verbs and names alone", () => {
    for (const word of ["لاعبو", "مصنعو", "طالبو", "قلبو", "لكانو", "يدعو", "يصحو", "نصبو", "ادعو", "سامو", "جوشو", "أوكيناو", "عملاقو", "كانو", "فمجهولو", "هو", "كتب"]) {
      expect(fixed(word), word).toBeUndefined();
    }
  });
});

describe("theyVerbCandidates", () => {
  it("asks the sentence about كانو, which is also a city", () => {
    const ask = (text: string) => {
      const [before, word, after] = text.split(" ").map((w) => (w === "-" ? undefined : w));
      return theyVerbCandidates(word!, before, after, words);
    };
    const asked = ask("لأنهم كانو متعبين");
    expect(asked).toEqual([{ word: "كانوا", detail: "alif_fariqa", rank: 1, seen: 0 }]);
    for (const text of ["- كانو يلعبون", "إذا كانو موجودين", "الذين كانو -"]) expect(ask(text), text).toEqual(asked);
    expect(ask("جلسوا وكانو يلعبون").map((c) => c.word)).toEqual(["وكانوا"]);
    expect(ask("لاغوس وكانو يتحدثون")).toEqual([]);
    for (const text of ["- كانو مدينة", "- كانو -", "أهالي كانو يتحدثون", "زاروا كانو يعرفون", "يقصدون كانو يبيعون", "لو كانو أقرب", "مطار كانو -", "هم يدعو -", "هم جلسو -", "هم قالت -"]) {
      expect(ask(text), text).toEqual([]);
    }
    expect(chooseVariant(asked, { typed: 0, scores: [THEY_LEAD] })?.replacement).toBe("كانوا");
    expect(chooseVariant(asked, { typed: 0, scores: [THEY_LEAD - 0.1] })).toBeUndefined();
  });
});
