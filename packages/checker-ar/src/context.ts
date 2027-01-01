/**
 * The model's choice among the speller's candidates for a word, read in its sentence (AgDR-0014, #27).
 *
 * tinyfix-ar's model scores any candidate words against the words around a word. These functions build its
 * inputs from the word list the speller already reads, the way tinyfix-ar's engine does, and decide from its
 * scores. Running the model is the checker's job (index.ts).
 */
import { MAX_SCORE, MIN_RANK_RATIO, type ContextCandidate, type SpellDetail, type WordList } from "./spell.js";

/**
 * The best candidate, its score lowered by log2 of its rank, must lead the runner-up by this much. Tuned on the
 * evaluation sets and two precision proxies (AgDR-0014).
 */
export const CONTEXT_MARGIN = 2;
/** The best candidate's own score must beat the typed word's unknown class by this much (AgDR-0014). */
export const CONTEXT_TYPED_MARGIN = 1;

/** tinyfix-ar's padding, unknown-word and sentence-start ids (its text.js and lexicon.js). */
export const PAD = 0;
export const UNK = 1;
export const START = 3;

/** The model's input shape, from the bundle's manifest.json. */
export interface ModelShape {
  /** Words read before a word, the sentence start included. */
  readonly leftWindow: number;
  /** Words read after a word. */
  readonly rightWindow: number;
  /** Columns per row: the typed word, then its candidates. */
  readonly candidates: number;
}

/** Reads the shape from manifest.json's left_window, right_window and candidates. */
export function readShape(manifest: string): ModelShape {
  const m = JSON.parse(manifest) as Record<string, unknown>;
  const size = (key: string, min: number): number => {
    const value = m[key];
    if (typeof value !== "number" || !Number.isInteger(value) || value < min) {
      throw new Error(`manifest.json: ${key} should be a whole number of at least ${min}, not ${JSON.stringify(value)}`);
    }
    return value;
  };
  return { leftWindow: size("left_window", 1), rightWindow: size("right_window", 0), candidates: size("candidates", 2) };
}

/** The model's edit kind for each class, by its name in kinds.json: dots and keyboard slips are both its "typo". */
const KIND_NAME: Readonly<Record<SpellDetail, string>> = {
  hamza: "hamza",
  taa_marbuta: "taa_marbuta",
  alif_maqsura: "alif_maqsura",
  alif_fariqa: "alif_fariqa",
  sound_alike: "sound_alike",
  dots: "typo",
  keyboard: "typo",
};

export type KindIds = Readonly<Record<SpellDetail, number>>;

/** Reads the model's id for each class from kinds.json's name → id map. */
export function readKinds(kinds: string): KindIds {
  const ids = JSON.parse(kinds) as Record<string, unknown>;
  const out: Partial<Record<SpellDetail, number>> = {};
  for (const [detail, name] of Object.entries(KIND_NAME) as [SpellDetail, string][]) {
    const id = ids[name];
    if (typeof id !== "number" || !Number.isInteger(id)) throw new Error(`kinds.json has no id for "${name}"`);
    out[detail] = id;
  }
  return out as KindIds;
}

/** tinyfix-ar's Arabic letters (text.js): a word of only these is Arabic. */
const ARABIC_WORD = /^[ءآأؤإئابةتثجحخدذرزسشصضطظعغفقكلمنهوىي]+$/;
const UNKNOWN_PREFIXES = ["وال", "بال", "فال", "كال", "لل", "ال", "و", "ف", "ب", "ل"];
const UNKNOWN_SUFFIXES = ["ات", "ون", "ين", "ان", "ة", "ها", "هم", "ه", "ي", "ا"];
const MIN_STEM_LENGTH = 2;

/** The class the model reads an Arabic word outside its vocabulary as, keeping its clitics and ending (lexicon.js). */
export function unknownClass(word: string): string {
  const prefix = UNKNOWN_PREFIXES.find((p) => word.startsWith(p) && word.length - p.length >= MIN_STEM_LENGTH) ?? "";
  const stem = word.slice(prefix.length);
  const suffix = UNKNOWN_SUFFIXES.find((s) => stem.endsWith(s) && stem.length - s.length >= MIN_STEM_LENGTH) ?? "";
  return `<unk:${prefix}-${suffix}>`;
}

