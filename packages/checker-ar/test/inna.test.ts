import { describe, expect, it } from "vitest";
import { innaFix } from "../src/inna.js";
import { readWordList } from "../src/spell.js";

const vocab = "الأمر الباب العب يلعب".split(" ");
const words = readWordList(vocab.join("\n"), new Uint8Array(vocab.length).fill(1), (word) => word === "يلتزم");
/** The fix for the word between the bars. */
const fixed = (text: string): string | undefined => {
  const [before, word, after] = text.split("|").map((part) => part.trim());
  return innaFix(word!, before!.split(" ").reverse().slice(0, 4), after === "" ? undefined : after!.split(" ")[0], words)?.replacement;
};

describe("innaFix", () => {
  it("writes إن after a verb of saying", () => {
    expect(innaFix("أن", ["قال"], "الأمر", words)).toEqual({ replacement: "إن", detail: "hamza", score: 16 });
    for (const text of ["وقال المدير |أن| الأمر بسيط", "قلت له |ان| الباب مفتوح", "قال لي أبي |أن| هذا صعب", "قال للمدير |أن| هناك مشكلة"]) {
      expect(fixed(text), text).toBe("إن");
    }
    expect(fixed("سيقولون |أنهم| متعبون")).toBe("إنهم");
    expect(fixed("قالت |انها|")).toBe("إنها");
  });

  it("leaves أن before a verb, and after other words", () => {
    for (const text of [
      "قال له |أن| يذهب",
      "قال له |أن| العب",
      "قال لنا |أن| التزم",
      "قال |أن|",
      "أعلن |أن| الأمر بسيط",
      "قال المهم |أن| الأمر بسيط",
      "أهم ما قال |أن| الأمر بسيط",
      "قال وهو يظن |أنه| وحده",
      "قل |أن| الأمر بسيط",
      "قال |أنا| هنا",
      "قال |إن| الأمر بسيط",
      "|أن| الأمر بسيط",
    ]) {
      expect(fixed(text), text).toBeUndefined();
    }
  });
});
