import { describe, expect, it } from "vitest";
import { readWordList, type WordList } from "../src/spell.js";
import { COMMON_RANK, SWITCH_LEVELS, switchedWord } from "../src/switched.js";

/** A word list with each word on the given line (1-based); the other lines are empty. */
function at(lines: Record<string, number>, more: readonly string[] = []): WordList {
  const size = Math.max(...Object.values(lines));
  const vocab = Array.from({ length: size }, () => "");
  for (const [word, line] of Object.entries(lines)) vocab[line - 1] = word;
  return readWordList(vocab.join("\n"), new Uint8Array(size).fill(1), (word) => more.includes(word));
}

describe("switchedWord", () => {
  const words = at({ الطريق: 700, الطعام: 900, المدينة: 400, المدنية: 380, الرحلة: 2800, نعم: 60, معامل: 9000 });

  it("puts two switched neighbours back", () => {
    expect(switchedWord("الطيرق", words)).toEqual({ other: "الطريق", level: SWITCH_LEVELS.longCommon });
    expect(switchedWord("طيرق", at({ طريق: 700 }))).toEqual({ other: "طريق", level: SWITCH_LEVELS.common });
  });

  it("puts م back for ن, and ن for م", () => {
    expect(switchedWord("الطعان", words)?.other).toBe("الطعام");
    expect(switchedWord("معن", at({ معم: 50 }))?.other).toBe("معم");
    expect(switchedWord("امسان", at({ انسان: 50 }))?.other).toBe("انسان");
  });

  it("also restores the ة or the hamza that was left out of the word", () => {
    expect(switchedWord("الرلحه", words)?.other).toBe("الرحلة");
    expect(switchedWord("امكاننا", at({ أماكننا: 900 }))?.other).toBe("أماكننا");
  });

  it("prefers the word that needs no such change, then the more common one", () => {
    expect(switchedWord("كتباه", at({ كتابة: 5, كتابه: 90 }))?.other).toBe("كتابه");
    expect(switchedWord("لعمب", at({ لمعب: 50, لعبم: 20 }))?.other).toBe("لعبم");
  });

  it("leaves alone a word of the vocabulary, a short word, and one no switch explains", () => {
    expect(switchedWord("المدنية", words)).toBeUndefined();
    expect(switchedWord("نمع", words)).toBeUndefined();
    expect(switchedWord("الطررق", words)).toBeUndefined();
  });

  it("leaves alone a word that only lacks a hamza, ة or ى", () => {
    expect(switchedWord("الكبري", at({ الكبير: 300, الكبرى: 900 }))).toBeUndefined();
    expect(switchedWord("غايب", at({ غياب: 300, غائب: 900 }))).toBeUndefined();
    expect(switchedWord("اوثقه", at({ واثقه: 300, أوثقة: 900 }))).toBeUndefined();
    expect(switchedWord("الكبري", at({ الكبير: 300 }))?.other).toBe("الكبير");
  });

  it("asks more of a word that is rare or already known in another way, and leaves a short one alone when the other is rare", () => {
    const rare = COMMON_RANK + 1;
    expect(switchedWord("طيرق", at({ طريق: rare }))).toBeUndefined();
    expect(switchedWord("طيرق", at({ غيره: 1 }, ["طريق"]))).toBeUndefined();
    expect(switchedWord("الطيرق", at({ غيره: 1 }, ["الطريق"]))?.level).toBe(SWITCH_LEVELS.longRare);
    expect(switchedWord("الطيرق", at({ الطريق: rare }))?.level).toBe(SWITCH_LEVELS.longRare);
    expect(switchedWord("الطيرق", at({ الطريق: 700 }, ["الطيرق"]))?.level).toBe(SWITCH_LEVELS.known);
    expect(switchedWord("الطيرق", at({ الطريق: rare }, ["الطيرق"]))).toBeUndefined();
  });

  it("doesn't take the ن of a known verb for a م", () => {
    const verbs = at({ يعامل: 8000, معامل: 9000 });
    expect(switchedWord("نعامل", verbs)).toBeUndefined();
    expect(switchedWord("ونعامل", at({ يعامل: 8000, ومعامل: 9000 }))).toBeUndefined();
    expect(switchedWord("نعامل", at({ معامل: 9000 }))?.other).toBe("معامل");
  });

  it("never touches a feminine form of a known verb or noun", () => {
    const forms = at({ يقرر: 900, تقرير: 300, يصنع: 800, صانعي: 5000, يعمل: 100, تعلمية: 6000, ذهب: 90, ذهبيته: 9000, كتابك: 700, كتابيك: 60, يحدد: 500, حديد: 400 });
    for (const word of ["تقرري", "وتقرري", "اصنعي", "تعمليه", "ذهبتيه", "كتابكي", "حددي"]) expect(switchedWord(word, forms), word).toBeUndefined();
    const plurals = at({ معكم: 300, يجلب: 900, الجبن: 5000, بيوتهم: 800, كتبتم: 9003, يحلق: 9004, الحقن: 4000, يثير: 901, تأثيري: 9001, يعلم: 50, يعمل: 40, يعملن: 9002 });
    for (const word of ["معكن", "اجلبن", "بيوتهن", "كتبتن", "احلقن", "يعلمن", "أتثيري"]) expect(switchedWord(word, plurals), word).toBeUndefined();
    const duals = at({ يحمل: 300, حاملا: 5000 });
    expect(switchedWord("احملا", duals)).toBeUndefined();
    // Without the verb it is a slip like any other.
    expect(switchedWord("تقرري", at({ تقرير: 300 }))?.other).toBe("تقرير");
  });

  it("never suggests a word with ة or ى inside it", () => {
    expect(switchedWord("شجرتة", at({ شجرةت: 90 }))).toBeUndefined();
  });

  it("replaces another suggestion only with a word at least four times as common, and never one of the same letters", () => {
    const some = at({ الطريق: 700, الطبري: 2799, الطيري: 2800 });
    expect(switchedWord("الطيرق", some, "الطيري")?.other).toBe("الطريق");
    expect(switchedWord("الطيرق", some, "الطبري")).toBeUndefined();
    expect(switchedWord("الطيرق", some, "الطيرف")?.other).toBe("الطريق");
    expect(switchedWord("الطيرق", at({ غيره: 1 }, ["الطريق"]), "الطيري")).toBeUndefined();
    expect(switchedWord("الطيرق", at({ الطريق: 700, مدير: 900 }), "ومدير")?.other).toBe("الطريق");
    expect(switchedWord("الطيرق", some, "في الطريق")).toBeUndefined();
    // امه is أمه with its hamza left out, not أنه.
    expect(switchedWord("امه", at({ أنه: 280, أمه: 4300 }), "أمه")).toBeUndefined();
    expect(switchedWord("الطيرق", some, "الطريق")).toBeUndefined();
  });

  it("finds a common word with the نا of we that the list lacks (AgDR-0046)", () => {
    const common = at({ ضحك: 12_000, اكتشف: 2900, خاطر: 5000 });
    expect(switchedWord("ضحنكا", common)).toEqual({ other: "ضحكنا", level: SWITCH_LEVELS.longRare });
    expect(switchedWord("واكتشنفا", common)?.other).toBe("واكتشفنا");
    expect(switchedWord("ضحكنا", common)).toBeUndefined();
    expect(switchedWord("خارطات", common)).toBeUndefined();
    expect(switchedWord("ضحنكا", at({ ضحك: COMMON_RANK + 1 }))).toBeUndefined();
    expect(switchedWord("ضحنكا", common, "ضحكا")).toBeUndefined();
  });

  it("leaves alone a verb whose نا is us (AgDR-0046)", () => {
    const common = at({ يقع: 900, تلحق: 9000, يكتب: 2000, كتبت: 3000 });
    for (const word of ["يعقنا", "تلقحنا", "يكبتنا", "تكبتنا", "ويعقنا", "سيكبتنا"]) expect(switchedWord(word, common)).toBeUndefined();
  });

  it("leaves alone a rare word with a whole نا (AgDR-0046)", () => {
    const common = at({ سرب: 900, سلع: 2000, هرب: 3000, استقر: 4000 });
    for (const word of ["رسبنا", "سعلنا", "وهبرنا", "استرقنا"]) expect(switchedWord(word, common)).toBeUndefined();
  });

  it("leaves alone a word in اء with a pronoun (AgDR-0046)", () => {
    expect(switchedWord("أنبائهم", at({ أنباء: 4000, أبنائهم: 6000 }))).toBeUndefined();
  });
});