/** The id the model reads for a token, as tinyfix-ar's Lexicon.tokenId gives it. */
export function tokenId(token: string, words: WordList): number {
  const id = words.id(token);
  if (id !== undefined) return id;
  return ARABIC_WORD.test(token) ? (words.id(unknownClass(token)) ?? UNK) : UNK;
}

/** A word for the model to choose a correction for. */
export interface Ask {
  /** The sentence's tokens, normalized, with the checker's fixes made: the words the model reads around the word. */
  readonly tokens: readonly string[];
  /** Where the word is in `tokens`. */
  readonly position: number;
  readonly candidates: readonly ContextCandidate[];
}

/** The model's inputs: a row per up to `candidates - 1` candidates of each ask, flattened row by row. */
export interface ContextInputs {
  readonly rows: number;
  readonly left: BigInt64Array;
  readonly right: BigInt64Array;
  readonly candidates: BigInt64Array;
  readonly kinds: BigInt64Array;
}

const rowsOf = (ask: Ask, shape: ModelShape) => Math.ceil(ask.candidates.length / (shape.candidates - 1));

/**
 * The words before and after a word, laid out as tinyfix-ar's engine lays them out: the sentence start and the
 * words before, oldest first; the words after, nearest last; each padded at the front. Unlike tinyfix-ar's own
 * fix() and judge(), which read only 2 words after (what its thresholds are calibrated with, as while typing),
 * this reads the model's full right window: the margins here were measured with it (AgDR-0014).
 */
function window(ids: readonly number[], position: number, shape: ModelShape): { left: number[]; right: number[] } {
  const left = [START, ...ids].slice(Math.max(0, position + 1 - shape.leftWindow), position + 1);
  const right = ids.slice(position + 1, position + 1 + shape.rightWindow).reverse();
  return {
    left: [...Array<number>(shape.leftWindow - left.length).fill(PAD), ...left],
    right: [...Array<number>(shape.rightWindow - right.length).fill(PAD), ...right],
  };
}

/** Each row is the typed word, then candidates, padded; an ask with more candidates than fit gets more rows. */
export function contextInputs(asks: readonly Ask[], words: WordList, kinds: KindIds, shape: ModelShape): ContextInputs {
  const per = shape.candidates - 1;
  const left: number[] = [];
  const right: number[] = [];
  const candidates: number[] = [];
  const kindIds: number[] = [];
  let rows = 0;
  for (const ask of asks) {
    const ids = ask.tokens.map((token) => tokenId(token, words));
    const around = window(ids, ask.position, shape);
    for (let first = 0; first < ask.candidates.length; first += per) {
      const chunk = ask.candidates.slice(first, first + per);
      left.push(...around.left);
      right.push(...around.right);
      candidates.push(ids[ask.position]!, ...chunk.map((c) => words.id(c.word) ?? UNK), ...Array<number>(per - chunk.length).fill(PAD));
      kindIds.push(0, ...chunk.map((c) => kinds[c.detail]), ...Array<number>(per - chunk.length).fill(0));
      rows++;
    }
  }
  const column = (values: number[]) => BigInt64Array.from(values, BigInt);
  return { rows, left: column(left), right: column(right), candidates: column(candidates), kinds: column(kindIds) };
}

/** What the model thinks of one ask: the typed word's score and each candidate's, in the ask's order. */
export interface AskScores {
  readonly typed: number;
  readonly scores: readonly number[];
}

/** Splits the model's scores (rows × `candidates` columns, as `contextInputs` laid them out) back by ask. */
export function readScores(asks: readonly Ask[], scores: ArrayLike<number>, shape: ModelShape): AskScores[] {
  const width = shape.candidates;
  const per = width - 1;
  const rows = asks.reduce((sum, ask) => sum + rowsOf(ask, shape), 0);
  if (scores.length !== rows * width) throw new Error(`the model returned ${scores.length} scores for ${rows} rows of ${width}`);
  let row = 0;
  return asks.map((ask) => {
    const first = row;
    row += rowsOf(ask, shape);
    return {
      typed: scores[first * width]!,
      scores: ask.candidates.map((_, k) => scores[(first + Math.floor(k / per)) * width + 1 + (k % per)]!),
    };
  });
}

