// The settings page (AgDR-0027): the word list, with a field to add a word and a Remove button for each. It follows
// storage.onChanged, so a word added from a card shows at once. Writes go to the background, which stores them.
// options-model.ts decides what can be added. Above it, the choice between strict MSA and relaxed (AgDR-0028).
import { api } from "../shared/api.ts";
import { localize } from "../shared/localize.ts";
import { isSettingsWriteReply, type SettingsWrite } from "../shared/messages.ts";
import { isMode, parseSettings } from "../shared/settings.ts";
import { candidate, shownWords } from "./options-model.ts";

localize(document, api.i18n);

function element<T extends HTMLElement>(id: string, type: new () => T): T {
  const found = document.getElementById(id);
  if (!(found instanceof type)) throw new Error(`options.html has no #${id}`);
  return found;
}
const form = element("add", HTMLFormElement);
const input = element("word", HTMLInputElement);
const problem = element("problem", HTMLParagraphElement);
const list = element("words", HTMLUListElement);
const empty = element("empty", HTMLParagraphElement);
const modeBoxes = [...document.querySelectorAll<HTMLInputElement>('input[name="mode"]')];

/** Ticks the stored mode's choice. */
function drawMode(mode: string): void {
  for (const box of modeBoxes) box.checked = box.value === mode;
}

let words: readonly string[] = [];

function draw(): void {
  list.replaceChildren(
    ...shownWords(words).map((word) => {
      const item = document.createElement("li");
      const label = document.createElement("span");
      label.dir = "auto";
      label.textContent = word;
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = api.i18n.getMessage("optionsRemove");
      remove.setAttribute("aria-label", api.i18n.getMessage("optionsRemoveWord", `⁨${word}⁩`));
      remove.addEventListener("click", () => void write({ type: "remove-word", word }));
      item.append(label, remove);
      return item;
    }),
  );
  empty.hidden = words.length > 0;
}

async function load(): Promise<void> {
  const settings = parseSettings(await api.storage.local.get(["words", "mode"]));
  words = settings.words;
  draw();
  drawMode(settings.mode);
}

/** Sends a write to the background; true when it changed the list. */
async function write(message: SettingsWrite): Promise<boolean> {
  try {
    const reply = await api.runtime.sendMessage(message);
    return isSettingsWriteReply(reply) && reply.changed;
  } catch (error) {
    console.warn("ArabicCheck: couldn't save the word list:", error instanceof Error ? error.message : error);
    return false;
  }
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  const found = candidate(words, input.value);
  if (found === undefined) return;
  if ("problem" in found) {
    problem.textContent = api.i18n.getMessage(found.problem);
    return;
  }
  problem.textContent = "";
  void write({ type: "add-word", word: found.word }).then((changed) => {
    if (changed) input.value = "";
    else problem.textContent = api.i18n.getMessage("optionsNotSaved");
  });
});
for (const box of modeBoxes) {
  box.addEventListener("change", () => {
    const mode = box.value;
    if (!box.checked || !isMode(mode)) return;
    // Drawn again from storage after, so a refused write puts the choice back.
    void write({ type: "set-mode", mode }).then(async () => drawMode(parseSettings(await api.storage.local.get("mode")).mode));
  });
}
input.addEventListener("input", () => {
  problem.textContent = "";
});
api.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && "words" in changes) {
    words = parseSettings({ words: changes["words"]?.newValue }).words;
    draw();
  }
  if (area === "local" && "mode" in changes) drawMode(parseSettings({ mode: changes["mode"]?.newValue }).mode);
});

void load();
