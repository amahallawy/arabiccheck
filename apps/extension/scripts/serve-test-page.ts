// Serves the extension's test page for manual QA (spec FR-015): `npm run test-page -w @arabiccheck/extension`.
// Set PORT to use another port than 4180.
import { fileURLToPath } from "node:url";
import { serveStatic } from "./lib/static-server.ts";

const server = await serveStatic(fileURLToPath(new URL("../test-page/", import.meta.url)), Number(process.env["PORT"] ?? 4180));
console.log(`ArabicCheck test page: ${server.url} (Ctrl+C stops it)`);
