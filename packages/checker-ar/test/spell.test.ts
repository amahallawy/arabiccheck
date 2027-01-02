import { describe, expect, it } from "vitest";
import {
  CONTEXT_MIN_LENGTH,
  contextCandidates,
  MAX_RANK,
  MAX_RARE_RANK,
  MAX_SCORE,
  MIN_RANK_RATIO,
  RARE_MIN_LENGTH,
  readWordList,
  spell,
  TWO_EDIT_MAX_LENGTH,
  TWO_EDIT_MIN_LENGTH,
  WEAK_READING_RATIO,
  type WordList,
} from "../src/spell.js";

/** A word list from words in rank order (the first is the most frequent), all valid. */
function list(...words: string[]): WordList {
  return readWordList(words.join("\n"), new Uint8Array(words.length).fill(1));
}

/** A word list with each word on the given line (1-based); the other lines are empty. */
function at(lines: Record<string, number>): WordList {
  const size = Math.max(...Object.values(lines));
  const vocab = Array.from({ length: size }, () => "");
  for (const [word, line] of Object.entries(lines)) vocab[line - 1] = word;
  return readWordList(vocab.join("\n"), new Uint8Array(size).fill(1));
}

describe("readWordList", () => {
  const vocab = ["<pad>", "<unk:ل-ة>", "!", "من", "في", "الى", "كتاب"].join("\n");
  const valid = Uint8Array.from([0, 0, 0, 1, 1, 0, 1]);
  const words = readWordList(vocab, valid);

  it("keeps the valid Arabic words, ranked by line number", () => {
    expect(words.rank("من")).toBe(4);
    expect(words.rank("كتاب")).toBe(7);
  });

  it("leaves out special tokens, punctuation and known misspellings", () => {
    expect(words.rank("<pad>")).toBeUndefined();
    expect(words.rank("!")).toBeUndefined();
    expect(words.rank("الى")).toBeUndefined();
  });

  it("still knows every vocabulary entry, so the model's words are left to the model", () => {
    expect(words.inVocabulary("الى")).toBe(true);
    expect(words.inVocabulary("كتاب")).toBe(true);
    expect(words.inVocabulary("كتابي")).toBe(false);
    expect(spell("الى", words)).toBeUndefined();
  });

  it("reads Windows line endings", () => {
    expect(readWordList("من\r\nفي\r\n", Uint8Array.from([1, 1])).rank("في")).toBe(2);
  });

  it("refuses a valid table of another length", () => {
    expect(() => readWordList("من\nفي", Uint8Array.from([1]))).toThrow(/valid\.u8 has 1 entries but vocab\.txt has 2 words/);
  });

  it("gives every vocabulary entry the model's id, its 0-based line (#27)", () => {
    expect(words.id("<pad>")).toBe(0);
    expect(words.id("<unk:ل-ة>")).toBe(1);
    expect(words.id("الى")).toBe(5);
    expect(words.id("كتاب")).toBe(6);
    expect(words.id("كتابي")).toBeUndefined();
    expect(readWordList("من\nفي\nمن", Uint8Array.from([1, 1, 1])).id("من")).toBe(2); // the last copy, as tinyfix-ar keeps it
  });

  it("ranks a repeated entry by its first valid line", () => {
    expect(readWordList("من\nفي\nمن\nمن", Uint8Array.from([0, 1, 1, 1])).rank("من")).toBe(3);
  });

  it("finds whole entries only: no part of one, no two at once, and no empty line", () => {
    const some = readWordList("كتاب\n\nقلم", new Uint8Array(3).fill(1));
    for (const word of ["كتا", "تاب", "كتابا", "كتاب\n", "\nقلم", ""]) expect(some.id(word)).toBeUndefined();
    expect(some.rank("قلم")).toBe(3);
    expect(readWordList("", new Uint8Array(0)).id("قلم")).toBeUndefined();
  });

  it("finds every entry of a long list at its own line", () => {
    const letters = "ابتثجحخدذرزسشصض";
    const long = [...letters].flatMap((a) => [...letters].flatMap((b) => [...letters].map((c) => a + b + c)));
    const all = readWordList(long.join("\n"), new Uint8Array(long.length).fill(1));
    expect(long.map((word) => all.id(word))).toEqual(long.map((_, line) => line));
  });
});

