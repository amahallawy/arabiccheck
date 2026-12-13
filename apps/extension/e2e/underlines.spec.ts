// The underlines (Part F, #55; spec Stories 1–3, FR-002, FR-003; AgDR-0019, AgDR-0026): every checked field's
// suggestions are marked, on the right characters, and stay there when the field scrolls, resizes or moves and when the
// page is zoomed; a click on a mark opens the card; nothing is added inside a field. "On the right characters" is
// checked in pixels: a text box's own text against its mirror's text in the same ink.
import type { Page, Worker } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { activeId, attr, clickMark, contentReady, findAll, hasClass, marked, marks, mirrorFor, ui, withDom, type DomNode, type Send } from "./ui.ts";

const TEXT_BOXES = ["#textarea", "#input", "#search", "#styled-rtl", "#styled-input"];
/** The share of a text's dark pixels that may differ between the field's text and its mirror's (see expectAligned). */
const LIMIT = 0.1;

/** Focuses each field in turn, once the content script listens, so each is checked; then leaves focus on none of them. */
async function checkAll(background: Worker, page: Page, selectors: readonly string[]): Promise<void> {
  await contentReady(background, page);
  for (const selector of selectors) await page.locator(selector).focus();
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
}

/** A field's padding box in the viewport, the part its text is drawn in (an input's from its borders). */
const paddingBoxOf = (page: Page, selector: string): Promise<{ x: number; y: number; width: number; height: number }> =>
  page.locator(selector).evaluate((element) => {
    const rect = element.getBoundingClientRect();
    if (element instanceof HTMLInputElement) {
      const style = getComputedStyle(element);
      const [top, right, bottom, left] = [style.borderTopWidth, style.borderRightWidth, style.borderBottomWidth, style.borderLeftWidth].map(parseFloat) as [number, number, number, number];
      return { x: rect.left + left, y: rect.top + top, width: rect.width - left - right, height: rect.height - top - bottom };
    }
    return { x: rect.left + element.clientLeft, y: rect.top + element.clientTop, width: element.clientWidth, height: element.clientHeight };
  });

/** Sets a node's inline style for a moment over the DevTools protocol; the function returned puts it back. */
async function restyle(send: Send, node: DomNode, extra: string): Promise<() => Promise<unknown>> {
  const { attributes } = (await send("DOM.getAttributes", { nodeId: node.nodeId })) as { attributes: string[] };
  const index = attributes.indexOf("style");
  const before = index >= 0 ? (attributes[index + 1] ?? "") : undefined;
  await send("DOM.setAttributeValue", { nodeId: node.nodeId, name: "style", value: `${before ?? ""}; ${extra}` });
  // A node the extension has redrawn meanwhile is gone, and its replacement never had the change.
  const put = (): Promise<unknown> => (before === undefined ? send("DOM.removeAttribute", { nodeId: node.nodeId, name: "style" }) : send("DOM.setAttributeValue", { nodeId: node.nodeId, name: "style", value: before }));
  return () => put().catch(() => undefined);
}

/**
 * How well a text box's mirror lies on its text: a screenshot of the field's own text (marks undecorated, the mirror's
 * ink transparent as always), then one with the field's ink transparent and the mirror's in the field's colour. Pixels
 * that differ are glyphs drawn in different places; `ink` counts the dark pixels of the first, so the text was there.
 */