/** The model's pick for a word, with its lead. */
export interface ContextChoice {
  readonly replacement: string;
  readonly detail: SpellDetail;
  /** The pick's lead over the runner-up, both lowered by log2 of their rank; over the typed word when it has none. */
  readonly margin: number;
}

/**
 * How far under the typed word's score the model may put a word the text uses (AgDR-0015). The model can't know a
 * name: it scored سامي up to 5.5 under its typos. This only refuses a word the model clearly rejects in the sentence.
 */
export const TEXT_TYPED_TOLERANCE = 6;

/**
 * The word the text itself uses, when the sentence agrees (AgDR-0015): the candidate the text uses most often, a
 * tie going to the one at least MIN_RANK_RATIO times more frequent. No other candidate may beat it on score minus
 * log2 rank, and its score may be at most TEXT_TYPED_TOLERANCE under the typed word's. The model can't know a name
 * (سامي), so it needs neither of AgDR-0014's margins. Its margin is its lead over the best other candidate, or 0
 * when it is the only one: it leads nothing, so it is never scored as a sure fix.
 */
function chooseFromText(
  candidates: readonly ContextCandidate[],
  adjusted: readonly number[],
  { typed, scores }: AskScores,
): ContextChoice | undefined {
  const used = candidates
    .map((c, i) => ({ c, i }))
    .filter(({ c }) => c.seen > 0)
    .sort((a, b) => b.c.seen - a.c.seen || a.c.rank - b.c.rank);
  const [first, second] = used;
  if (!first) return undefined;
  if (second && second.c.seen === first.c.seen && second.c.rank / first.c.rank < MIN_RANK_RATIO) return undefined;
  // Written as "not at least", so a NaN score refuses rather than passes.
  if (!(scores[first.i]! - typed >= -TEXT_TYPED_TOLERANCE)) return undefined;
  const others = adjusted.filter((_, i) => i !== first.i);
  const lead = others.length === 0 ? 0 : adjusted[first.i]! - Math.max(...others);
  if (!(lead >= 0)) return undefined;
  return { replacement: first.c.word, detail: first.c.detail, margin: Math.min(lead, MAX_SCORE) };
}

/**
 * The candidate the sentence clearly favours, or undefined. A candidate the text itself uses is preferred when the
 * model agrees (`chooseFromText`). Otherwise each score is lowered by log2 of the candidate's rank, so a common word
 * wins when the model hesitates (وبدأ over the rare وبذا); the winner must lead the runner-up by CONTEXT_MARGIN,
 * and its own score must beat the typed word's by CONTEXT_TYPED_MARGIN.
 */
export function chooseInContext(candidates: readonly ContextCandidate[], { typed, scores }: AskScores): ContextChoice | undefined {
  const adjusted = candidates.map((c, i) => scores[i]! - Math.log2(c.rank));
  const fromText = chooseFromText(candidates, adjusted, { typed, scores });
  if (fromText) return fromText;
  let best = -1;
  let next = -1;
  adjusted.forEach((value, i) => {
    if (best < 0 || value > adjusted[best]!) {
      next = best;
      best = i;
    } else if (next < 0 || value > adjusted[next]!) next = i;
  });
  const winner = candidates[best];
  if (!winner) return undefined;
  // Written as "not at least", so a NaN score refuses rather than passes.
  const overTyped = scores[best]! - typed;
  if (!(overTyped >= CONTEXT_TYPED_MARGIN)) return undefined;
  if (next < 0) return { replacement: winner.word, detail: winner.detail, margin: overTyped };
  const margin = adjusted[best]! - adjusted[next]!;
  return margin >= CONTEXT_MARGIN ? { replacement: winner.word, detail: winner.detail, margin } : undefined;
}
