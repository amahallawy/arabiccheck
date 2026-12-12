// The suggestion card (Part E, #54; spec Story 4, FR-003, FR-004, FR-005, FR-009, FR-013; AgDR-0020, AgDR-0025):
// accept, ignore, always ignore and undo on the test page, by keyboard and by mouse, in both UI languages. The card
// sits in a closed shadow root, read over the DevTools protocol (ui.ts); Part F opens it from the underlines.
import { chromium, type BrowserContext, type Worker } from "@playwright/test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { errorsOf, expect, EXTENSION, test } from "./fixtures.ts";
import { activeId, caretIn, caretInRegion, clickMark, clickUi, marked, marks, shortcut, ui } from "./ui.ts";

declare const chrome: {
  storage: { local: { get(key: string): Promise<Record<string, unknown>> } };
};

test.describe("in an English browser", () => {
  test("accepts by keyboard in a text box: focus moves into the card, Enter accepts, Ctrl+Z undoes (FR-003, FR-004)", async ({ context, background, testPage }) => {
    const page = await context.newPage();
    const errors = errorsOf(page);
    await page.goto(testPage);
    const textarea = page.locator("#textarea");
    await caretIn(page, "#textarea", 6); // inside الى
    await marked(page, "#textarea", "الى");

    expect(await shortcut(background, page)).toEqual({ opened: true });
    const { card } = await ui(page);
    // Arabic suggestion: the card is right to left and Arabic; its labels are the UI's, English, left to right.
    expect(card).toMatchObject({ lang: "ar", dir: "rtl", label: "Suggestion", actions: { lang: "en", dir: "ltr", buttons: ["accept", "ignore", "always"], labels: ["Accept", "Ignore", "Always ignore"] } });
    expect(card?.words).toContain("الى");
    expect(card?.words).toContain("إلى");
    expect(card?.kind).toMatchObject({ lang: "en", dir: "ltr" });
    expect(card?.kind?.text).toContain("Spelling");
    expect(await activeId(page)).toBe("ARABICCHECK-UI");

    await page.keyboard.press("Enter");
    await expect(textarea).toHaveValue("ذهبت إلى المدرسه في الرياظ");
    expect(await activeId(page)).toBe("textarea");
    // The caret is after the whole fix, as typing it would leave it, though only its first letter was replaced. The text
    // changes at once; the caret moves once the editor has settled.
    await expect.poll(() => textarea.evaluate((box: HTMLTextAreaElement) => [box.selectionStart, box.selectionEnd])).toEqual([8, 8]);
    expect((await ui(page)).card).toBeNull();

    await page.keyboard.press("Control+z");
    await expect(textarea).toHaveValue("ذهبت الى المدرسه في الرياظ");
    expect(errors).toEqual([]);
  });

  test("keeps focus in the card with Tab, and Escape closes it and gives focus back to the field, unchanged", async ({ context, background, testPage }) => {
    const page = await context.newPage();
    await page.goto(testPage);
    await caretIn(page, "#textarea", 6);
    await marked(page, "#textarea", "الى");
    await shortcut(background, page);
    for (let i = 0; i < 4; i += 1) await page.keyboard.press("Tab"); // round the three buttons and on
    expect(await activeId(page)).toBe("ARABICCHECK-UI");
    await page.keyboard.press("Shift+Tab");
    expect(await activeId(page)).toBe("ARABICCHECK-UI");

    await page.keyboard.press("Escape");
    expect((await ui(page)).card).toBeNull();
    expect(await activeId(page)).toBe("textarea");
    await expect(page.locator("#textarea")).toHaveValue("ذهبت الى المدرسه في الرياظ");
    expect(await page.locator("#textarea").evaluate((element: HTMLTextAreaElement) => element.selectionStart)).toBe(6);
  });

  test("accepts in the formatted region, keeping the bold and the link, and Ctrl+Z undoes it (Story 2)", async ({ context, background, testPage }) => {
    const page = await context.newPage();
    const errors = errorsOf(page);
    await page.goto(testPage);
    const paragraph = page.locator("#formatted p");
    const original = await paragraph.innerHTML();
    await caretInRegion(page, "#formatted", "#formatted b", 1); // inside الى, which is bold
    await marked(page, "#formatted", "الى");

    expect(await shortcut(background, page)).toEqual({ opened: true });
    await page.keyboard.press("Enter");
    await expect(paragraph).toHaveText("ذهبت إلى المدرسه في الرياظ");
    // Only the word changed: the bold, the space after it and the link are as they were.
    expect(await paragraph.innerHTML()).toBe(original.replace("<b>الى</b>", "<b>إلى</b>"));
    // The caret is at the end of the bold word, so what is typed next follows the fix.
    await expect.poll(() => page.evaluate(() => {
      const selection = getSelection();
      return [selection?.isCollapsed, selection?.focusNode?.parentElement?.tagName, selection?.focusNode?.textContent, selection?.focusOffset];
    })).toEqual([true, "B", "إلى", 3]);

    await page.keyboard.press("Control+z");
    await expect(paragraph).toHaveText("ذهبت الى المدرسه في الرياظ");
    expect(await paragraph.innerHTML()).toBe(original);
    expect(errors).toEqual([]);
  });

  test("opens the card from the underline and accepts by mouse, without taking focus from the field", async ({ context, testPage }) => {
    const page = await context.newPage();
    await page.goto(testPage);
    const paragraph = page.locator("#formatted p");
    const original = await paragraph.innerHTML();
    await caretInRegion(page, "#formatted", "#formatted b", 0);
    await marked(page, "#formatted", "المدرسه");

    await clickMark(page, "#formatted", "المدرسه");
    expect((await ui(page)).card?.words).toContain("المدرسه");
    expect(await activeId(page)).toBe("formatted");
    await clickUi(page, "Accept");
    await expect(page.locator("#formatted a")).toHaveText("المدرسة");
    // The link fills the word: it stays, with the space after it.
    expect(await paragraph.innerHTML()).toBe(original.replace(">المدرسه</a>", ">المدرسة</a>"));
    expect(await activeId(page)).toBe("formatted");
  });

  test("ignores a word in its field only", async ({ context, background, testPage }) => {
    const page = await context.newPage();
    await page.goto(testPage);
    await caretIn(page, "#ignore", 6); // ذهبت الى البيت ثم الى المدرسه
    await marked(page, "#ignore", "المدرسه");
    expect(await marks(page, "#ignore")).toEqual(["الى", "الى", "المدرسه"]);

    await shortcut(background, page);
    await page.keyboard.press("Tab"); // Ignore
    await page.keyboard.press("Enter");
    await expect.poll(() => marks(page, "#ignore")).toEqual(["المدرسه"]);
    expect(await activeId(page)).toBe("ignore");

    // Another field still shows it.
    await caretIn(page, "#textarea", 0);
    await marked(page, "#textarea", "الى");
  });

  test("says when the editor undoes the fix, and leaves that field alone afterwards (FR-004, FR-014)", async ({ context, background, testPage }) => {
    const page = await context.newPage();
    await page.goto(testPage);
    // An editor that puts its text back after every edit.
    await page.evaluate(() => {
      const plain = document.querySelector("#plain");
      const original = plain?.textContent ?? "";
      plain?.addEventListener("input", () => {
        if (plain.textContent !== original) plain.textContent = original;
      });
    });
    await caretInRegion(page, "#plain", "#plain", 6);
    await marked(page, "#plain", "الى");

    await shortcut(background, page);
    await page.keyboard.press("Enter");
    await expect.poll(async () => (await ui(page)).card?.message ?? "").toContain("Couldn't apply this here");
    expect((await ui(page)).card?.actions.buttons).toEqual(["close"]);
    expect(await activeId(page)).toBe("ARABICCHECK-UI");
    await expect(page.locator("#plain")).toHaveText("ذهبت الى المدرسه في الرياظ");

    await page.keyboard.press("Enter"); // Close
    expect((await ui(page)).card).toBeNull();
    expect(await activeId(page)).toBe("plain");
    expect(await marks(page, "#plain")).toEqual([]);
  });
});