async function alignment(page: Page, selector: string): Promise<{ readonly ink: number; readonly differ: number }> {
  // Two frames, so the mirrors have followed whatever the test just did.
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const clip = await paddingBoxOf(page, selector);
  const view = await page.evaluate(() => ({ width: document.documentElement.clientWidth, height: document.documentElement.clientHeight }));
  const shown = { x: Math.max(0, clip.x), y: Math.max(0, clip.y), width: 0, height: 0 };
  shown.width = Math.min(clip.x + clip.width, view.width) - shown.x;
  shown.height = Math.min(clip.y + clip.height, view.height) - shown.y;
  const colour = await page.locator(selector).evaluate((element) => getComputedStyle(element).color);
  const [own, mirrored] = await withDom(page, async (root, send) => {
    const mirror = await mirrorFor(page, root, send, selector);
    if (mirror === undefined) throw new Error(`no mirror over ${selector}`);
    const undo = [] as (() => Promise<unknown>)[];
    for (const mark of findAll(mirror, hasClass("mark"))) undo.push(await restyle(send, mark, "text-decoration: none; background: none"));
    const own = await page.screenshot({ clip: shown });
    undo.push(await restyle(send, mirror, `color: ${colour}`));
    await page.locator(selector).evaluate((element: HTMLElement) => element.style.setProperty("color", "transparent", "important"));
    const mirrored = await page.screenshot({ clip: shown });
    await page.locator(selector).evaluate((element: HTMLElement) => element.style.removeProperty("color"));
    for (const step of undo.reverse()) await step();
    return [own, mirrored];
  });
  return page.evaluate(
    async ([a, b]) => {
      const load = async (data: string): Promise<ImageData> => {
        const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
        const canvas = new OffscreenCanvas(image.width, image.height);
        const context = canvas.getContext("2d");
        if (context === null) throw new Error("no canvas");
        context.drawImage(image, 0, 0);
        return context.getImageData(0, 0, image.width, image.height);
      };
      const [first, second] = [await load(a), await load(b)];
      // Brightness, not colour: the field's own text may get subpixel (coloured) anti-aliasing and the mirror's grey.
      const light = (image: ImageData, x: number, y: number): number => {
        if (x < 0 || y < 0 || x >= image.width || y >= image.height) return 255;
        const i = (y * image.width + x) * 4;
        return ((image.data[i] ?? 0) + (image.data[i + 1] ?? 0) + (image.data[i + 2] ?? 0)) / 3;
      };
      // A dark pixel with no dark-ish pixel within one pixel in the other image: glyphs drawn somewhere else. Each layer's
      // text is snapped to the pixel grid its own way, so the same glyphs can sit up to a pixel apart; that doesn't count.
      const dark = (image: ImageData, x: number, y: number): boolean => light(image, x, y) < 128;
      const near = (image: ImageData, x: number, y: number): boolean => {
        for (let j = -1; j <= 1; j += 1) for (let i = -1; i <= 1; i += 1) if (light(image, x + i, y + j) < 192) return true;
        return false;
      };
      let ink = 0;
      let differ = 0;
      for (let y = 0; y < first.height; y += 1) {
        for (let x = 0; x < first.width; x += 1) {
          if (dark(first, x, y)) {
            ink += 1;
            if (!near(second, x, y)) differ += 1;
          }
          if (dark(second, x, y) && !near(first, x, y)) differ += 1;
        }
      }
      return { ink, differ };
    },
    [own.toString("base64"), mirrored.toString("base64")] as const,
  );
}

/**
 * The mirror lies on the field's glyphs, within a pixel: the text pixels of either image with nothing within a pixel in
 * the other are at most a tenth of the text. Measured on the test page's text boxes: in place, 0; one pixel off, under
 * 1%; two pixels off in either direction, 21% or more.
 * Tried up to three times: a late answer (the deep check) can redraw the mirror between the two screenshots, while a
 * mirror that drifts fails every time.
 */
async function expectAligned(page: Page, selector: string): Promise<void> {
  let last = { ink: 0, differ: 0 };
  for (let attempt = 0; attempt < 3; attempt += 1) {
    // A node redrawn between the DOM snapshot and its use fails the protocol call: that attempt doesn't count.
    last = await alignment(page, selector).catch(() => last);
    if (last.ink > 40 && last.differ / last.ink < LIMIT) return;
  }
  expect(last.ink, `${selector}: text to compare`).toBeGreaterThan(40);
  expect(last.differ / last.ink, `${selector}: ${last.differ} of ${last.ink} text pixels moved`).toBeLessThan(LIMIT);
}

test("marks each checked field's suggestions, and nothing in correct text (FR-002, Story 1 scenario 3)", async ({ context, background, testPage }) => {
  const page = await context.newPage();
  await page.goto(testPage);
  await checkAll(background, page, ["#correct", "#textarea", "#input", "#plain", "#formatted"]);
  await marked(page, "#textarea", "الرياظ");
  await marked(page, "#input", "recieve");
  await marked(page, "#formatted", "recieve");
  expect(await marks(page, "#textarea")).toEqual(["الى", "المدرسه", "الرياظ"]);
  expect(await marks(page, "#plain")).toEqual(["الى", "المدرسه", "الرياظ"]);
  expect(await marks(page, "#input")).toEqual(["form", "recieve"]);
  expect(await marks(page, "#formatted")).toEqual(["الى", "المدرسه", "الرياظ", "form", "recieve"]);
  expect(await marks(page, "#correct")).toEqual([]);
});

