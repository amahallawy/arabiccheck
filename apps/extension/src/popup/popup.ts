// The toolbar popup (AgDR-0027): on or off for this site and everywhere, the page's state, the checkers' status, site
// access, and the way to the word list. popup-model.ts decides what it shows; this file gathers the facts, draws them
// and sends the writes to the background, which stores them (the popup never writes storage itself).
import { api } from "../shared/api.ts";
import { localize } from "../shared/localize.ts";
import { isPong, isStatusReply, type SettingsWrite, type StatusReply } from "../shared/messages.ts";
import { parseSettings, type Settings } from "../shared/settings.ts";
import { popupView, type PopupFacts, type Text } from "./popup-model.ts";

localize(document, api.i18n);

const ALL_SITES = { origins: ["<all_urls>"] } as const;
const SETTINGS = ["enabled", "disabledHosts", "words"] as const;
/** While a checker is loading, its status is asked for again this often. */
const STATUS_MS = 1000;

function element<T extends HTMLElement>(id: string, type: new () => T): T {
  const found = document.getElementById(id);
  if (!(found instanceof type)) throw new Error(`popup.html has no #${id}`);
  return found;
}
const stateLine = element("state", HTMLParagraphElement);
const accessButton = element("access", HTMLButtonElement);
const siteRow = element("site-row", HTMLLabelElement);
const siteBox = element("site", HTMLInputElement);
const siteLabel = element("site-label", HTMLSpanElement);
const everywhereBox = element("everywhere", HTMLInputElement);
const checkerList = element("checkers", HTMLUListElement);
const optionsButton = element("options", HTMLButtonElement);

const text = ({ name, substitutions = [] }: Text): string =>
  api.i18n.getMessage(
    name,
    substitutions.map((s) => (typeof s === "string" ? s : api.i18n.getMessage(s.message))),
  );

let facts: PopupFacts | undefined;
let statusTimer: ReturnType<typeof setTimeout> | undefined;

/** The active tab's top frame, if its content script answers; nothing answers on a page extensions can't run on. */
async function pageOf(): Promise<PopupFacts["page"]> {
  const [tab] = await api.tabs.query({ active: true, currentWindow: true });
  if (tab?.id === undefined) return undefined;
  try {
    const reply = await api.tabs.sendMessage(tab.id, { type: "ping" }, { frameId: 0 });
    return isPong(reply) ? { host: reply.host } : undefined;
  } catch {
    return undefined; // no content script there: the popup says the extension can't run on this page
  }
}

/** The checker host's status; before any check has started the host, nothing answers. */
async function statusOf(): Promise<StatusReply | undefined> {
  try {
    const reply = await api.runtime.sendMessage({ type: "status" });
    return isStatusReply(reply) ? reply : undefined;
  } catch {
    return undefined; // no host yet: the popup says the checkers start with the first check
  }
}

async function settingsOf(): Promise<Settings> {
  return parseSettings(await api.storage.local.get(SETTINGS));
}

function draw(): void {
  if (facts === undefined) return;
  const view = popupView(facts);
  stateLine.textContent = text(view.state);
  accessButton.hidden = !view.askAccess;
  siteRow.hidden = view.site === undefined;
  if (view.site !== undefined) {
    siteBox.checked = view.site.on;
    siteBox.disabled = !view.site.enabled;
    siteLabel.textContent = text(view.site.label);
  }
  everywhereBox.checked = view.everywhere;
  checkerList.replaceChildren(
    ...view.checkers.map((line) => {
      const item = document.createElement("li");
      item.textContent = text(line);
      return item;
    }),
  );
  clearTimeout(statusTimer);
  if (view.checkers.some((line) => line.name === "popupLoading")) statusTimer = setTimeout(() => void refreshStatus(), STATUS_MS);
}

async function refresh(): Promise<void> {
  const [page, settings, access, status] = await Promise.all([pageOf(), settingsOf(), api.permissions.contains(ALL_SITES), statusOf()]);
  facts = { page, settings, access, status };
  draw();
}

async function refreshStatus(): Promise<void> {
  const status = await statusOf();
  if (facts !== undefined) facts = { ...facts, status };
  draw();
}

async function refreshSettings(): Promise<void> {
  const settings = await settingsOf();
  if (facts !== undefined) facts = { ...facts, settings };
  draw();
}

/** Sends a write to the background; the switches are redrawn from storage after, so a refused write puts them back. */
async function write(message: SettingsWrite): Promise<void> {
  try {
    await api.runtime.sendMessage(message);
  } catch (error) {
    console.warn("ArabicCheck: couldn't save the settings:", error instanceof Error ? error.message : error);
  }
  await refreshSettings();
}

siteBox.addEventListener("change", () => {
  const host = facts?.page?.host;
  if (host !== undefined && host !== "") void write({ type: "set-site", host, enabled: siteBox.checked });
});
everywhereBox.addEventListener("change", () => void write({ type: "set-enabled", enabled: everywhereBox.checked }));
accessButton.addEventListener("click", () => {
  // Firefox grants a permission only when asked inside the click itself, before anything is awaited.
  api.permissions.request(ALL_SITES).then(
    () => refresh(),
    (error: unknown) => console.warn("ArabicCheck: couldn't ask for site access:", error instanceof Error ? error.message : error),
  );
});
optionsButton.addEventListener("click", () => {
  api.runtime.openOptionsPage().then(
    () => window.close(),
    (error: unknown) => console.warn("ArabicCheck: couldn't open the settings:", error instanceof Error ? error.message : error),
  );
});
api.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && SETTINGS.some((key) => key in changes)) void refreshSettings();
});

void refresh();