describe("words the list is missing (AgDR-0034)", () => {
  const lines = { انفتاح: 40, منفتحة: 900, شركة: 100, متفتحا: 5000 };
  const vocab = Array.from({ length: 5000 }, () => "");
  for (const [word, line] of Object.entries(lines)) vocab[line - 1] = word;
  const more = new Set(["متفتحة", "شركه"]);
  const words = readWordList(vocab.join("\n"), new Uint8Array(5000).fill(1), (word) => more.has(word));

  it("leaves them alone, where a commoner word one dot away was suggested before", () => {
    expect(spell("متفتحة", at(lines))?.replacement).toBe("منفتحة");
    expect(spell("متفتحة", words)).toBeUndefined();
    expect(contextCandidates("متفتحة", words)).toEqual([]);
  });

  it("still suggests a final ة for ه, as for any known word", () => {
    expect(spell("شركه", words)?.replacement).toBe("شركة");
  });

  it("gives them no rank and no place in the model's vocabulary", () => {
    expect(words.rank("متفتحة")).toBeUndefined();
    expect(words.inVocabulary("متفتحة")).toBe(false);
    expect(words.isMore("متفتحة")).toBe(true);
    expect(at(lines).isMore("متفتحة")).toBe(false);
  });
});

describe("contextCandidates", () => {
  const word = (c: { word: string }) => c.word;

  it("hands the model a tie the speller leaves alone, with each candidate's class and rank (#27)", () => {
    const words = list("قبل", "قتل");
    expect(spell("قنل", words)).toBeUndefined();
    expect(contextCandidates("قنل", words)).toEqual([
      { word: "قبل", detail: "dots", rank: 1, seen: 0 },
      { word: "قتل", detail: "dots", rank: 2, seen: 0 },
    ]);
  });

  it("adds whole words two dot mistakes away, even beside a one-letter candidate", () => {
    const words = at({ فكرة: 10, قكرة: MAX_RANK + 1 });
    expect(contextCandidates("قكزة", words).map(word)).toEqual(["قكرة", "فكرة"]);
  });

  it("keeps only whole words up to MAX_RARE_RANK", () => {
    expect(contextCandidates("قنل", at({ قبل: 1, قتل: MAX_RARE_RANK + 1 })).map(word)).toEqual(["قبل"]);
    expect(contextCandidates("وقنل", list("قبل"))).toEqual([]); // وقبل is built from a stem, so the model can't score it
  });

  it("lets in a rarer word the text itself uses, and says how often it does (#28)", () => {
    const words = at({ شامي: 50_000, سامي: MAX_RARE_RANK + 1 });
    expect(contextCandidates("شامن", words).map(word)).toEqual(["شامي"]);
    const seen = (w: string) => (w === "سامي" ? 3 : 0);
    expect(contextCandidates("شامن", words, seen)).toEqual([
      { word: "شامي", detail: "dots", rank: 50_000, seen: 0 },
      { word: "سامي", detail: "dots", rank: MAX_RARE_RANK + 1, seen: 3 },
    ]);
  });

  it("asks nothing for a word that reads as a known word, a short word, or a word in the vocabulary", () => {
    expect(contextCandidates("وكتاب", list("كتاب", "وكتان"))).toEqual([]);
    expect(contextCandidates("قن", list("قط", "في"))).toEqual([]);
    expect(CONTEXT_MIN_LENGTH).toBe(3);
    expect(contextCandidates("قبل", list("قبل", "قتل"))).toEqual([]);
    expect(contextCandidates("test", list("تست"))).toEqual([]);
  });
});