test("draws each text box's marks on the glyphs of its own text, in RTL, LTR and mixed lines and styled fields (FR-002)", async ({ context, background, testPage }) => {
  const page = await context.newPage();
  await page.goto(testPage);
  await checkAll(background, page, TEXT_BOXES);
  for (const selector of TEXT_BOXES) {
    // A mirror is drawn only while its field shows in the window.
    await page.locator(selector).scrollIntoViewIfNeeded();
    await expect.poll(async () => (await marks(page, selector)).length, { timeout: 60_000 }).toBeGreaterThan(0);
    await expectAligned(page, selector);
  }
});

test("keeps them there when the field scrolls, resizes or moves, and when the page is zoomed (FR-002)", async ({ context, background, testPage }) => {
  const page = await context.newPage();
  await page.goto(testPage);
  // A short window, so the styled fields and the first textarea show together.
  await page.setViewportSize({ width: 1000, height: 1800 });
  await checkAll(background, page, ["#styled-rtl", "#styled-input", "#textarea", "#input"]);
  for (const selector of ["#styled-rtl", "#styled-input", "#textarea"]) await expect.poll(async () => (await marks(page, selector)).length, { timeout: 60_000 }).toBeGreaterThan(0);

  // The field scrolls: down to its last line, and an RTL input to the end of its text (negative offsets in RTL).
  await page.locator("#styled-rtl").evaluate((element) => element.scrollTo({ top: element.scrollHeight }));
  await page.locator("#styled-input").evaluate((element) => element.scrollTo({ left: -element.scrollWidth }));
  await expectAligned(page, "#styled-rtl");
  await expectAligned(page, "#styled-input");

  // It resizes, which wraps its lines again.
  await page.locator("#styled-rtl").evaluate((element: HTMLElement) => (element.style.inlineSize = "65%"));
  await expectAligned(page, "#styled-rtl");

  // It moves: the page scrolls, and content above it grows with no event the mirrors hear.
  await page.evaluate(() => window.scrollBy(0, 90));
  await expectAligned(page, "#textarea");
  await page.evaluate(() => document.querySelector("header")?.insertAdjacentHTML("beforeend", '<p style="block-size: 37px">grown</p>'));
  await page.waitForTimeout(600); // the check for moves no event announced, every 250 ms
  await expectAligned(page, "#textarea");
  await expectAligned(page, "#styled-rtl");

  // The page is zoomed: fewer CSS pixels to the window, more device pixels to each.
  const session = await context.newCDPSession(page);
  await session.send("Emulation.setDeviceMetricsOverride", { width: 900, height: 900, deviceScaleFactor: 1.5, mobile: false });
  try {
    await expectAligned(page, "#textarea");
    await expectAligned(page, "#input");
  } finally {
    await session.send("Emulation.clearDeviceMetricsOverride");
  }
});

test("breaks lines as the field does when the page changes how text wraps (FR-002)", async ({ context, background, testPage }) => {
  const page = await context.newPage();
  await page.goto(testPage);
  // Inherited from the page: the mirror sits in the extension's own shadow root and must copy them.
  await page.addStyleTag({ content: "body { text-wrap: pretty; line-break: strict } #styled-rtl { text-wrap: balance; inline-size: 55% }" });
  await page.locator("#styled-rtl").scrollIntoViewIfNeeded();
  await checkAll(background, page, ["#styled-rtl"]);
  await expect.poll(async () => (await marks(page, "#styled-rtl")).length, { timeout: 60_000 }).toBeGreaterThan(0);
  await expectAligned(page, "#styled-rtl");
});

