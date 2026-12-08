// The background shared by Chrome / Edge's service worker (chrome.ts) and Firefox's event page
// (firefox.ts). Part D puts the content script into tabs open at install or update; Part E adds the
// word-list writes, Part F the keyboard command. It never receives check traffic (AgDR-0018); each
// entry adds its own `ensure-host`.
import { api } from "../shared/api.ts";
import { injectOnInstall } from "./inject.ts";

// At the top level, so the listener is there when Chrome starts the service worker for the event.
injectOnInstall(api);
