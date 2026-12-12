// The background shared by Chrome / Edge's service worker (chrome.ts) and Firefox's event page
// (firefox.ts). It puts the content script into tabs open at install or update (Part D), writes the
// settings (Part E and G, AgDR-0025, AgDR-0027) and relays the `open-card` shortcut. It never receives check traffic
// (AgDR-0018); each entry adds its own `ensure-host`.
import { api } from "../shared/api.ts";
import { relayOpenCard } from "./commands.ts";
import { injectOnInstall } from "./inject.ts";
import { listenForSettings } from "./settings.ts";

// At the top level, so the listeners are there when Chrome starts the service worker for an event.
injectOnInstall(api);
listenForSettings(api);
relayOpenCard(api);
