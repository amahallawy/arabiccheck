// The underlines (AgDR-0019, AgDR-0026): one CSS highlight for every rich editor's marks, and for each text box a
// mirror in the card's closed shadow root, its text transparent and its marks drawn on the same glyphs. marks.ts (tested)
// decides what is drawn and where; this file is the DOM layer, run by the extension's e2e tests.
import type { Box } from "./card-model.ts";
import type { Suggestion } from "./field-checks.ts";
import { MIRROR_PROPERTIES, inputLineHeight, insetFor, intersect, paddingBox, runs, samePlace, type FieldMetrics } from "./marks.ts";

/** The highlight's name in `CSS.highlights`, and in the page's `::highlight()` rule. */
export const HIGHLIGHT = "arabiccheck";

/** How often drawn text boxes that aren't focused are checked for a move no event announced. */
const CHECK_MS = 250;
const MARK = "rgb(220 38 38)";
const MARK_BACKGROUND = "rgb(220 38 38 / 0.14)";
/** A wavy underline and a faint background: Firefox draws the background even where it skips the underline. */
const DECORATION = `text-decoration: underline wavy ${MARK} 1.5px; text-decoration-skip-ink: none; background-color: ${MARK_BACKGROUND};`;

const PAGE_STYLE = `::highlight(${HIGHLIGHT}) { ${DECORATION} }`;
const MIRROR_STYLE = `
.mirror {
  position: fixed; box-sizing: border-box; margin: 0; border: 0; overflow: hidden; pointer-events: none;
  color: transparent; background: transparent; caret-color: transparent; user-select: none;
}
.mirror[hidden] { display: none; }
.mark { ${DECORATION} }
`;

/** A field to draw: a text box with its text and suggestions, or a region with its suggestions' ranges. */
export type Drawn =
  | { readonly kind: "box"; readonly element: HTMLInputElement | HTMLTextAreaElement; readonly text: string; readonly shown: readonly Suggestion[] }
  | { readonly kind: "region"; readonly element: HTMLElement; readonly marks: readonly { readonly suggestion: Suggestion; readonly range: Range }[] };

interface Mirror {
  readonly element: HTMLInputElement | HTMLTextAreaElement;
  readonly node: HTMLElement;
  marks: { readonly suggestion: Suggestion; readonly span: HTMLElement }[];
  /** The text and marked spans it was built from: the same again keeps its nodes. */
  content: string;
  /** The ancestors that clip it, found when its content was drawn. */
  clips: Element[];
  placed: number[] | undefined;
}

export class Underlines {
  readonly #layer: (sheet: CSSStyleSheet) => HTMLElement;
  readonly #pageSheet = new CSSStyleSheet();
  readonly #mirrorSheet = new CSSStyleSheet();
  readonly #highlight = new Highlight();
  readonly #mirrors = new Map<HTMLElement, Mirror>();
  #regions = new Map<HTMLElement, readonly { readonly suggestion: Suggestion; readonly range: Range }[]>();
  readonly #resize = new ResizeObserver(() => this.place());
  #following: HTMLElement | undefined;
  #frame = 0;
  #interval: ReturnType<typeof setInterval> | undefined;

  /** `layer` gives the element mirrors go in, inside the card's shadow root, with their style sheet adopted there. */
  constructor(layer: (sheet: CSSStyleSheet) => HTMLElement) {
    this.#layer = layer;
    this.#pageSheet.replaceSync(PAGE_STYLE);
    this.#mirrorSheet.replaceSync(MIRROR_STYLE);
  }

