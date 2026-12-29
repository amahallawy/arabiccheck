/**
 * The words tinyfix-ar's vocabulary is missing (AgDR-0034): a gzipped text of about 270,000 words, one per line and
 * sorted by code point. They are kept as bytes, one per letter, because a Set of that many strings takes several times
 * the memory.
 */

/** A letter's byte is its distance from here: 1 for hamza (U+0621) to 42 for yaa (U+064A). 0 ends a word. */
const BEFORE_LETTERS = 0x0620;
const LAST_LETTER = 0x064a - BEFORE_LETTERS;

/** Packs a sorted list of words, one per line, into bytes and answers whether a word is in it. */
export function wordLookup(list: string): (word: string) => boolean {
  const bytes = new Uint8Array(list.length);
  for (let i = 0; i < list.length; i++) {
    const code = list.charCodeAt(i);
    const letter = code - BEFORE_LETTERS;
    if (code !== 0x0a && (letter < 1 || letter > LAST_LETTER)) throw new Error(`the word list has a character that isn't an Arabic letter, at ${i}`);
    bytes[i] = code === 0x0a ? 0 : letter;
  }
  if (bytes.length > 0 && bytes.at(-1) !== 0) throw new Error("the word list doesn't end with a line break");

  /** How `word` sorts against the word that starts at `start`: below 0 for before it, 0 for the same. */
  const compare = (word: string, start: number): number => {
    for (let i = 0; i < word.length; i++) {
      const difference = word.charCodeAt(i) - BEFORE_LETTERS - bytes[start + i]!;
      if (difference !== 0) return difference;
      if (bytes[start + i] === 0) return 1;
    }
    return -bytes[start + word.length]!;
  };

  return (word) => {
    if (word === "") return false;
    // [low, high) always starts and ends at the start of a word.
    let low = 0;
    let high = bytes.length;
    while (low < high) {
      let start = (low + high) >> 1;
      while (start > low && bytes[start - 1] !== 0) start--;
      const order = compare(word, start);
      if (order === 0) return true;
      if (order < 0) high = start;
      else low = bytes.indexOf(0, start) + 1;
    }
    return false;
  };
}

/** Unpacks the gzipped list and reads it. */
export async function readMoreWords(gzipped: Uint8Array): Promise<(word: string) => boolean> {
  const stream = new Blob([gzipped as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream("gzip"));
  return wordLookup(await new Response(stream).text());
}
