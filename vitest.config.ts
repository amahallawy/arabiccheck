import { defineConfig } from "vitest/config";

export default defineConfig({
  // Resolve workspace packages to their TypeScript source (AgDR-0006). Setting
  // conditions replaces Vite's defaults, so they are listed again after ours.
  resolve: { conditions: ["@arabiccheck/source", "module", "browser", "development|production"] },
  ssr: { resolve: { conditions: ["@arabiccheck/source", "module", "node", "development|production"] } },
  test: {
    include: ["packages/*/test/**/*.test.ts", "apps/*/test/**/*.test.ts", "scripts/test/**/*.test.ts", "eval/test/**/*.test.ts"],
    coverage: {
      provider: "v8",
      include: [
        "packages/*/src/**/*.ts",
        "apps/*/src/**/*.ts",
        "apps/*/scripts/lib/**/*.ts",
        "scripts/lib/**/*.ts",
        "eval/src/**/*.ts",
      ],
      // The worker entries are a line or two binding serve() to the worker global; serve() is tested.
      // eval/src/run.ts is the command-line runner, exercised by `npm run eval` itself.
      // The playground's main.ts is its DOM layer, checked in the browser (AgDR-0007).
      exclude: [
        "packages/worker/src/worker.ts",
        "apps/playground/src/checker.worker.ts",
        "apps/playground/src/main.ts",
        // The service worker's entry wires logic.ts (tested) to its events; the e2e tests run it.
        "apps/playground/src/sw/sw.ts",
        // The extension's entries wire the tested modules (hub, ensure-host, host-client, fields,
        // src/shared) to the browser; the extension's e2e tests load them (AgDR-0022, AgDR-0023).
        // browser.d.ts holds only types.
        "apps/extension/src/background/{background,chrome,firefox}.ts",
        "apps/extension/src/host/{host,checker.worker,verify-fetches}.ts",
        "apps/extension/src/content/content.ts",
        // The card's DOM layer; card-model.ts (tested) decides what it shows and where (AgDR-0025).
        "apps/extension/src/content/card.ts",
        // The underlines' DOM layer; marks.ts (tested) decides what is drawn and where (AgDR-0026).
        "apps/extension/src/content/underlines.ts",
        // The popup's and options page's DOM layers; popup-model.ts and options-model.ts (tested) decide what they show (AgDR-0027).
        "apps/extension/src/popup/popup.ts",
        "apps/extension/src/options/options.ts",
        "apps/extension/src/shared/api.ts",
        "apps/extension/src/shared/browser.d.ts",
        "eval/src/run.ts",
      ],
      thresholds: { lines: 80, functions: 80, branches: 80, statements: 80 },
    },
  },
});