  /** Redraws every field's marks; fields left out lose theirs. */
  draw(fields: readonly Drawn[]): void {
    const regions = new Map<HTMLElement, Drawn & { kind: "region" }>();
    const boxes = new Map<HTMLElement, Drawn & { kind: "box" }>();
    for (const field of fields) {
      if (field.kind === "region") regions.set(field.element, field);
      else boxes.set(field.element, field);
    }
    this.#drawRegions(regions);
    for (const [element, mirror] of this.#mirrors) {
      if (boxes.has(element)) continue;
      mirror.node.remove();
      this.#resize.unobserve(element);
      this.#mirrors.delete(element);
    }
    for (const box of boxes.values()) this.#drawBox(box);
    // A text box can also move with no event (content above it grows): checked a few times a second while drawn.
    if (this.#mirrors.size === 0) {
      clearInterval(this.#interval);
      this.#interval = undefined;
    } else {
      this.#interval ??= setInterval(() => {
        if (document.visibilityState !== "visible") return;
        this.place();
        this.#keepStyle();
      }, CHECK_MS);
    }
    this.place();
  }

  /** Moves the mirrors to their fields' place, scroll offsets and visible part; only those that moved change. */
  place(): void {
    for (const [element, mirror] of this.#mirrors) {
      // A field the page removed takes its mirror with it.
      if (!element.isConnected) {
        mirror.node.remove();
        this.#resize.unobserve(element);
        this.#mirrors.delete(element);
        continue;
      }
      this.#place(mirror);
    }
  }

  /** Whether a region's marks lost their place: an editor replaced the text they were on, even with the same text. */
  stale(element: HTMLElement): boolean {
    return (this.#regions.get(element) ?? []).some(({ range }) => range.collapsed || !range.startContainer.isConnected || !range.endContainer.isConnected);
  }

  /** While a drawn field has focus, its place is checked on every animation frame (it can move with no event). */
  follow(element: HTMLElement | undefined): void {
    this.#following = element !== undefined && this.#mirrors.has(element) ? element : undefined;
    if (this.#following !== undefined && this.#frame === 0) this.#tick();
  }

  /** Each drawn suggestion of a field with its boxes in the viewport, as the writer sees them. */
  marksOf(element: HTMLElement): { readonly suggestion: Suggestion; readonly boxes: Box[] }[] {
    const mirror = this.#mirrors.get(element);
    if (mirror !== undefined) {
      if (mirror.node.hidden) return [];
      const visible = this.#visible(mirror);
      return mirror.marks.map(({ suggestion, span }) => ({ suggestion, boxes: shown(span.getClientRects(), visible) }));
    }
    return (this.#regions.get(element) ?? []).map(({ suggestion, range }) => ({ suggestion, boxes: shown(range.getClientRects(), undefined) }));
  }

  /** Takes every mark off the page. */
  destroy(): void {
    cancelAnimationFrame(this.#frame);
    this.#frame = 0;
    clearInterval(this.#interval);
    this.#interval = undefined;
    this.#resize.disconnect();
    for (const mirror of this.#mirrors.values()) mirror.node.remove();
    this.#mirrors.clear();
    this.#regions.clear();
    if (CSS.highlights.get(HIGHLIGHT) === this.#highlight) CSS.highlights.delete(HIGHLIGHT);
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter((sheet) => sheet !== this.#pageSheet);
  }

  #drawRegions(regions: ReadonlyMap<HTMLElement, Drawn & { kind: "region" }>): void {
    this.#highlight.clear();
    this.#regions = new Map([...regions].map(([element, field]) => [element, field.marks]));
    for (const field of regions.values()) for (const { range } of field.marks) this.#highlight.add(range);
    this.#keepStyle();
  }

  /** The page may replace its adopted sheets, or register another highlight under this name: both are put back. */
  #keepStyle(): void {
    if (this.#highlight.size === 0) return;
    if (!document.adoptedStyleSheets.includes(this.#pageSheet)) document.adoptedStyleSheets = [...document.adoptedStyleSheets, this.#pageSheet];
    if (CSS.highlights.get(HIGHLIGHT) !== this.#highlight) CSS.highlights.set(HIGHLIGHT, this.#highlight);
  }

  #drawBox(field: Drawn & { kind: "box" }): void {
    const { element } = field;
    let mirror = this.#mirrors.get(element);
    if (mirror === undefined) {
      const node = document.createElement("div");
      node.className = "mirror";
      node.setAttribute("aria-hidden", "true");
      this.#layer(this.#mirrorSheet).append(node);
      mirror = { element, node, marks: [], content: "", clips: [], placed: undefined };
      this.#mirrors.set(element, mirror);
      this.#resize.observe(element);
    }
    copyStyle(element, mirror.node);
    mirror.clips = clippingAncestors(element);
    mirror.placed = undefined;
    const drawnRuns = runs(field.text, field.shown);
    const content = JSON.stringify([field.text, drawnRuns.map((run) => (run.mark === undefined ? 0 : run.text.length))]);
    if (content === mirror.content) {
      // The same text and spans: the nodes stay, and each mark takes its suggestion as now shown.
      const shownMarks = drawnRuns.flatMap((run) => (run.mark === undefined ? [] : [run.mark]));
      mirror.marks = mirror.marks.map((mark, i) => ({ suggestion: shownMarks[i] ?? mark.suggestion, span: mark.span }));
      return;
    }
    mirror.content = content;
    const marks: Mirror["marks"] = [];
    const nodes: Node[] = [];
    for (const run of drawnRuns) {
      if (run.mark === undefined) {
        nodes.push(document.createTextNode(run.text));
        continue;
      }
      const span = document.createElement("span");
      span.className = "mark";
      span.textContent = run.text;
      marks.push({ suggestion: run.mark, span });
      nodes.push(span);
    }
    // A last empty line still has a height in the field: without a character on it the mirror would scroll less.
    if (field.text.endsWith("\n")) nodes.push(document.createTextNode("\u200b"));
    mirror.node.replaceChildren(...nodes);
    mirror.marks = marks;
  }

  #place(mirror: Mirror): void {
    const { element, node } = mirror;
    const rect = element.getBoundingClientRect();
    const box = paddingBox(metricsOf(element, rect));
    const visible = this.#visible(mirror);
    // A mark in the wrong place costs more than a missing one: no mirror over a field the page hides, or one drawn
    // scaled or turned (a transform or CSS zoom), which the mirror's own layout can't follow.
    const shows = showsText(element);
    const zoom = (element as Element & { readonly currentCSSZoom?: number }).currentCSSZoom ?? 1;
    const scaled = zoom !== 1 || Math.abs(rect.width - element.offsetWidth) > 1 || Math.abs(rect.height - element.offsetHeight) > 1;
    const key = [box.left, box.top, box.right, box.bottom, element.scrollLeft, element.scrollTop, shows ? 1 : 0, scaled ? 1 : 0, ...(visible === undefined ? [] : [visible.left, visible.top, visible.right, visible.bottom])];
    if (samePlace(mirror.placed, key)) return;
    mirror.placed = key;
    const inset = !shows || scaled || (rect.width === 0 && rect.height === 0) ? undefined : insetFor(box, visible);
    node.hidden = inset === undefined || mirror.marks.length === 0;
    if (node.hidden) return;
    node.style.left = `${box.left}px`;
    node.style.top = `${box.top}px`;
    node.style.width = `${box.right - box.left}px`;
    node.style.height = `${box.bottom - box.top}px`;
    node.style.clipPath = inset ?? "";
    if (element instanceof HTMLInputElement) {
      const style = getComputedStyle(element);
      node.style.lineHeight = inputLineHeight(box.bottom - box.top, parseFloat(style.paddingTop), parseFloat(style.paddingBottom));
    }
    node.scrollLeft = element.scrollLeft;
    node.scrollTop = element.scrollTop;
  }

  /**
   * The part of the window the field's ancestors let it show, and the part of the field that shows text: an input cuts
   * its text at its content box, inside the padding, where a textarea cuts at its padding box.
   */
  #visible(mirror: Mirror): Box | undefined {
    const view = { left: 0, top: 0, right: document.documentElement.clientWidth || window.innerWidth, bottom: document.documentElement.clientHeight || window.innerHeight };
    const boxes = [view, ...mirror.clips.map((clip) => paddingBox({ rect: clip.getBoundingClientRect(), clientLeft: clip.clientLeft, clientTop: clip.clientTop, clientWidth: clip.clientWidth, clientHeight: clip.clientHeight }))];
    const { element } = mirror;
    if (element instanceof HTMLInputElement) {
      const padding = paddingBox(metricsOf(element, element.getBoundingClientRect()));
      const style = getComputedStyle(element);
      boxes.push({
        left: padding.left + parseFloat(style.paddingLeft),
        top: padding.top + parseFloat(style.paddingTop),
        right: padding.right - parseFloat(style.paddingRight),
        bottom: padding.bottom - parseFloat(style.paddingBottom),
      });
    }
    return intersect(boxes);
  }

  #tick(): void {
    this.#frame = requestAnimationFrame(() => {
      this.#frame = 0;
      const following = this.#following;
      const mirror = following === undefined ? undefined : this.#mirrors.get(following);
      if (mirror === undefined || !following?.isConnected) return;
      this.#place(mirror);
      this.#tick();
    });
  }
}

/**
 * A text box's client metrics. Chromium gives an `<input>`'s against its inner editor (the content box), so an input's
 * padding box comes from its borders instead; inputs have no scrollbar.
 */
function metricsOf(element: HTMLInputElement | HTMLTextAreaElement, rect: DOMRect): FieldMetrics {
  if (!(element instanceof HTMLInputElement)) {
    return { rect, clientLeft: element.clientLeft, clientTop: element.clientTop, clientWidth: element.clientWidth, clientHeight: element.clientHeight };
  }
  const style = getComputedStyle(element);
  const [top, right, bottom, left] = [style.borderTopWidth, style.borderRightWidth, style.borderBottomWidth, style.borderLeftWidth].map((v) => parseFloat(v) || 0) as [number, number, number, number];
  return { rect, clientLeft: left, clientTop: top, clientWidth: Math.max(0, rect.width - left - right), clientHeight: Math.max(0, rect.height - top - bottom) };
}

function copyStyle(from: HTMLInputElement | HTMLTextAreaElement, to: HTMLElement): void {
  const style = getComputedStyle(from);
  for (const property of MIRROR_PROPERTIES) to.style.setProperty(property, style.getPropertyValue(property));
  // The language picks fonts (`system-ui`, fallbacks) and shaping; the shadow host's `all: initial` would drop it.
  to.lang = from.closest("[lang]")?.getAttribute("lang") ?? from.ownerDocument.documentElement.lang;
  if (from instanceof HTMLInputElement) {
    // One line, scrolled sideways, never wrapped; the line height that centres it is set with its place.
    to.style.setProperty("white-space", "pre");
    to.style.setProperty("overflow-wrap", "normal");
    to.style.setProperty("word-break", "normal");
  }
}

/**
 * Whether the page shows the field's text: not under `display: none`, not `visibility: hidden` (inherited, so the
 * field's own computed value says), and no ancestor at `opacity: 0`. Spelled out rather than with `checkVisibility`'s
 * options, whose names changed after the oldest browsers the extension supports.
 */
function showsText(element: Element): boolean {
  if (!element.checkVisibility() || getComputedStyle(element).visibility !== "visible") return false;
  for (let node: Element | undefined = element; node !== undefined; node = parentOf(node)) if (getComputedStyle(node).opacity === "0") return false;
  return true;
}

/** The ancestors (through shadow roots) whose overflow cuts what the field shows. */
function clippingAncestors(element: Element): Element[] {
  const clips: Element[] = [];
  for (let node = parentOf(element); node !== undefined && node !== document.documentElement && node !== document.body; node = parentOf(node)) {
    const style = getComputedStyle(node);
    if (style.overflowX !== "visible" || style.overflowY !== "visible") clips.push(node);
  }
  return clips;
}

function parentOf(element: Element): Element | undefined {
  if (element.parentElement !== null) return element.parentElement;
  const root = element.getRootNode();
  return root instanceof ShadowRoot ? root.host : undefined;
}

function shown(rects: DOMRectList, visible: Box | undefined): Box[] {
  const boxes: Box[] = [];
  for (const rect of rects) {
    if (rect.width === 0 && rect.height === 0) continue;
    const box = { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
    const cut = visible === undefined ? box : intersect([box, visible]);
    if (cut !== undefined) boxes.push(cut);
  }
  return boxes;
}
