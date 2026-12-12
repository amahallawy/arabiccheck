// One field's checks: what is sent, how answers land, and how shown suggestions follow typing (AgDR-0024).
import { describe, expect, it } from "vitest";
import { FieldChecks, type Suggestion } from "../src/content/field-checks.ts";
import type { PortCheck, PortResult } from "../src/shared/messages.ts";

/** A suggestion for `word` in the check's text, as the worker would send it (offsets within that text). */
function found(check: PortCheck, word: string, replacement: string, nth = 0): Suggestion {
  let start = -1;
  for (let i = 0; i <= nth; i += 1) start = check.text.indexOf(word, start + 1);
  if (start === -1) throw new Error(`"${word}" isn't in "${check.text}"`);
  return { start, end: start + word.length, typed: word, replacement, lang: "ar", kind: "spelling", score: 1, scoreKind: "rank", checker: "test@0" };
}

function answer(check: PortCheck, suggestions: Suggestion[], type: "result" | "deep-result" = "result", deepPending = false): PortResult {
  const common = {
    version: check.version,
    field: check.field,
    suggestions,
    timings: { totalMs: 1, byLang: {} },
    errors: [],
    ...(check.background === true ? { background: true } : {}),
  };
  return type === "result" ? { type, ...common, ...(deepPending ? { deepPending: true } : {}) } : { type, ...common };
}

/** The shown suggestions as the words they cover in the field's text. */
const shown = (checks: FieldChecks): string[] => checks.shown.map((s) => checks.text.slice(s.start, s.end));

const TEXT = "ذهبت الى المدرسه في الرياظ";

describe("a short field", () => {
  it("sends its whole text with a new version each time, and shows the answer", () => {
    const checks = new FieldChecks("3", TEXT);
    const first = checks.check();
    expect(first).toEqual({ type: "check", field: "3", version: 1, text: TEXT, ignored: [] });
    expect(checks.check().version).toBe(2);
    expect(checks.receive(answer({ ...first, version: 2 }, [found(first, "الى", "إلى"), found(first, "المدرسه", "المدرسة")]))).toBe(true);
    expect(shown(checks)).toEqual(["الى", "المدرسه"]);
    expect(checks.long).toBe(false);
  });

  it("ignores answers it didn't ask for, or for the other session", () => {
    const checks = new FieldChecks("1", TEXT);
    const check = checks.check();
    expect(checks.receive(answer({ ...check, version: 9 }, [found(check, "الى", "إلى")]))).toBe(false);
    expect(checks.receive(answer({ ...check, background: true }, [found(check, "الى", "إلى")]))).toBe(false);
    expect(checks.shown).toEqual([]);
  });

  it("takes the deep answer over the fast one, and nothing after it", () => {
    const checks = new FieldChecks("1", TEXT);
    const check = checks.check();
    checks.receive(answer(check, [found(check, "الى", "إلى")], "result", true));
    expect(shown(checks)).toEqual(["الى"]);
    expect(checks.receive(answer(check, [found(check, "الى", "إلى"), found(check, "الرياظ", "الرياض")], "deep-result"))).toBe(true);
    expect(shown(checks)).toEqual(["الى", "الرياظ"]);
    expect(checks.receive(answer(check, [], "deep-result"))).toBe(false);
  });

  it("forgets checks a later one overtook, since the worker answers only the latest", () => {
    const checks = new FieldChecks("1", TEXT);
    const older = checks.check();
    const newer = checks.check();
    checks.receive(answer(newer, [found(newer, "الى", "إلى")]));
    expect(checks.receive(answer(older, [found(older, "المدرسه", "المدرسة")]))).toBe(false);
    expect(shown(checks)).toEqual(["الى"]);
  });
});

