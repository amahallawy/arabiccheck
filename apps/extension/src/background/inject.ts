// Tabs open before the extension was installed or updated have no content script, or an orphaned one, until they
// reload (design, Risks). So on install and update the background runs content.js in every frame of every tab it
// may script; the content script's own marker keeps one live copy per frame (AgDR-0024).

/** What injecting needs of the browser API. */
export interface InjectApi {
  readonly tabs: { query(query: Record<string, never>): Promise<readonly { readonly id?: number; readonly url?: string; readonly discarded?: boolean }[]> };
  readonly scripting: {
    executeScript(injection: { readonly target: { readonly tabId: number; readonly allFrames?: boolean }; readonly files: readonly string[] }): Promise<unknown>;
  };
}

/** Pages the content script runs on: the manifest's `<all_urls>` without ftp, which no current browser loads. */
const SCRIPTABLE = /^(?:https?|file):/i;
export const CONTENT_SCRIPT = "content.js";

/**
 * Runs the content script in every frame of each open tab it may run on, skipping discarded tabs (scripting one
 * would load it). A tab the browser won't let extensions script (a store page, a PDF viewer, a file page without
 * file access) refuses; that is expected, and such a tab gets the script on its next load. Resolves with how many
 * tabs took it.
 */
export async function injectIntoOpenTabs(api: InjectApi): Promise<number> {
  const tabs = await api.tabs.query({});
  const targets = tabs.flatMap((tab) => (tab.id !== undefined && tab.discarded !== true && SCRIPTABLE.test(tab.url ?? "") ? [tab.id] : []));
  const results = await Promise.allSettled(targets.map((tabId) => api.scripting.executeScript({ target: { tabId, allFrames: true }, files: [CONTENT_SCRIPT] })));
  return results.filter((result) => result.status === "fulfilled").length;
}

/** Injects into open tabs after an install or an update, not after a browser update or anything else. */
export function injectOnInstall(api: InjectApi & { readonly runtime: { readonly onInstalled: { addListener(listener: (details: { readonly reason: string }) => void): void } } }): void {
  api.runtime.onInstalled.addListener((details) => {
    if (details.reason !== "install" && details.reason !== "update") return;
    injectIntoOpenTabs(api).catch((error: unknown) => {
      // tabs.query itself failed: nothing was injected, and open tabs get the script when they reload.
      console.warn("ArabicCheck: couldn't reach open tabs:", error instanceof Error ? error.message : error);
    });
  });
}
