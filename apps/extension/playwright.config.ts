// End-to-end tests of the built extension (AgDR-0022): run `npm run build`, then `npm run test:e2e`.
// Each test launches Chromium with dist/chrome loaded (e2e/fixtures.ts), so there are no projects here.
import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  timeout: 60_000,
  expect: { timeout: 15_000 },
  workers: 1,
  forbidOnly: Boolean(process.env["CI"]),
  reporter: process.env["CI"] ? [["github"], ["list"]] : "list",
  use: { trace: "retain-on-failure" },
});
