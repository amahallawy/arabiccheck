// One field's checks (design, Fields and text maps; AgDR-0024): its last known text, the suggestions shown for it,
// its ignored words, the checks in flight with the edit each was sent after, and which stretches were checked. Pure:
// `content.ts` feeds it the field's text and the host's answers, and sends what it builds.
import type { PortCheck, PortResult } from "../shared/messages.ts";
import { diff, follow, shift, type Edit, type Spanned } from "./edits.ts";
import { LONG_TEXT, paragraphAt, paragraphs } from "./paragraphs.ts";

export type Suggestion = PortResult["suggestions"][number];

/** A check in flight: which session, the edit it was sent after, and what part of the text it holds. */
interface Sent {
  readonly version: number;
  readonly background: boolean;
  readonly seq: number;
  readonly range: Spanned;
  /** How many times a word had left the word list when it was sent. */
  readonly removals: number;
}

/** An edit, numbered, with the text it left, kept while a check sent before it may still answer. */
interface Logged {
  readonly seq: number;
  readonly edit: Edit;
  readonly text: string;
}

export class FieldChecks {
  readonly field: string;
  readonly #longText: number;
  #text: string;
  #shown: readonly Suggestion[] = [];
  readonly #ignored = new Set<string>();
  /** The writer's word list, ignored in every field (AgDR-0025). */
  #words: ReadonlySet<string> = new Set();
  /** Stretches whose latest check answered with no edit to them since: the sweep owes no paragraph one of these equals. */
  #checked: readonly Spanned[] = [];
  #log: Logged[] = [];
  #seq = 0;
  #version = 0;
  readonly #sent = new Map<number, Sent>();
  /** The version of the sweep check in flight; the next waits for its final answer. */
  #sweeping: number | undefined;
  /** How many times a word left the word list or the mode changed: a check sent before the latest is out of date. */
  #removals = 0;
  /** The relaxed setting (AgDR-0028): sent with every check. */
  #relaxed = false;
  /** Where the latest edit left the caret, for a long text's paragraph when the caret isn't known. */
  #lastEdit = 0;

  constructor(field: string, text = "", longText = LONG_TEXT) {
    this.field = field;
    this.#text = text;
    this.#longText = longText;
  }

  get text(): string {
    return this.#text;
  }

  /** The suggestions to show, in the current text's offsets, sorted by start. */
  get shown(): readonly Suggestion[] {
    return this.#shown;
  }

