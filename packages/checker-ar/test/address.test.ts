import { describe, expect, it } from "vitest";
import { isAddressForm, losesAddressForm } from "../src/address.js";
import { readWordList, type WordList } from "../src/spell.js";

/** A word list with these words, in this order. */
const list = (vocab: string, more: readonly string[] = []): WordList => {
  const words = vocab.split(" ");
  return readWordList(words.join("\n"), new Uint8Array(words.length).fill(1), (word) => more.includes(word));
};
const words = list("يكتب كتبت معكم يحدد حددت أكلت يأكل فزت أبلغي يبلغ فعلى يفعل كانت يلد", ["يستخد", "يدرس"]);

describe("isAddressForm", () => {
  it("knows forms to and about women by their verb", () => {
    for (const word of ["كتبن", "وكتبن", "اكتبن", "تكتبين", "أتكتبين", "حددي", "معكن", "أكلن", "فزتن"]) {
      expect(isAddressForm(word, words, true), word).toBe(true);
    }
  });

  it("is sure only of longer verbs that the vocabulary has, and of no form for two people", () => {
    for (const word of ["الدن", "يدرسن", "اكتبا"]) expect(isAddressForm(word, words, true), word).toBe(false);
    for (const word of ["يدرسن", "اكتبا"]) expect(isAddressForm(word, words), word).toBe(true);
    expect(isAddressForm("طاولة", words)).toBe(false);
  });
});

describe("losesAddressForm", () => {
  it("finds a form turned into another word", () => {
    expect(losesAddressForm("كتبن", "كتبت", words)).toBe(true);
    expect(losesAddressForm("حددي", "حددت", words)).toBe(true);
    expect(losesAddressForm("طاولت", "طاولة", words)).toBe(false);
  });

  it("lets a hamza, ة or ى be added, but not taken away", () => {
    expect(losesAddressForm("ابلغي", "أبلغي", words)).toBe(false);
    expect(losesAddressForm("فعلي", "فعلى", words)).toBe(false);
    expect(losesAddressForm("أكلن", "اكلن", words)).toBe(true);
  });
});