test.describe("in an Arabic browser", () => {
  test.use({ uiLanguage: "ar" });

  test("shows an English suggestion's card left to right, with Arabic labels right to left (FR-013)", async ({ context, background, testPage }) => {
    const page = await context.newPage();
    await page.goto(testPage);
    await caretIn(page, "#input", 16); // inside "form"
    await marked(page, "#input", "form");
    expect(await shortcut(background, page)).toEqual({ opened: true });
    const { card } = await ui(page);
    expect(card).toMatchObject({ lang: "en", dir: "ltr", label: "اقتراح", actions: { lang: "ar", dir: "rtl", labels: ["قبول", "تجاهل", "تجاهل دائمًا"] } });
    expect(card?.kind).toMatchObject({ lang: "ar", dir: "rtl" });
    await page.keyboard.press("Escape");
    expect(await activeId(page)).toBe("input");
  });
});

/** The browser with the extension on a profile kept on disk, so a second launch is a restart. */
function launch(profile: string): Promise<BrowserContext> {
  return chromium.launchPersistentContext(profile, {
    channel: "chromium",
    locale: "en",
    env: { ...process.env, LANGUAGE: "en" },
    args: ["--lang=en", `--disable-extensions-except=${EXTENSION}`, `--load-extension=${EXTENSION}`],
  });
}

const serviceWorker = async (context: BrowserContext): Promise<Worker> => context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
const storedWords = (background: Worker): Promise<unknown> => background.evaluate(async () => (await chrome.storage.local.get("words"))["words"]);

test("always ignore stops a word in every field, and still does after a browser restart (FR-009)", async ({ testPage }) => {
  const profile = await mkdtemp(join(tmpdir(), "arabiccheck-e2e-words-"));
  try {
    const first = await launch(profile);
    try {
      const background = await serviceWorker(first);
      const page = await first.newPage();
      await page.goto(testPage);
      await caretIn(page, "#ignore", 6);
      await marked(page, "#ignore", "المدرسه");
      await shortcut(background, page);
      await page.keyboard.press("Tab");
      await page.keyboard.press("Tab"); // Always ignore
      await page.keyboard.press("Enter");
      await expect.poll(() => storedWords(background)).toEqual(["الى"]);
      await expect.poll(() => marks(page, "#ignore")).toEqual(["المدرسه"]);

      await caretIn(page, "#textarea", 0);
      await marked(page, "#textarea", "الرياظ");
      expect(await marks(page, "#textarea")).not.toContain("الى");
    } finally {
      await first.close();
    }

    const second = await launch(profile);
    try {
      const background = await serviceWorker(second);
      expect(await storedWords(background)).toEqual(["الى"]);
      const page = await second.newPage();
      await page.goto(testPage);
      await caretIn(page, "#textarea", 0);
      await marked(page, "#textarea", "الرياظ");
      expect(await marks(page, "#textarea")).not.toContain("الى");
    } finally {
      await second.close();
    }
  } finally {
    await rm(profile, { recursive: true, force: true });
  }
});
