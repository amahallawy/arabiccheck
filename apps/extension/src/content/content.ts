// The content script: one classic script, in every frame (AgDR-0021). In Part B it only
// answers the popup's ping, so the popup can tell a page it runs on from one it can't
// (design, Popup). Part D adds fields and text maps; nothing here reads the page.
import { api } from "../shared/api.ts";
import { isPing, type PongMessage } from "../shared/messages.ts";

api.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!isPing(message)) return undefined;
  const pong: PongMessage = { type: "pong" };
  sendResponse(pong);
  return false;
});
