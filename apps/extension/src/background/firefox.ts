// Firefox's event page is both the background and the checker host (AgDR-0018). Its scripts
// would share one global scope, so it is this one module, built as one bundle (AgDR-0022).
import "./background.ts";
import "../host/host.ts";
