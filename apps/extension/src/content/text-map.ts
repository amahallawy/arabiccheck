// A `contenteditable` region's plain text, and the way back from a span of it to the DOM (design, Fields and text
// maps; AgDR-0024). Offsets are UTF-16 code units, as the checkers' spans are. The walk reads only what `MapNode`
// lists, so tests build trees from plain objects and `content.ts` passes the real DOM.

/** What the walk reads of a node. DOM nodes fit it as they are. */
export interface MapNode {
  /** 1 for an element, 3 for text; others are skipped. */
  readonly nodeType: number;
  readonly nodeName: string;
  /** A text node's text. */
  readonly data?: string;
  readonly childNodes: ArrayLike<MapNode>;
  getAttribute?(name: string): string | null;
}

export interface MapOptions {
  /** An element's computed `display`. */
  display(element: MapNode): string;
}

/** A place in the DOM, as `Range.setStart` takes it: in a text node, a code-unit offset; in an element, a child index. */
export interface Point {
  readonly node: MapNode;
  readonly offset: number;
}

/** One piece of the plain text: a text node's text, a line break, or an island the writer can't edit. */
export interface Segment {
  readonly kind: "text" | "break" | "island";
  /** The text node, or the element the break or island stands for. */
  readonly node: MapNode;
  readonly start: number;
  readonly length: number;
  /** Where the piece starts and ends in the DOM. */
  readonly before: Point;
  readonly after: Point;
}

export interface TextMap {
  readonly text: string;
  /** In text order, without gaps. */
  readonly segments: readonly Segment[];
}

/** The character a `contenteditable="false"` island becomes: never a word, so never checked. */
export const ISLAND = "￼";
const ELEMENT = 1;
const TEXT = 3;
const SKIPPED = new Set(["SCRIPT", "STYLE", "TEMPLATE", "NOSCRIPT"]);

/** Whether a computed `display` ends a line: anything but `inline*`, `ruby*` and `contents` (`none` is skipped before). */
export function isBlock(display: string): boolean {
  return !(display.startsWith("inline") || display.startsWith("ruby") || display === "contents");
}

/**
 * Builds a region's plain text: text nodes as they are (no whitespace collapsing, U+00A0 kept), each `<br>` as `\n`,
 * the edges of a block element as one `\n` (never doubling one already there, never at the very start), each
 * `contenteditable="false"` island as one U+FFFC; `display: none`, `<script>`, `<style>`, `<template>` and
 * `<noscript>` are left out. The region's own edges add nothing.
 */
export function buildTextMap(root: MapNode, options: MapOptions): TextMap {
  let text = "";
  const segments: Segment[] = [];
  const add = (kind: Segment["kind"], node: MapNode, piece: string, before: Point, after: Point): void => {
    segments.push({ kind, node, start: text.length, length: piece.length, before, after });
    text += piece;
  };
  const edge = (node: MapNode, before: Point, after: Point): void => {
    if (text !== "" && !text.endsWith("\n")) add("break", node, "\n", before, after);
  };

  const walk = (parent: MapNode): void => {
    const children = parent.childNodes;
    for (let index = 0; index < children.length; index += 1) {
      const node = children[index];
      if (node === undefined) continue;
      if (node.nodeType === TEXT) {
        const data = node.data ?? "";
        if (data !== "") add("text", node, data, { node, offset: 0 }, { node, offset: data.length });
        continue;
      }
      if (node.nodeType !== ELEMENT) continue;
      const name = node.nodeName.toUpperCase();
      if (SKIPPED.has(name)) continue;
      const outside = { before: { node: parent, offset: index }, after: { node: parent, offset: index + 1 } };
      if (name === "BR") {
        add("break", node, "\n", outside.before, outside.after);
        continue;
      }
      const display = options.display(node);
      if (display === "none") continue;
      if (node.getAttribute?.("contenteditable")?.trim().toLowerCase() === "false") {
        add("island", node, ISLAND, outside.before, outside.after);
        continue;
      }
      const block = isBlock(display);
      if (block) edge(node, outside.before, { node, offset: 0 });
      walk(node);
      if (block) edge(node, { node, offset: node.childNodes.length }, outside.after);
    }
  };

  walk(root);
  return { text, segments };
}

