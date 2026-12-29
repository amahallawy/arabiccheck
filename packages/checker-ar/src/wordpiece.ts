/**
 * BERT's WordPiece tokenizer, as Hugging Face `tokenizers` runs it for an uncased model (AgDR-0016):
 * - clean the text (drop control characters, whitespace becomes a space), space out CJK characters;
 * - strip accents (NFD, then drop combining marks: Arabic diacritics, and the hamza of أ إ آ ؤ ئ);
 * - lowercase;
 * - split on whitespace, and put each punctuation character on its own;
 * - split each word into the longest pieces the vocabulary has, later pieces prefixed "##"; a word
 *   that can't be split, or is over 100 characters, is one [UNK].
 */
export interface WordPiece {
  /** The piece ids of `text`, without [CLS] or [SEP]. */
  pieces(text: string): number[];
  /** The id of a vocabulary entry, such as "[MASK]". */
  id(token: string): number | undefined;
  readonly size: number;
}

const MAX_WORD_CHARS = 100;

const isControl = (c: string): boolean => c !== "\t" && c !== "\n" && c !== "\r" && /\p{C}/u.test(c);
const isWhitespace = (c: string): boolean => c === " " || c === "\t" || c === "\n" || c === "\r" || /\p{Zs}/u.test(c);
const isPunctuation = (c: string): boolean => {
  const cp = c.codePointAt(0)!;
  return (cp >= 33 && cp <= 47) || (cp >= 58 && cp <= 64) || (cp >= 91 && cp <= 96) || (cp >= 123 && cp <= 126) || /\p{P}/u.test(c);
};
const isCjk = (cp: number): boolean =>
  (cp >= 0x4e00 && cp <= 0x9fff) ||
  (cp >= 0x3400 && cp <= 0x4dbf) ||
  (cp >= 0x20000 && cp <= 0x2a6df) ||
  (cp >= 0x2a700 && cp <= 0x2b73f) ||
  (cp >= 0x2b740 && cp <= 0x2b81f) ||
  (cp >= 0x2b820 && cp <= 0x2ceaf) ||
  (cp >= 0xf900 && cp <= 0xfaff) ||
  (cp >= 0x2f800 && cp <= 0x2fa1f);

/** The normalizer's output: cleaned, CJK spaced out, accents stripped, lowercased. */
export function normalize(text: string): string {
  let out = "";
  for (const c of text) {
    const cp = c.codePointAt(0)!;
    if (cp === 0 || cp === 0xfffd || isControl(c)) continue;
    if (isWhitespace(c)) out += " ";
    else if (isCjk(cp)) out += ` ${c} `;
    else out += c;
  }
  return out.normalize("NFD").replace(/\p{Mn}/gu, "").toLowerCase();
}

/** Whitespace-separated words, with each punctuation character a word of its own. */
export function words(normalized: string): string[] {
  const out: string[] = [];
  let word = "";
  for (const c of normalized) {
    if (isWhitespace(c)) {
      if (word) out.push(word);
      word = "";
    } else if (isPunctuation(c)) {
      if (word) out.push(word);
      out.push(c);
      word = "";
    } else {
      word += c;
    }
  }
  if (word) out.push(word);
  return out;
}

/** Reads a BERT vocab.txt: one entry per line, the line number is the id. */
export function readWordPiece(vocab: string): WordPiece {
  const ids = new Map<string, number>();
  vocab.split(/\r?\n/).forEach((token, i) => {
    if (token !== "" && !ids.has(token)) ids.set(token, i);
  });
  const unk = ids.get("[UNK]");
  if (unk === undefined) throw new Error("The deep check's vocab.txt has no [UNK] entry.");

  const split = (word: string): number[] => {
    const chars = [...word];
    if (chars.length > MAX_WORD_CHARS) return [unk];
    const out: number[] = [];
    let start = 0;
    while (start < chars.length) {
      let end = chars.length;
      let found: number | undefined;
      while (start < end) {
        const piece = (start > 0 ? "##" : "") + chars.slice(start, end).join("");
        found = ids.get(piece);
        if (found !== undefined) break;
        end -= 1;
      }
      if (found === undefined) return [unk];
      out.push(found);
      start = end;
    }
    return out;
  };

  return {
    pieces: (text) => words(normalize(text)).flatMap(split),
    id: (token) => ids.get(token),
    size: ids.size,
  };
}
