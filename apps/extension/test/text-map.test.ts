// A contenteditable region's text map: the text the checkers see, and spans back to DOM points (AgDR-0024).
import { describe, expect, it } from "vitest";
import { buildTextMap, ISLAND, isBlock, offsetOf, pointsOf, type MapNode, type TextMap } from "../src/content/text-map.ts";

interface FakeNode extends MapNode {
  readonly childNodes: FakeNode[];
  readonly style?: string;
}

const t = (data: string): FakeNode => ({ nodeType: 3, nodeName: "#text", data, childNodes: [] });
const el = (nodeName: string, children: (FakeNode | string)[], attributes: Record<string, string> = {}, style?: string): FakeNode => ({
  nodeType: 1,
  nodeName,
  childNodes: children.map((child) => (typeof child === "string" ? t(child) : child)),
  getAttribute: (name) => attributes[name] ?? null,
  ...(style === undefined ? {} : { style }),
});
const NBSP = String.fromCharCode(0xa0);
const comment = (): FakeNode => ({ nodeType: 8, nodeName: "#comment", childNodes: [] });

/** Browsers' default `display` for the tags these tests use; `style` overrides it. */
const DEFAULT_DISPLAY: Record<string, string> = { DIV: "block", P: "block", UL: "block", LI: "list-item", H2: "block", BLOCKQUOTE: "block" };
const display = (element: MapNode): string => (element as FakeNode).style ?? DEFAULT_DISPLAY[element.nodeName] ?? "inline";
const map = (root: FakeNode): TextMap => buildTextMap(root, { display });

/** Every run of letters and marks, as [start, end). */
function words(text: string): [number, number][] {
  return [...text.matchAll(/[\p{L}\p{M}]+/gu)].map((match) => [match.index, match.index + match[0].length]);
}

/** Each word's span goes to two DOM points inside text, holding the word, and back to the same offsets. */
function expectRoundTrips(textMap: TextMap): void {
  const found = words(textMap.text);
  expect(found.length).toBeGreaterThan(0);
  for (const [start, end] of found) {
    const word = textMap.text.slice(start, end);
    const points = pointsOf(textMap, start, end);
    expect(points, word).toBeDefined();
    if (points === undefined) continue;
    expect(offsetOf(textMap, points.start.node, points.start.offset), word).toBe(start);
    expect(offsetOf(textMap, points.end.node, points.end.offset), word).toBe(end);
    if (points.start.node === points.end.node) {
      expect(points.start.node.data?.slice(points.start.offset, points.end.offset), word).toBe(word);
    }
  }
}

describe("buildTextMap", () => {
  it("reads a plain Arabic region as its text", () => {
    const root = el("DIV", ["ذهبت الى المدرسه في الرياظ"]);
    const textMap = map(root);
    expect(textMap.text).toBe("ذهبت الى المدرسه في الرياظ");
    expect(textMap.segments).toHaveLength(1);
    expectRoundTrips(textMap);
  });

  it("reads bold, a link and a list, one line per block, and keeps every span on its words", () => {
    // The test page's formatted region (Story 2), without the source's indentation.
    const root = el("DIV", [
      el("P", ["ذهبت ", el("B", ["الى"]), " ", el("A", ["المدرسه"], { href: "#" }), " في الرياظ"]),
      el("UL", [el("LI", ["I got a letter ", el("I", ["form"]), " the bank"]), el("LI", ["and recieve it"])]),
    ]);
    const textMap = map(root);
    expect(textMap.text).toBe("ذهبت الى المدرسه في الرياظ\nI got a letter form the bank\nand recieve it\n");
    expectRoundTrips(textMap);
    const form = textMap.text.indexOf("form");
    const points = pointsOf(textMap, form, form + 4);
    expect(points?.start).toEqual({ node: root.childNodes[1]?.childNodes[0]?.childNodes[1]?.childNodes[0], offset: 0 });
  });

  it("keeps the source's whitespace as it is, and still maps every word", () => {
    const root = el("DIV", ["\n  ", el("P", ["ذهبت ", el("B", ["الى"]), `${NBSP}المدرسه`]), "\n  ", el("P", ["recieve"]), "\n"]);
    const textMap = map(root);
    expect(textMap.text.split(NBSP)).toHaveLength(2);
    expect(textMap.text.replace(NBSP, "_")).toBe("\n  \nذهبت الى_المدرسه\n\n  \nrecieve\n\n");
    expectRoundTrips(textMap);
  });

  it("reads each <br> as a line, an empty line included, and blocks around them without doubling", () => {
    expect(map(el("DIV", ["a", el("BR", []), "b", el("BR", []), el("BR", []), "c"])).text).toBe("a\nb\n\nc");
    // ProseMirror's paragraphs end with a <br>; the block's edge adds no second line.
    expect(map(el("DIV", [el("P", ["a", el("BR", [])]), el("P", [el("BR", [])]), el("P", ["b"])])).text).toBe("a\n\nb\n");
    expect(map(el("DIV", [el("DIV", [el("P", ["a"])]), el("BLOCKQUOTE", [el("P", ["b"])])])).text).toBe("a\nb\n");
  });

  it("leaves out hidden parts, scripts, styles and comments, and sees through display: contents", () => {
    const root = el("DIV", [
      "ذهبت ",
      el("SPAN", ["hidden "], {}, "none"),
      el("SCRIPT", ["var x;"]),
      el("STYLE", ["p{}"]),
      el("TEMPLATE", ["t"]),
      el("NOSCRIPT", ["n"]),
      comment(),
      el("SPAN", ["الى"], {}, "contents"),
      el("SPAN", [" المدرسه"], {}, "inline-block"),
    ]);
    const textMap = map(root);
    expect(textMap.text).toBe("ذهبت الى المدرسه");
    expectRoundTrips(textMap);
  });

  it("makes a non-editable island one U+FFFC, which is never a word", () => {
    const root = el("DIV", ["ذهبت ", el("SPAN", ["@mention"], { contenteditable: "false" }), " الى"]);
    const textMap = map(root);
    expect(textMap.text).toBe(`ذهبت ${ISLAND} الى`);
    expect(words(textMap.text).map(([s, e]) => textMap.text.slice(s, e))).toEqual(["ذهبت", "الى"]);
    expect(textMap.segments[1]).toMatchObject({ kind: "island", before: { node: root, offset: 1 }, after: { node: root, offset: 2 } });
  });

  it("maps right-to-left, left-to-right and mixed text, and UTF-16 offsets past an emoji", () => {
    const root = el("DIV", [
      el("P", ["جربت برنامج ", el("SPAN", ["Photoshop"], { dir: "ltr" }), " في المدرسه"], { dir: "rtl" }),
      el("P", ["I got a letter 🙂 form the bank"], { dir: "ltr" }),
      el("P", ["قرأت The Prophet لجبران"], { dir: "auto" }),
    ]);
    const textMap = map(root);
    expectRoundTrips(textMap);
    const form = textMap.text.indexOf("form");
    expect(textMap.text.slice(form, form + 4)).toBe("form");
    expect(pointsOf(textMap, form, form + 4)?.start.offset).toBe("I got a letter 🙂 ".length);
  });
});

