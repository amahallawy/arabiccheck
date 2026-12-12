// What the options page's word list does with what the writer types (AgDR-0027). Pure: options.ts draws the list and
// sends the writes.
import { MAX_WORD_LENGTH, MAX_WORDS, isListWord } from "../shared/settings.ts";

/** The word to add, or why it can't be: a message name from _locales. Spaces around it are dropped. */
export type Candidate = { readonly word: string } | { readonly problem: "optionsTooLong" | "optionsNotAWord" | "optionsListed" | "optionsFull" };

/** Undefined for an empty field: nothing to add and nothing to say. */
export function candidate(words: readonly string[], typed: string): Candidate | undefined {
  const word = typed.trim();
  if (word === "") return undefined;
  if (word.length > MAX_WORD_LENGTH) return { problem: "optionsTooLong" };
  if (!isListWord(word)) return { problem: "optionsNotAWord" };
  if (words.includes(word)) return { problem: "optionsListed" };
  if (words.length >= MAX_WORDS) return { problem: "optionsFull" };
  return { word };
}

/** The list as the page shows it: the newest word first. */
export function shownWords(words: readonly string[]): readonly string[] {
  return [...words].reverse();
}