describe("typing", () => {
  function withShown(): FieldChecks {
    const checks = new FieldChecks("1", TEXT);
    const check = checks.check();
    checks.receive(answer(check, [found(check, "الى", "إلى"), found(check, "المدرسه", "المدرسة"), found(check, "الرياظ", "الرياض")]));
    return checks;
  }

  it("moves the suggestions after an edit at once, and keeps those before it", () => {
    const checks = withShown();
    expect(checks.update("ذهبت الى المدرسه اليوم في الرياظ", 22)).toBe(true);
    expect(shown(checks)).toEqual(["الى", "المدرسه", "الرياظ"]);
    expect(checks.shown.map((s) => s.start)).toEqual([5, 9, 26]);
  });

  it("drops a suggestion typed inside, and keeps it for a space typed after it", () => {
    const checks = withShown();
    checks.update("ذهبت الى المدرسة في الرياظ", 16);
    expect(shown(checks)).toEqual(["الى", "الرياظ"]);
    checks.update("ذهبت الى  المدرسة في الرياظ", 9);
    expect(shown(checks)).toEqual(["الى", "الرياظ"]);
  });

  it("uses the caret to tell typing before a word from typing inside it", () => {
    const checks = new FieldChecks("1", "ذهبت المدرسه");
    const check = checks.check();
    checks.receive(answer(check, [found(check, "المدرسه", "المدرسة")]));
    checks.update("ذهبت الى المدرسه", 9);
    expect(shown(checks)).toEqual(["المدرسه"]);
  });

  it("drops a suggestion whose span no longer holds its word, and says when nothing changed", () => {
    const checks = withShown();
    expect(checks.update(TEXT)).toBe(false);
    // A page script replaced the text: whatever the diff, nothing shown may sit on other words.
    checks.update("الى الى الى");
    expect(checks.shown.every((s) => checks.text.slice(s.start, s.end) === s.typed)).toBe(true);
  });
});

describe("answers that arrive after more typing", () => {
  it("move through every edit made since the check was sent", () => {
    const checks = new FieldChecks("1", TEXT);
    const check = checks.check();
    checks.update("لقد ذهبت الى المدرسه في الرياظ", 4);
    checks.update("لقد ذهبت الى المدرسة في الرياظ", 20);
    expect(checks.receive(answer(check, [found(check, "الى", "إلى"), found(check, "المدرسه", "المدرسة"), found(check, "الرياظ", "الرياض")]))).toBe(true);
    expect(shown(checks)).toEqual(["الى", "الرياظ"]);
  });

  it("still land when the text changed, replacing what was shown for the stretch they checked", () => {
    const checks = new FieldChecks("1", TEXT);
    const first = checks.check();
    checks.receive(answer(first, [found(first, "الى", "إلى")]));
    const second = checks.check();
    checks.update(`${TEXT} اليوم`, TEXT.length + 6);
    checks.receive(answer(second, [found(second, "الرياظ", "الرياض")]));
    expect(shown(checks)).toEqual(["الرياظ"]);
  });
});

describe("ignore", () => {
  it("hides the word in this field and sends it with every later check", () => {
    const checks = new FieldChecks("1", "ذهبت الى البيت ثم الى المدرسه");
    const check = checks.check();
    checks.receive(answer(check, [found(check, "الى", "إلى"), found(check, "الى", "إلى", 1), found(check, "المدرسه", "المدرسة")]));
    checks.ignore("الى");
    expect(shown(checks)).toEqual(["المدرسه"]);
    expect(checks.ignored).toEqual(["الى"]);
    const next = checks.check();
    expect(next.ignored).toEqual(["الى"]);
    // An answer to a check sent before the word was ignored doesn't bring it back.
    checks.ignore("المدرسه");
    checks.receive(answer(next, [found(next, "الى", "إلى"), found(next, "المدرسه", "المدرسة")]));
    expect(checks.shown).toEqual([]);
  });

  it("hides the word list's words, sends them with the field's own, and lets go of a word taken off the list", () => {
    const checks = new FieldChecks("1", "ذهبت الى البيت ثم الى المدرسه");
    const check = checks.check();
    checks.receive(answer(check, [found(check, "الى", "إلى"), found(check, "المدرسه", "المدرسة")]));
    checks.ignore("المدرسه");
    checks.words(["الى", "المدرسه"]);
    expect(checks.shown).toEqual([]);
    expect(checks.ignored).toEqual(["المدرسه"]); // the field's own ignored words only
    const next = checks.check();
    expect(next.ignored).toEqual(["المدرسه", "الى"]);
    checks.receive(answer(next, [found(next, "الى", "إلى")]));
    expect(checks.shown).toEqual([]);
    expect(checks.words(["الى", "المدرسه"])).toBe(false); // the same list: nothing owed
    expect(checks.words([])).toBe(true); // a word left the list: a check is owed
    expect(checks.check().ignored).toEqual(["المدرسه"]);
    const last = checks.check();
    checks.receive(answer(last, [found(last, "الى", "إلى")]));
    expect(shown(checks)).toEqual(["الى"]);
  });
});