describe("pointsOf", () => {
  const root = el("DIV", ["ab", el("BR", []), el("P", ["cd"]), el("SPAN", ["x"], { contenteditable: "false" })]);
  const textMap = map(root);

  it("puts a span's ends in text when it can, preferring the text inside the span", () => {
    expect(textMap.text).toBe(`ab\ncd\n${ISLAND}`);
    const [ab, , br] = [root.childNodes[0], root.childNodes[1], root.childNodes[1]];
    expect(pointsOf(textMap, 0, 2)).toEqual({ start: { node: ab, offset: 0 }, end: { node: ab, offset: 2 } });
    expect(br?.nodeName).toBe("BR");
    // "b\nc": from inside "ab" to inside "cd", across the <br>.
    const cd = root.childNodes[2]?.childNodes[0];
    expect(pointsOf(textMap, 1, 4)).toEqual({ start: { node: ab, offset: 1 }, end: { node: cd, offset: 1 } });
  });

  it("uses a break's or island's edges where no text is", () => {
    // The break alone: the boundary before and after the <br>.
    expect(pointsOf(textMap, 2, 3)).toEqual({ start: { node: root, offset: 1 }, end: { node: root, offset: 2 } });
    // The island alone.
    expect(pointsOf(textMap, 6, 7)).toEqual({ start: { node: root, offset: 3 }, end: { node: root, offset: 4 } });
    // An empty span at the very end.
    expect(pointsOf(textMap, 7, 7)).toEqual({ start: { node: root, offset: 4 }, end: { node: root, offset: 4 } });
  });

  it("refuses spans outside the text, and an empty region", () => {
    expect(pointsOf(textMap, -1, 1)).toBeUndefined();
    expect(pointsOf(textMap, 3, 2)).toBeUndefined();
    expect(pointsOf(textMap, 0, 8)).toBeUndefined();
    expect(pointsOf(map(el("DIV", [])), 0, 0)).toBeUndefined();
  });
});

describe("offsetOf", () => {
  const first = t("ab");
  const bold = el("B", ["cd"]);
  const root = el("DIV", [first, bold, el("BR", []), el("P", [])]);
  const textMap = map(root);

  it("turns a caret in text into its offset, clamped to the node", () => {
    expect(textMap.text).toBe("abcd\n");
    expect(offsetOf(textMap, first, 1)).toBe(1);
    expect(offsetOf(textMap, first, 9)).toBe(2);
    expect(offsetOf(textMap, bold.childNodes[0] as FakeNode, 0)).toBe(2);
  });

  it("turns a caret between elements into the offset of what follows or precedes it", () => {
    expect(offsetOf(textMap, root, 0)).toBe(0);
    expect(offsetOf(textMap, root, 1)).toBe(2);
    expect(offsetOf(textMap, root, 2)).toBe(4); // just before the <br>: a boundary of its own
    expect(offsetOf(textMap, root, 3)).toBe(5); // just after the <br>
    expect(offsetOf(textMap, bold, 1)).toBe(4);
  });

  it("knows nothing of a node outside the map", () => {
    expect(offsetOf(textMap, t("elsewhere"), 0)).toBeUndefined();
    expect(offsetOf(textMap, el("DIV", []), 0)).toBeUndefined();
    expect(offsetOf(textMap, root.childNodes[3] as FakeNode, 0)).toBeUndefined();
  });
});

describe("isBlock", () => {
  it("ends a line for block-level displays only", () => {
    for (const display of ["block", "list-item", "flex", "grid", "table", "table-cell", "flow-root", "block flow"]) expect(isBlock(display), display).toBe(true);
    for (const display of ["inline", "inline-block", "inline-flex", "inline flow-root", "ruby", "ruby-text", "contents"]) expect(isBlock(display), display).toBe(false);
  });
});
