// What the toolbar popup shows (AgDR-0027).
import { describe, expect, it } from "vitest";
import { popupView, type PopupFacts } from "../src/popup/popup-model.ts";
import type { StatusReply } from "../src/shared/messages.ts";
import { DEFAULT_SETTINGS } from "../src/shared/settings.ts";

const HOST = "mail.example.com";
const ISOLATED = `⁨${HOST}⁩`;
const facts = (more: Partial<PopupFacts> = {}): PopupFacts => ({
  page: { host: HOST },
  settings: DEFAULT_SETTINGS,
  access: true,
  status: undefined,
  ...more,
});
const status = (statuses: StatusReply["statuses"], started = true): StatusReply => ({ type: "status", started, statuses, checks: 1 });
const AR = { message: "popupArabic" };
const EN = { message: "popupEnglish" };

describe("popupView: the page and its switches", () => {
  it("says a site is checked, with both switches on", () => {
    const view = popupView(facts());
    expect(view.state).toEqual({ name: "popupOnHere", substitutions: [ISOLATED] });
    expect(view.site).toEqual({ host: HOST, label: { name: "popupSiteSwitch", substitutions: [ISOLATED] }, on: true, enabled: true });
    expect(view.everywhere).toBe(true);
    expect(view.askAccess).toBe(false);
  });

  it("says a site switched off is off, with its switch off", () => {
    const view = popupView(facts({ settings: { ...DEFAULT_SETTINGS, disabledHosts: [HOST] } }));
    expect(view.state).toEqual({ name: "popupOffHere", substitutions: [ISOLATED] });
    expect(view.site?.on).toBe(false);
  });

  it("says checking is off everywhere, and greys the site's switch", () => {
    const view = popupView(facts({ settings: { ...DEFAULT_SETTINGS, enabled: false } }));
    expect(view.state).toEqual({ name: "popupOffEverywhere" });
    expect(view.everywhere).toBe(false);
    expect(view.site).toMatchObject({ on: true, enabled: false });
  });

  it("shows no site switch on a page without a host name", () => {
    const view = popupView(facts({ page: { host: "" } }));
    expect(view.state).toEqual({ name: "popupOn" });
    expect(view.site).toBeUndefined();
  });

  it("says the extension can't run on a page whose content script didn't answer", () => {
    const view = popupView(facts({ page: undefined }));
    expect(view.state).toEqual({ name: "popupCantRun" });
    expect(view.site).toBeUndefined();
    expect(view.everywhere).toBe(true); // the switch for everywhere still works
  });

  it("says it has no site access on a page that didn't answer when the browser withholds it, and asks for it", () => {
    const view = popupView(facts({ access: false, page: undefined }));
    expect(view.state).toEqual({ name: "popupNoAccess" });
    expect(view.askAccess).toBe(true);
    expect(view.site).toBeUndefined();
  });

  it("keeps a page that answered as it is when the browser grants only some sites, and still asks for all", () => {
    const view = popupView(facts({ access: false }));
    expect(view.state).toEqual({ name: "popupOnHere", substitutions: [ISOLATED] });
    expect(view.site?.on).toBe(true);
    expect(view.askAccess).toBe(true);
  });
});

describe("popupView: the checkers", () => {
  it("says they start with the first check when the host hasn't answered or hasn't started them", () => {
    expect(popupView(facts()).checkers).toEqual([{ name: "popupNotStarted" }]);
    expect(popupView(facts({ status: status([], false) })).checkers).toEqual([{ name: "popupNotStarted" }]);
  });

  it("gives each language ready or loading", () => {
    expect(popupView(facts({ status: status([{ type: "ready", lang: "en", loadMs: 10 }]) })).checkers).toEqual([
      { name: "popupLoading", substitutions: [AR] },
      { name: "popupReady", substitutions: [EN] },
    ]);
  });

  it("says a language that failed to load isn't checked, and why", () => {
    const view = popupView(facts({ status: status([{ type: "load-error", lang: "ar", message: "model.onnx failed its hash check" }, { type: "ready", lang: "en", loadMs: 5 }]) }));
    expect(view.checkers).toEqual([
      { name: "popupFailed", substitutions: [AR, "model.onnx failed its hash check"] },
      { name: "popupReady", substitutions: [EN] },
    ]);
  });

  it("adds a line for a deep check that failed while the quick check works", () => {
    const view = popupView(
      facts({
        status: status([
          { type: "ready", lang: "ar", loadMs: 5 },
          { type: "load-error", lang: "ar", part: "deep", message: "no WebGPU or WASM threads" },
          { type: "ready", lang: "en", loadMs: 5 },
        ]),
      }),
    );
    expect(view.checkers).toEqual([
      { name: "popupReady", substitutions: [AR] },
      { name: "popupDeepFailed", substitutions: [AR, "no WebGPU or WASM threads"] },
      { name: "popupReady", substitutions: [EN] },
    ]);
  });
});