  get ignored(): readonly string[] {
    return [...this.#ignored];
  }

  /** Over `LONG_TEXT`: checked a paragraph at a time. */
  get long(): boolean {
    return this.#text.length > this.#longText;
  }

  /**
   * Takes the field's text as it is now. An edit moves the shown suggestions after it at once and drops the ones it
   * touches, and any suggestion whose span no longer holds its typed text. False when the text didn't change.
   */
  update(text: string, caret?: number): boolean {
    const edit = diff(this.#text, text, caret);
    if (edit === undefined) return false;
    this.#text = text;
    this.#seq += 1;
    this.#lastEdit = edit.start + edit.inserted;
    if (this.#sent.size > 0) this.#log.push({ seq: this.#seq, edit, text });
    this.#shown = shift(this.#shown, edit, text).filter((s) => text.slice(s.start, s.end) === s.typed);
    this.#checked = shift(this.#checked, edit, text);
    return true;
  }

  /** The field's next check: the whole text, or for long text the paragraph at `caret` (else where the last edit was). */
  check(caret?: number): PortCheck {
    if (!this.long) return this.#send({ start: 0, end: this.#text.length }, false);
    const paragraph = paragraphAt(paragraphs(this.#text), caret ?? this.#lastEdit) ?? { start: 0, end: this.#text.length };
    return this.#send(paragraph, false);
  }

  /** The next paragraph a long text's sweep owes, as a background check; none while one is in flight or none is owed. */
  sweep(): PortCheck | undefined {
    if (!this.long || this.#sweeping !== undefined) return undefined;
    const same = (a: Spanned, b: Spanned): boolean => a.start === b.start && a.end === b.end;
    const inFlight = [...this.#sent.values()].map((s) => this.#replay(s)).filter((r) => !r.edited).map((r) => r.zone);
    const owed = paragraphs(this.#text).find((p) => !this.#checked.some((c) => same(c, p)) && !inFlight.some((r) => same(r, p)));
    if (owed === undefined) return undefined;
    const check = this.#send(owed, true);
    this.#sweeping = check.version;
    return check;
  }

  /**
   * Takes an answer for this field. Its spans are moved through every edit made since its check was sent; the shown
   * suggestions inside the stretch it checked are replaced. A sweep answer whose paragraph was edited meanwhile is
   * dropped, and the paragraph is owed again. True when the shown suggestions changed.
   */
  receive(answer: PortResult): boolean {
    const sent = this.#sent.get(answer.version);
    if (sent === undefined || sent.background !== (answer.background === true)) return false;
    // The worker answers only a session's latest check; earlier ones in flight were overtaken and won't answer.
    for (const [version, other] of this.#sent) if (other.background === sent.background && version < sent.version) this.#sent.delete(version);
    const final = answer.type === "deep-result" || answer.deepPending !== true;
    if (final) {
      this.#sent.delete(sent.version);
      if (sent.background) this.#sweeping = undefined;
    }

    const placed = answer.suggestions.map((s) => ({ ...s, start: s.start + sent.range.start, end: s.end + sent.range.start }));
    const { items, zone, edited } = this.#replay(sent, placed);
    this.#prune();
    if (sent.background && edited) return false;

    const fresh = items.filter((s) => !this.#ignored.has(s.typed) && !this.#words.has(s.typed) && this.#text.slice(s.start, s.end) === s.typed);
    const outside = this.#shown.filter((s) => s.end <= zone.start || s.start >= zone.end);
    this.#shown = [...outside, ...fresh].sort((a, b) => a.start - b.start);
    // A check sent before a word left the list ignored that word: its stretch is still owed a check.
    if (!edited && sent.removals === this.#removals) this.#checked = [...this.#checked.filter((c) => c.end <= zone.start || c.start >= zone.end), zone];
    return true;
  }

  /** Ignore (spec Story 4): the word is no longer shown in this field, and every later check carries it in `ignored`. */
  ignore(word: string): void {
    this.#ignored.add(word);
    this.#shown = this.#shown.filter((s) => s.typed !== word);
  }

  /**
   * The word list changed: its words are no longer shown, and every later check carries them in `ignored`. True when
   * a word left the list: the field's text is owed a check again, every stretch of it, so that word is flagged again
   * (AgDR-0027).
   */
  words(words: Iterable<string>): boolean {
    const before = this.#words;
    this.#words = new Set(words);
    this.#shown = this.#shown.filter((s) => !this.#words.has(s.typed));
    const removed = [...before].some((word) => !this.#words.has(word));
    if (removed) {
      this.#checked = [];
      this.#removals += 1;
    }
    return removed;
  }

  /**
   * Strict MSA or relaxed (AgDR-0028). True when it changed: every stretch of the text is owed a check again, in the
   * new setting.
   */
  mode(mode: "strict" | "relaxed"): boolean {
    const relaxed = mode === "relaxed";
    if (relaxed === this.#relaxed) return false;
    this.#relaxed = relaxed;
    this.#checked = [];
    this.#removals += 1;
    return true;
  }

  /** The connection to the host was lost: checks in flight won't answer, so none is waited for. */
  reset(): void {
    this.#sent.clear();
    this.#sweeping = undefined;
    this.#log = [];
  }

  #send(range: Spanned, background: boolean): PortCheck {
    this.#version += 1;
    this.#sent.set(this.#version, { version: this.#version, background, seq: this.#seq, range, removals: this.#removals });
    return {
      type: "check",
      field: this.field,
      version: this.#version,
      text: this.#text.slice(range.start, range.end),
      ignored: [...new Set([...this.#ignored, ...this.#words])],
      ...(background ? { background: true } : {}),
      ...(this.#relaxed ? { mode: "relaxed" as const } : {}),
    };
  }

  /**
   * Moves a check's stretch, and the suggestions found in it, through the edits made since it was sent. The stretch
   * counts as edited when an edit changed its writing, by the same word-boundary test as suggestions; `zone` is where
   * that writing is now either way (moved, stretched or shrunk).
   */
  #replay(sent: Sent, found: readonly Suggestion[] = []): { items: Suggestion[]; zone: Spanned; edited: boolean } {
    let items = [...found];
    let zone = sent.range;
    let edited = false;
    for (const { seq, edit, text } of this.#log) {
      if (seq <= sent.seq) continue;
      items = shift(items, edit, text);
      const [kept] = shift([zone], edit, text);
      edited ||= kept === undefined;
      zone = kept ?? follow(zone, edit);
    }
    return { items, zone, edited };
  }

  /** Drops logged edits no check in flight was sent before. */
  #prune(): void {
    let oldest = Infinity;
    for (const sent of this.#sent.values()) oldest = Math.min(oldest, sent.seq);
    this.#log = this.#log.filter((logged) => logged.seq > oldest);
  }
}
