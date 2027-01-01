import { describe, expect, it } from "vitest";
import { ADDRESS_LEAD, addressLead, isAddressForm, isSureForm } from "../src/address.js";
import { readWordList, type WordList } from "../src/spell.js";

/** A word list with these words, in this order. */
const list = (vocab: string, more: readonly string[] = []): WordList => {
  const words = vocab.split(" ");
  return readWordList(words.join("\n"), new Uint8Array(words.length).fill(1), (word) => more.includes(word));
};
const words = list("يكتب كتبت معكم عليك يحدد حددت أكلت يأكل فزت أبلغي يبلغ فعلى يفعل كانت الولايات يحيا يقال قالت يلد يعرب يقرأ يطوي يسرع يخشى", ["يدرس"]);

describe("isAddressForm", () => {
  it("casts a wide net, for verbs outside the vocabulary and for two people too", () => {
    for (const word of ["كتبن", "يدرسن", "اكتبا", "أتكتبين", "معكن", "عليكي", "كتبتي"]) expect(isAddressForm(word, words), word).toBe(true);
    for (const word of ["طاولة", "ألعربي"]) expect(isAddressForm(word, words), word).toBe(false);
  });
});

describe("isSureForm", () => {
  it("knows forms to and about women by their verb or noun", () => {
    const forms = "كتبن وكتبن اكتبن يكتبن تكتبين أتكتبين اكتبيها كتبتي كتبتيه حددي معكن عليكي أكلن فزتن اقرئي اطوي";
    for (const word of forms.split(" ")) expect(isSureForm(word, words), word).toBe(true);
  });

  it("knows a past form by its ت form when the vocabulary has no other", () => {
    const some = list("أحببت ظننت كتبت البيت");
    for (const word of ["أحببتن", "وظننتن", "كتبتن", "كتبتي", "كتبن"]) expect(isSureForm(word, some), word).toBe(true);
    expect(isSureForm("البيتن", some)).toBe(false);
  });

  it("doesn't take the first letter of a verb for و or ف", () => {
    const some = list("يوافق وافقت يواصل واصلت يفاوض فاوضت يكتب");
    for (const word of ["وافقن", "وافقي", "وافقتي", "ووافقن", "واصلن", "فاوضن", "وكتبن"]) expect(isSureForm(word, some), word).toBe(true);
  });

  it("knows the common verbs of two letters", () => {
    for (const word of ["قلن", "يقلن", "وقلتن", "نمتي", "خذي", "وخذيها", "قفي", "أجدن"]) expect(isSureForm(word, words), word).toBe(true);
  });

  it("leaves ordinary slips to the checks", () => {
    // الذي, كانت, the hamza of العربي, بسرعة, إيران, and a verb and a form the vocabulary doesn't vouch for.
    for (const word of ["الدن", "كانن", "قالن", "وقالن", "حيانه", "حياننا", "الولايان", "الولايتن", "جدن", "ألعربي", "بسرعن", "إسران", "يدرسن", "اكتبا"]) expect(isSureForm(word, words), word).toBe(false);
  });
});

describe("addressLead", () => {
  it("never swaps the ending of a right form, and never changes a common short one", () => {
    expect(addressLead("كتبن", "كتبت", words)).toBe(Infinity);
    expect(addressLead("حددي", "حددت", words)).toBe(Infinity);
    expect(addressLead("خذي", "وجد", words)).toBe(Infinity);
  });

  it("asks much more for another word", () => {
    // Not the ending: the last ن is.
    expect(addressLead("ينتبن", "يتتبن", list("ينتب"))).toBe(ADDRESS_LEAD);
    expect(addressLead("كتبن", "كتبا", words)).toBe(ADDRESS_LEAD);
    expect(addressLead("كتبن", "مكتبة", words)).toBe(ADDRESS_LEAD);
    expect(addressLead("طاولت", "طاولة", words)).toBe(0);
  });

  it("lets a hamza, ة or ى be added, but not changed", () => {
    expect(addressLead("ابلغي", "أبلغي", words)).toBe(0);
    expect(addressLead("فعلي", "فعلى", words)).toBe(0);
    expect(addressLead("اقرئي", "اقرأي", words)).toBe(ADDRESS_LEAD);
  });
});