describe("spell", () => {
  it("fixes the owner's examples: a neighbouring key, ه for ة, and ه for ة behind ال", () => {
    expect(spell("تشفيل", list("تشغيل"))).toMatchObject({ replacement: "تشغيل", detail: "keyboard" });
    expect(spell("شركه", list("شركة", "شرك"))).toMatchObject({ replacement: "شركة", detail: "taa_marbuta" });
    expect(spell("الحديقه", list("حديقة"))).toMatchObject({ replacement: "الحديقة", detail: "taa_marbuta" });
  });

  it("fixes dots, hamza, alef maqsura and sound-alike letters", () => {
    expect(spell("الحديفة", list("حديقة"))).toMatchObject({ replacement: "الحديقة", detail: "dots" });
    expect(spell("رئيت", list("رأيت"))).toMatchObject({ replacement: "رأيت", detail: "hamza" });
    expect(spell("مستشفي", list("مستشفى"))).toMatchObject({ replacement: "مستشفى", detail: "alif_maqsura" });
    expect(spell("سحيحة", list("صحيحة"))).toMatchObject({ replacement: "صحيحة", detail: "sound_alike" });
  });

  it("keeps the clitics around the corrected stem", () => {
    expect(spell("وبالمدرسه", list("مدرسة"))).toMatchObject({ replacement: "وبالمدرسة" });
    expect(spell("كيابهم", list("كتاب"))).toMatchObject({ replacement: "كتابهم", detail: "dots" });
  });

  it("never flags a word in the list", () => {
    const words = list("شركة", "شهرت");
    expect(spell("شركة", words)).toBeUndefined();
    expect(spell("شهرت", words)).toBeUndefined();
  });

  it("leaves a known word with clitics or an inflection alone, even one dot from another word", () => {
    expect(spell("وبالشركة", list("شركة"))).toBeUndefined();
    expect(spell("سهرت", list("شهرت", "سهر"))).toBeUndefined(); // سهر + ت
    expect(spell("فسيكتبونها", list("يكتب"))).toBeUndefined(); // ف س + يكتب + ون ها
    expect(spell("ننساه", list("ينسا"))).toBeUndefined(); // ن for ي, + ه
    expect(spell("للمدينة", list("مدينة"))).toBeUndefined();
    expect(spell("كتابهن", list("كتاب", "كتان"))).toBeUndefined(); // كتاب + هن
  });

  it("leaves a listed word with the accusative alef alone, also after و or ف (#23)", () => {
    expect(spell("حقولا", list("حقول", "قولا"))).toBeUndefined(); // not ك + قولا
    expect(spell("وحقولا", list("حقول", "قولا"))).toBeUndefined();
    expect(spell("فحقولا", list("حقول", "قولا"))).toBeUndefined();
    expect(spell("تقديما", list("تقديم", "قديما"))).toBeUndefined(); // not ب + قديما
    expect(spell("تقليلا", list("تقليل", "قليلا"))).toBeUndefined();
    expect(spell("استخدما", list("استخدمت", "استخدم"))).toBeUndefined(); // the dual verb, too
    expect(spell("جزءا", list("جزء", "جزءي"))).toBeUndefined(); // ز doesn't join, so ء stays on the line
  });

  it("reads the accusative alef only where Arabic writes it", () => {
    // Never after a preposition or ال: بقلما isn't ب + قلم + ا. (تقلما and الفلما are made up.)
    expect(spell("بقلما", list("قلم", "تقلما"))?.replacement).toBe("تقلما");
    expect(spell("القلما", list("قلم", "الفلما"))?.replacement).toBe("الفلما");
    // A stem of two letters is too short to trust.
    expect(spell("يدا", list("يد", "بدا"))?.replacement).toBe("بدا");
    // After a letter that joins, ء sits on ئ before the alef: شيءا is a misspelling of شيئا.
    expect(spell("شيءا", list("شيء", "شيئا"))?.replacement).toBe("شيئا");
    // Words whose accusative takes no alef: ة, ى, ا and اء endings, with or without و.
    // (The suggestions are made up; the point is that these words still reach the candidates.)
    expect(spell("مدرسةا", list("مدرسة", "مدرسنا"))?.replacement).toBe("مدرسنا");
    expect(spell("ومدرسةا", list("مدرسة", "ومدرسنا"))?.replacement).toBe("ومدرسنا");
    expect(spell("مستشفىا", list("مستشفى", "مستشفيا"))?.replacement).toBe("مستشفيا");
    expect(spell("عصاا", list("عصا", "عصاأ"))?.replacement).toBe("عصاأ");
    expect(spell("سماءا", list("سماء", "سماءأ"))?.replacement).toBe("سماءأ");
    // A final أ stays allowed: قرأا is a correct dual verb, though it leaves خطأا (for خطأً) unflagged.
    expect(spell("قرأا", list("قرأ", "قرأت"))).toBeUndefined();
  });

  it("still offers ة for a final ه that could be a pronoun, when the ة word is in the list", () => {
    expect(spell("شركه", list("شركة", "شرك"))?.replacement).toBe("شركة");
    expect(spell("كتابه", list("كتاب"))).toBeUndefined(); // كتاب + ه, and no كتابة in the list
  });

  it("never turns a typed ة into ه: people write ه for ة, not the reverse", () => {
    expect(spell("لكعكة", list("كعك"))).toBeUndefined(); // not ل + كعك + ه
    expect(spell("وبالشركة", list("شرك"))).toBeUndefined();
  });

  it("fixes a ة inside a word, which is always a mistake", () => {
    expect(spell("جدتةا", list("جدة", "جدتها"))).toMatchObject({ replacement: "جدتها", detail: "taa_marbuta" });
  });

  it("never suggests a ة or ى before another letter, where Arabic writes ت or ا (#73)", () => {
    expect(spell("أولويتها", list("أولوية"))).toBeUndefined(); // not أولويةها
    expect(spell("شريعتنا", list("شريعة"))).toBeUndefined();
    expect(spell("ومرونتهم", list("مرونة"))).toBeUndefined();
    expect(spell("مستشفيه", list("مستشفى"))).toBeUndefined(); // not مستشفىه
    expect(spell("بالمدرسه", list("مدرسة"))).toMatchObject({ replacement: "بالمدرسة", detail: "taa_marbuta" });
  });

  it("still counts a string with a ة inside as a rival, so a worse candidate doesn't win in its place (#73)", () => {
    // ذروةهم (from ذروة) and ذروتهك (from ذروته) are too close to call, so the correct word is left alone.
    expect(spell("ذروتهم", list("ذروة", "ذروته"))).toBeUndefined();
    expect(spell("ذروتهم", at({ ذروة: 1, ذروته: 100 }))).toBeUndefined(); // ذروةهم wins, and is no word
  });

  it("offers the model no listed string with a ة inside it either (#73)", () => {
    expect(contextCandidates("الأخبارتأبرز", list("الأخبارةأبرز"))).toEqual([]);
  });

  it("pairs a hamza only with its own seat: أ is never و or ي", () => {
    expect(spell("أتواب", list("تواب", "أبواب"))).toMatchObject({ replacement: "أبواب", detail: "dots" });
    expect(spell("لتقري", list("قري", "تقرأ"))).toBeUndefined(); // ي for أ isn't a hamza slip
  });

  it("builds candidates only from whole words, or proclitics + a known stem + a pronoun", () => {
    // القدتم would read as ال + قد + تم; an inflection never makes a candidate, nor a two-letter stem
    expect(spell("القدبم", list("قد", "قديم"))).toMatchObject({ replacement: "القديم", detail: "dots" });
  });

  it("puts the future س only before an imperfect verb", () => {
    expect(spell("سازة", list("غزة", "سارة"))).toMatchObject({ replacement: "سارة", detail: "dots" }); // not س + غزة
  });

  it("prefers a whole word to one built from a stem at the same cost", () => {
    // ث → ت and ث → ن are both dots; البين only reads as ال + بين, however frequent بين is
    expect(spell("البيث", at({ بين: 1, البيت: 50 }))).toMatchObject({ replacement: "البيت", detail: "dots", score: 16 });
  });

  it("prefers a dot mistake to a neighbouring key", () => {
    expect(spell("ظعام", list("كعام", "طعام"))).toMatchObject({ replacement: "طعام", detail: "dots" });
  });

  it("prefers the cheaper edit over the more frequent word", () => {
    // ه → ة costs 1; ه → ن (neighbouring keys) costs 3, however frequent مدرسن is
    expect(spell("مدرسه", list("مدرسن", "مدرسة"))).toMatchObject({ replacement: "مدرسة" });
  });

  it("ranks a word with clitics by its stem when the stem is more common", () => {
    expect(spell("والحديقه", at({ حديقة: 2922, والحديقة: MAX_RANK + 1 }))).toMatchObject({ replacement: "والحديقة" });
  });

  it("suggests only a common word: a rare one is likelier the user's own word than a typo of it", () => {
    expect(spell("يحرث", at({ يحرس: MAX_RANK + 1 }))).toBeUndefined();
    expect(spell("يحرث", at({ يحرس: MAX_RANK }))).toMatchObject({ replacement: "يحرس" });
    // a rare word still counts as a runner-up: it makes the common one less clear-cut
    expect(spell("ثيت", at({ بيت: MAX_RANK - 10, تيت: MAX_RANK + 10 }))).toBeUndefined();
  });

  it("lets a rarer word through when it is a long word's only neighbour, one dot away (#24)", () => {
    expect(spell("يتباذلون", at({ يتبادلون: MAX_RARE_RANK }))).toMatchObject({ replacement: "يتبادلون", detail: "dots" });
    expect(spell("يتباذلون", at({ يتبادلون: MAX_RARE_RANK + 1 }))).toBeUndefined();
    // too short: a rare neighbour of a short word is likelier the user's own word
    expect("حاقل".length).toBeLessThan(RARE_MIN_LENGTH);
    expect(spell("حاقل", at({ حافل: MAX_RANK + 1 }))).toBeUndefined();
    // not the only candidate: ت for ن is a dot mistake too
    expect(spell("يتباذلون", at({ يتبادلون: MAX_RANK + 1, يتباذلوت: MAX_RANK + 2 }))).toBeUndefined();
    // only a dot mistake: a neighbouring key (ن → م) is not enough
    expect(spell("يتباذلون", at({ يتباذلوم: MAX_RANK + 1 }))).toBeUndefined();
  });

  it("corrects a word known only around a two-letter stem when a far more frequent word is one dot away (#24)", () => {
    // وهت reads as و + هت, but وهي is far more frequent than هت
    expect(spell("وهت", at({ وهي: 10, هت: 10 * WEAK_READING_RATIO }))).toMatchObject({ replacement: "وهي", detail: "dots" });
    expect(spell("وهت", at({ وهي: 11, هت: 10 * WEAK_READING_RATIO }))).toBeUndefined();
    // only for dot mistakes: وها is a neighbouring key away
    expect(spell("وهت", at({ وها: 1, هت: 100 }))).toBeUndefined();
    // a stem of three letters still settles it: كيار is ك + يار, however common كبار is
    expect(spell("كيار", at({ كبار: 1, يار: 50_000 }))).toBeUndefined();
  });

  it("tries two dot mistakes in an unknown word with no one-letter fix (#24)", () => {
    expect(spell("شامن", list("سامي"))).toMatchObject({ replacement: "سامي", detail: "dots", score: MAX_SCORE });
    expect(spell("المثساقظة", list("المتساقطة"))).toMatchObject({ replacement: "المتساقطة" });
    // a one-letter fix comes first
    expect(spell("شامن", list("سامي", "شامي"))?.replacement).toBe("شامي");
    // only a clear winner, and only a common word
    expect(spell("شامن", at({ سامي: 10, سامى: 20 }))).toBeUndefined();
    expect(spell("شامن", at({ سامي: 10, سامى: 40 }))).toMatchObject({ replacement: "سامي", score: 2 });
    expect(spell("شامن", at({ سامي: MAX_RANK + 1 }))).toBeUndefined();
    // a short word matches too much by chance
    expect("سنب".length).toBeLessThan(TWO_EDIT_MIN_LENGTH);
    expect(spell("سنب", list("شيب"))).toBeUndefined();
    // never for a known word: وبشان reads as و + ب + شان
    expect(spell("وبشان", list("شان", "وبسام"))).toBeUndefined();
    // nor for a word too long to search quickly, such as a pasted run of letters
    const long = (n: number) => `بب${"ا".repeat(n - 2)}`;
    const typo = (n: number) => `تت${"ا".repeat(n - 2)}`;
    expect(spell(typo(TWO_EDIT_MAX_LENGTH), list(long(TWO_EDIT_MAX_LENGTH)))?.replacement).toBe(long(TWO_EDIT_MAX_LENGTH));
    expect(spell(typo(TWO_EDIT_MAX_LENGTH + 1), list(long(TWO_EDIT_MAX_LENGTH + 1)))).toBeUndefined();
  });

  it("suggests nothing when no candidate clearly wins", () => {
    // ث → ب and ث → ت are both dots, and the two words are about as frequent
    expect(spell("ثيت", at({ بيت: 10, تيت: 12 }))).toBeUndefined();
  });

  it("suggests the far more frequent word when two tie on cost", () => {
    const fix = spell("ثيت", at({ بيت: 10, تيت: 5000 }));
    expect(fix).toMatchObject({ replacement: "بيت", detail: "dots" });
    expect(fix?.score).toBeCloseTo(Math.log2(500));
  });

  it("scores 16 when there is no runner-up at the same cost", () => {
    expect(spell("تشفيل", list("تشغيل"))?.score).toBe(16);
    expect(MIN_RANK_RATIO).toBeGreaterThan(1);
  });

  it("ignores words it can't judge: one letter, not Arabic, or no candidate", () => {
    expect(spell("ب", list("ت"))).toBeUndefined();
    expect(spell("test", list("تست"))).toBeUndefined();
    expect(spell("زقزقة", list("كتاب"))).toBeUndefined();
  });
});