test("draws no marks over a field the page hides or scales, and none once it is removed", async ({ context, background, testPage }) => {
  const page = await context.newPage();
  await page.goto(testPage);
  await checkAll(background, page, ["#textarea"]);
  await marked(page, "#textarea", "الرياظ");
  const mirrors = (): Promise<number> => withDom(page, async (root) => findAll(root, hasClass("mirror")).length);
  const set = (style: string): Promise<void> => page.locator("#textarea").evaluate((element: HTMLElement, value) => element.setAttribute("style", value), style);

  for (const style of ["visibility: hidden", "opacity: 0", "transform: scale(0.9)", "transform: rotate(3deg)", "zoom: 1.2"]) {
    await set(style);
    await expect.poll(() => marks(page, "#textarea"), { message: style }).toEqual([]);
    await set("");
    await expect.poll(() => marks(page, "#textarea"), { message: `after ${style}` }).toEqual(["الى", "المدرسه", "الرياظ"]);
  }
  await page.locator(".field:has(#textarea) .label, .field:has(#textarea) label").first().evaluate((label) => label.closest(".field")?.querySelector("#textarea")?.remove());
  await expect.poll(mirrors).toBe(0);
});

test("cuts a text box's marks where a box that scrolls cuts the field", async ({ context, background, testPage }) => {
  const page = await context.newPage();
  await page.goto(testPage);
  await page.locator(".scroller").scrollIntoViewIfNeeded();
  await checkAll(background, page, ["#clipped"]);
  await marked(page, "#clipped", "الرياظ");
  // The mirror's `clip-path: inset(top right bottom left)`, as numbers (the browser shortens equal sides).
  const clipOf = (): Promise<number[] | undefined> =>
    withDom(page, async (root, send) => {
      const mirror = await mirrorFor(page, root, send, "#clipped");
      const inset = mirror === undefined ? undefined : /clip-path: inset\(([^)]+)\)/.exec(attr(mirror, "style") ?? "")?.[1];
      if (inset === undefined) return undefined;
      const [top = 0, right = top, bottom = top, left = right] = inset.split(" ").map(parseFloat);
      return [top, right, bottom, left];
    });
  // The scroller shows 5rem of a 9rem textarea: the mirror is cut at the scroller's bottom edge, then at both.
  const before = await clipOf();
  expect(before?.[0]).toBe(0);
  expect(before?.[2]).toBeGreaterThan(0);
  await page.locator(".scroller").evaluate((element) => element.scrollTo({ top: 40 }));
  await expect.poll(async () => (await clipOf())?.[0] ?? 0).toBeGreaterThan(0);
  expect((await clipOf())?.[2]).toBeGreaterThan(0);
});

test("opens the card from a click on a mark in a text box, without taking focus; a click beside it closes it (FR-003)", async ({ context, background, testPage }) => {
  const page = await context.newPage();
  await page.goto(testPage);
  await page.locator("#textarea").focus();
  await marked(page, "#textarea", "المدرسه");

  await clickMark(page, "#textarea", "المدرسه");
  await expect.poll(async () => (await ui(page)).card?.words ?? "").toContain("المدرسه");
  expect(await activeId(page)).toBe("textarea");

  // The start of the line, in an RTL box: its right edge, away from every mark.
  const box = await page.locator("#textarea").boundingBox();
  if (box === null) throw new Error("no box");
  await page.mouse.click(box.x + box.width - 20, box.y + box.height - 12);
  await expect.poll(async () => (await ui(page)).card).toBeNull();
  expect(await activeId(page)).toBe("textarea");
});

test("adds nothing inside fields: the page finds one element of the extension, and no style element", async ({ context, background, testPage }) => {
  const page = await context.newPage();
  await page.goto(testPage);
  const snapshot = (): Promise<{ readonly fields: string[]; readonly elements: string[] }> =>
    page.evaluate(() => ({
      fields: [...document.querySelectorAll("textarea, input, [contenteditable]")].map((field) => field.outerHTML),
      elements: [...document.querySelectorAll("*")].map((element) => element.tagName),
    }));
  const before = await snapshot();
  await checkAll(background, page, ["#textarea", "#input", "#plain", "#formatted"]);
  await marked(page, "#textarea", "الرياظ");
  await marked(page, "#formatted", "recieve");

  const after = await snapshot();
  expect(after.fields).toEqual(before.fields);
  expect(after.elements.filter((tag) => tag === "ARABICCHECK-UI")).toHaveLength(1);
  expect(after.elements.filter((tag) => tag !== "ARABICCHECK-UI")).toEqual(before.elements);
  expect(await page.evaluate(() => document.adoptedStyleSheets.length)).toBe(1);
});
