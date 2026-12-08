// Chrome / Edge's service worker (AgDR-0018): the shared background, and `ensure-host`, which opens
// the offscreen checker host. It has no onConnect listener, so it never sees the text being checked.
import { api } from "../shared/api.ts";
import "./background.ts";
import { listenForEnsureHost, offscreenHost } from "./ensure-host.ts";

listenForEnsureHost(api.runtime, offscreenHost(api));