describe("words with one clear correction (AgDR-0046)", () => {
  /** Each word on the given line (1-based); the other lines are empty. */
  function at(lines: Record<string, number>) {
    const size = Math.max(...Object.values(lines));
    const vocab = Array.from({ length: size }, () => "");
    for (const [word, line] of Object.entries(lines)) vocab[line - 1] = word;
    return readWordList(vocab.join("\n"), new Uint8Array(size).fill(1));
  }

  it("writes وء for a final ؤ, before any other repair", () => {
    const words = at({ هدوء: 14_000, هدأ: 9000, سوء: 900, سو: 400 });
    expect(spell("هدؤ", words)?.replacement).toBe("هدوء");
    expect(spell("بهدؤ", words)?.replacement).toBe("بهدوء");
    expect(spell("سؤ", words)?.replacement).toBe("سوء");
  });

  it("leaves a final ؤ alone when وء makes no word", () => {
    const words = at({ هدوء: 14_000, وضوء: 900 });
    for (const word of ["تباطؤ", "تكافؤ", "لؤلؤ"]) expect(spell(word, words)).toBeUndefined();
  });

  it("puts back a hamza and ة left out together", () => {
    const words = at({ الأغطية: 34_000, أغنية: 3000, أغني: 49_000, الأسئلة: 5000, اسأل: 4000 });
    expect(spell("الاغطيه", words)?.replacement).toBe("الأغطية");
    expect(spell("اغنيه", words)?.replacement).toBe("أغنية");
    expect(spell("الاسئله", words)?.replacement).toBe("الأسئلة");
  });

  it("only restores the hamza of a word with the pronoun ه", () => {
    expect(spell("ادبه", at({ أدب: 900 }))?.replacement).toBe("أدبه");
  });

  it("leaves a rare short word alone", () => {
    expect(spell("اجمه", at({ أجمة: 40_000 }))).toBeUndefined();
  });

  it("knows a word in اء with a pronoun, its hamza on either seat", () => {
    const words = at({ أسماء: 1700, أبناء: 900, علماء: 1200, عملاء: 3000 });
    for (const word of ["أسمائنا", "بأسمائنا", "أبناؤه", "وعلماؤنا"]) expect(spell(word, words)).toBeUndefined();
  });

  it("takes a second repair only after a hamza on a bare alef", () => {
    // بالغائه is بإلغائه (cancelling it), never بالغاية.
    const words = at({ غاية: 2000, غاي: 30_000 });
    for (const word of ["بالغائه", "والغائه"]) expect(spell(word, words)).toBeUndefined();
  });

  it("doesn't take the alef that gets the hamza for the article", () => {
    const words = at({ إله: 3000, آلهة: 9000, إلهة: 15_000 });
    expect(spell("والهه", words)?.replacement).toBe("وإلهه");
    expect(spell("الهه", words)?.replacement).toBe("إلهه");
  });
});
