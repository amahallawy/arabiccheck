// What the underlines draw and where (AgDR-0026): runs, clipping, the mirror's box and hit testing.
import { describe, expect, it } from "vitest";
import type { Suggestion } from "../src/content/field-checks.ts";
import { MIRROR_PROPERTIES, drawable, hit, inputLineHeight, insetFor, intersect, paddingBox, runs, samePlace } from "../src/content/marks.ts";

const TEXT = "ذهبت الى المدرسه في الرياظ";
const at = (typed: string, from = 0): Suggestion => {
  const start = TEXT.indexOf(typed, from);
  return { start, end: start + typed.length, typed, replacement: typed, kind: "spelling" } as unknown as Suggestion;
};

describe("drawable", () => {
  it("keeps suggestions whose typed text is still at their span, in order", () => {
    const a = at("الى");
    const b = at("المدرسه");
    expect(drawable(TEXT, [b, a])).toEqual([a, b]);
  });

  it("drops one the text no longer holds, an empty one, and one overlapping an earlier one", () => {
    const moved = { ...at("الى"), start: 6, end: 9 };
    const empty = { ...at("في"), end: at("في").start };
    const outer = at("المدرسه");
    const inner = { ...outer, start: outer.start + 2, typed: TEXT.slice(outer.start + 2, outer.end) };
    expect(drawable(TEXT, [moved, empty, outer, inner])).toEqual([outer]);
  });
});

describe("runs", () => {
  it("cuts the text into plain runs and one marked run per drawable suggestion", () => {
    const a = at("الى");
    const b = at("الرياظ");
    const out = runs(TEXT, [a, b]);
    expect(out.map((r) => r.text).join("")).toBe(TEXT);
    expect(out).toEqual([{ text: "ذهبت " }, { text: "الى", mark: a }, { text: " المدرسه في " }, { text: "الرياظ", mark: b }]);
  });

  it("gives one plain run when nothing is drawn, even for empty text", () => {
    expect(runs(TEXT, [])).toEqual([{ text: TEXT }]);
    expect(runs("", [])).toEqual([{ text: "" }]);
  });

  it("starts with a mark at the very start", () => {
    const first = at("ذهبت");
    expect(runs(TEXT, [first])[0]).toEqual({ text: "ذهبت", mark: first });
  });
});

describe("intersect", () => {
  it("gives the overlap, or nothing when boxes only touch or miss", () => {
    expect(intersect([{ left: 0, top: 0, right: 100, bottom: 50 }, { left: 20, top: 10, right: 200, bottom: 40 }])).toEqual({ left: 20, top: 10, right: 100, bottom: 40 });
    expect(intersect([{ left: 0, top: 0, right: 10, bottom: 10 }, { left: 10, top: 0, right: 20, bottom: 10 }])).toBeUndefined();
    expect(intersect([])).toBeUndefined();
  });
});

describe("paddingBox", () => {
  it("leaves out the border and a scrollbar on either side", () => {
    // An RTL textarea: border 2, a 15 px scrollbar on the left (clientLeft 17).
    expect(paddingBox({ rect: { left: 10, top: 20, right: 310, bottom: 120 }, clientLeft: 17, clientTop: 2, clientWidth: 281, clientHeight: 96 })).toEqual({ left: 27, top: 22, right: 308, bottom: 118 });
  });
});

describe("insetFor", () => {
  const box = { left: 100, top: 100, right: 300, bottom: 200 };

  it("draws all of a box the page shows in full", () => {
    expect(insetFor(box, { left: 0, top: 0, right: 1000, bottom: 1000 })).toBe("inset(0px 0px 0px 0px)");
  });

  it("cuts what a scrolling ancestor or the window hides, rounding out", () => {
    expect(insetFor(box, { left: 150.6, top: 0, right: 1000, bottom: 180.4 })).toBe("inset(0px 0px 19px 50px)");
  });

  it("draws nothing for a box scrolled out of view", () => {
    expect(insetFor(box, { left: 0, top: 300, right: 1000, bottom: 600 })).toBeUndefined();
    expect(insetFor(box, undefined)).toBeUndefined();
  });
});

describe("hit", () => {
  const a = at("الى");
  const b = at("المدرسه");
  const marks = [
    { suggestion: a, boxes: [{ left: 200, top: 10, right: 230, bottom: 30 }] },
    { suggestion: b, boxes: [{ left: 100, top: 10, right: 190, bottom: 30 }, { left: 280, top: 40, right: 300, bottom: 60 }] },
  ];

  it("finds the mark whose boxes hold the point, on any of its lines, edges included", () => {
    expect(hit({ x: 215, y: 20 }, marks)).toEqual({ suggestion: a, box: marks[0]?.boxes[0] });
    expect(hit({ x: 290, y: 60 }, marks)).toEqual({ suggestion: b, box: marks[1]?.boxes[1] });
  });

  it("finds nothing between marks", () => {
    expect(hit({ x: 195, y: 20 }, marks)).toBeUndefined();
  });
});

describe("the mirror's style", () => {
  it("copies what places text, and the padding, but never the colours or the border", () => {
    expect(MIRROR_PROPERTIES).toEqual(expect.arrayContaining(["font-family", "direction", "white-space", "line-height", "letter-spacing", "padding-left"]));
    expect(MIRROR_PROPERTIES.some((p) => p.startsWith("border") || p.includes("color"))).toBe(false);
  });

  it("centres a single-line input's text with its content height", () => {
    expect(inputLineHeight(30, 4, 6)).toBe("20px");
    expect(inputLineHeight(4, 4, 6)).toBe("0px");
  });

  it("redraws only when the place changed", () => {
    expect(samePlace(undefined, [1, 2])).toBe(false);
    expect(samePlace([1, 2], [1, 2])).toBe(true);
    expect(samePlace([1, 2], [1, 3])).toBe(false);
    expect(samePlace([1], [1, 2])).toBe(false);
  });
});
