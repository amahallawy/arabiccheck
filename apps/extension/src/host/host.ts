// The checker host: Chrome / Edge's offscreen document (host.html), and on Firefox part of
// the event page (AgDR-0018). Part C adds the ports, the sessions and the module worker,
// which it starts from checker-worker.js. It uses only `runtime`: an offscreen document can
// use nothing else, so settings reach it in the messages.
export {};
