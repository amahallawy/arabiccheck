// The background shared by Chrome / Edge's service worker (chrome.ts) and Firefox's event page
// (firefox.ts). Part E adds the word-list writes, Part F the keyboard command. It never receives
// check traffic (AgDR-0018); each entry adds its own `ensure-host`.
export {};
