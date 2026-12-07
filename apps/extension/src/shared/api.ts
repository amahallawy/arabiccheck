// One name for the extension APIs in every browser (AgDR-0021): Firefox's `browser`, else `chrome`.
export const api: BrowserApi = globalThis.browser ?? chrome;