describe("mode (AgDR-0028)", () => {
  it("sends relaxed with every check once set, and nothing for strict", () => {
    const checks = new FieldChecks("1", "ذهبت الى المدرسه");
    expect(checks.check().mode).toBeUndefined();
    expect(checks.mode("strict")).toBe(false); // already strict
    expect(checks.mode("relaxed")).toBe(true);
    expect(checks.check().mode).toBe("relaxed");
    expect(checks.mode("relaxed")).toBe(false);
    expect(checks.mode("strict")).toBe(true);
    expect(checks.check().mode).toBeUndefined();
  });
});

describe("long text", () => {
  const paragraphs = ["ذهبت الى المدرسه", "I got a letter form the bank", "في الرياظ امس"];
  const long = paragraphs.join("\n");
  // A low threshold stands in for 2,000 characters.
  const make = (): FieldChecks => new FieldChecks("7", long, 20);

  it("checks the paragraph at the caret on the field's own session, with offsets put back", () => {
    const checks = make();
    expect(checks.long).toBe(true);
    const check = checks.check(long.indexOf("letter"));
    expect(check.text).toBe(paragraphs[1]);
    expect(check.background).toBeUndefined();
    checks.receive(answer(check, [found(check, "form", "from")]));
    expect(shown(checks)).toEqual(["form"]);
    expect(checks.shown[0]?.start).toBe(long.indexOf("form"));
  });

  it("falls back to the paragraph of the last edit", () => {
    const checks = make();
    const edited = long.replace("امس", "أمس");
    checks.update(edited, edited.length);
    expect(checks.check().text).toBe("في الرياظ أمس");
  });

  it("sweeps the other paragraphs one at a time in the background, skipping checked ones", () => {
    const checks = make();
    const caret = checks.check(0);
    const first = checks.sweep();
    expect(first).toMatchObject({ background: true, text: paragraphs[1] });
    expect(checks.sweep()).toBeUndefined(); // one in flight at a time
    checks.receive(answer(caret, [found(caret, "الى", "إلى")]));
    if (first === undefined) throw new Error("no sweep");
    checks.receive(answer(first, [found(first, "form", "from")], "result", true));
    expect(checks.sweep()).toBeUndefined(); // its deep answer is still to come
    checks.receive(answer(first, [found(first, "form", "from")], "deep-result"));
    const second = checks.sweep();
    expect(second?.text).toBe(paragraphs[2]);
    if (second === undefined) throw new Error("no sweep");
    checks.receive(answer(second, [found(second, "الرياظ", "الرياض")]));
    expect(checks.sweep()).toBeUndefined(); // nothing owed
    expect(shown(checks)).toEqual(["الى", "form", "الرياظ"]);
  });

  it("sweeps every paragraph again once a word leaves the word list (AgDR-0027)", () => {
    const checks = make();
    checks.words(["form"]);
    const caret = checks.check(0);
    checks.receive(answer(caret, []));
    for (let sweep = checks.sweep(); sweep !== undefined; sweep = checks.sweep()) checks.receive(answer(sweep, []));
    expect(checks.sweep()).toBeUndefined(); // all checked
    expect(checks.words([])).toBe(true);
    const again = checks.check(0);
    expect(again.text).toBe(paragraphs[0]);
    expect(checks.sweep()?.text).toBe(paragraphs[1]); // owed again, "form" with it
  });

  it("sweeps every paragraph again, in the new setting, once the mode changes (AgDR-0028)", () => {
    const checks = make();
    checks.receive(answer(checks.check(0), []));
    for (let sweep = checks.sweep(); sweep !== undefined; sweep = checks.sweep()) checks.receive(answer(sweep, []));
    expect(checks.sweep()).toBeUndefined();
    expect(checks.mode("relaxed")).toBe(true);
    const swept: string[] = [];
    checks.receive(answer(checks.check(0), []));
    for (let sweep = checks.sweep(); sweep !== undefined; sweep = checks.sweep()) {
      expect(sweep.mode).toBe("relaxed");
      swept.push(sweep.text);
      checks.receive(answer(sweep, []));
    }
    expect(swept).toEqual([paragraphs[1], paragraphs[2]]);
  });

  it("still owes a paragraph whose sweep was in flight when a word left the list (AgDR-0027)", () => {
    const checks = make();
    checks.words(["form"]);
    checks.receive(answer(checks.check(0), []));
    const sweep = checks.sweep();
    expect(sweep?.text).toBe(paragraphs[1]);
    checks.words([]); // "form" leaves the list while that sweep is in flight
    if (sweep === undefined) throw new Error("no sweep");
    checks.receive(answer(sweep, [])); // answered with "form" still ignored
    const swept: string[] = [];
    for (let next = checks.sweep(); next !== undefined; next = checks.sweep()) {
      swept.push(next.text);
      checks.receive(answer(next, []));
    }
    expect(swept.sort()).toEqual([...paragraphs].sort()); // its paragraph too, with the new list
  });

  it("drops a sweep answer whose paragraph was edited meanwhile, and sweeps it again", () => {
    const checks = make();
    checks.check(0);
    const sweep = checks.sweep();
    if (sweep === undefined) throw new Error("no sweep");
    const edited = long.replace("letter", "big letter");
    checks.update(edited, edited.indexOf("big") + 4);
    expect(checks.receive(answer(sweep, [found(sweep, "form", "from")]))).toBe(false);
    expect(checks.shown).toEqual([]);
    expect(checks.sweep()?.text).toBe("I got a big letter form the bank");
  });

  it("keeps a sweep answer whose paragraph wasn't edited, moved by edits before it", () => {
    const checks = make();
    const sweep = checks.sweep();
    if (sweep === undefined) throw new Error("no sweep");
    expect(sweep.text).toBe(paragraphs[0]);
    checks.update(`مرحبا\n${long}`, 6);
    checks.receive(answer(sweep, [found(sweep, "المدرسه", "المدرسة")]));
    expect(shown(checks)).toEqual(["المدرسه"]);
    expect(checks.shown[0]?.start).toBe(`مرحبا\n${long}`.indexOf("المدرسه"));
  });
});

describe("reset", () => {
  it("stops waiting for checks lost with the connection", () => {
    const checks = new FieldChecks("1", "ذهبت الى المدرسه\nI got a letter form the bank", 10);
    checks.check(0);
    expect(checks.sweep()).toBeDefined();
    expect(checks.sweep()).toBeUndefined();
    checks.reset();
    const again = checks.sweep();
    expect(again).toBeDefined();
    if (again === undefined) throw new Error("no sweep");
    // The answer to a lost check is no longer expected.
    expect(checks.receive(answer({ ...again, version: 1 }, []))).toBe(false);
  });
});