/** The index of the last segment that starts at or before `offset`, or -1. */
function lastStartingAtOrBefore(segments: readonly Segment[], offset: number): number {
  let low = 0;
  let high = segments.length - 1;
  let found = -1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const segment = segments[middle];
    if (segment !== undefined && segment.start <= offset) {
      found = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return found;
}

/** The segments that start at, end at or hold `offset`. */
function near(map: TextMap, offset: number): Segment[] {
  const index = lastStartingAtOrBefore(map.segments, offset);
  return [map.segments[index - 1], map.segments[index], map.segments[index + 1]].filter(
    (segment): segment is Segment => segment !== undefined && segment.start <= offset && offset <= segment.start + segment.length,
  );
}

/** Where a span starting at `offset` begins: inside or at the start of text if it can, else at a break's or island's edge. */
function startPoint(map: TextMap, offset: number): Point | undefined {
  const around = near(map, offset);
  const text = around.find((s) => s.kind === "text" && offset < s.start + s.length);
  if (text !== undefined) return { node: text.node, offset: offset - text.start };
  return around.find((s) => s.start === offset)?.before ?? around.find((s) => s.start + s.length === offset)?.after;
}

/** Where a span ending at `offset` ends: inside or at the end of text if it can, else at a break's or island's edge. */
function endPoint(map: TextMap, offset: number): Point | undefined {
  const around = near(map, offset);
  const text = around.find((s) => s.kind === "text" && offset > s.start);
  if (text !== undefined) return { node: text.node, offset: offset - text.start };
  return around.find((s) => s.start + s.length === offset)?.after ?? around.find((s) => s.start === offset)?.before;
}

/** The DOM points of the span [start, end) of the map's text, for a `Range`; undefined outside the text. */
export function pointsOf(map: TextMap, start: number, end: number): { readonly start: Point; readonly end: Point } | undefined {
  if (start < 0 || end < start || end > map.text.length || map.segments.length === 0) return undefined;
  const from = startPoint(map, start);
  const to = endPoint(map, end);
  return from === undefined || to === undefined ? undefined : { start: from, end: to };
}

/** The text offset of a DOM point (a caret), or undefined when the point isn't in the mapped text. */
export function offsetOf(map: TextMap, node: MapNode, offset: number): number | undefined {
  if (node.nodeType === TEXT) {
    const segment = map.segments.find((s) => s.kind === "text" && s.node === node);
    return segment === undefined ? undefined : segment.start + Math.min(Math.max(offset, 0), segment.length);
  }
  const boundary = map.segments.find(
    (s) => (s.before.node === node && s.before.offset === offset) || (s.after.node === node && s.after.offset === offset),
  );
  if (boundary !== undefined) return boundary.before.node === node && boundary.before.offset === offset ? boundary.start : boundary.start + boundary.length;
  // A point between children: the first mapped piece in the child after it, or the end of the one before it.
  const after = node.childNodes[offset];
  if (after !== undefined) {
    const first = map.segments.find((s) => within(s.node, after));
    if (first !== undefined) return first.start;
  }
  const before = node.childNodes[offset - 1];
  if (before !== undefined) {
    const last = map.segments.findLast((s) => within(s.node, before));
    if (last !== undefined) return last.start + last.length;
  }
  return undefined;
}

/** Whether `node` is `ancestor` or inside it. */
function within(node: MapNode, ancestor: MapNode): boolean {
  if (node === ancestor) return true;
  const children = ancestor.childNodes;
  for (let index = 0; index < children.length; index += 1) {
    const child = children[index];
    if (child !== undefined && within(node, child)) return true;
  }
  return false;
}
