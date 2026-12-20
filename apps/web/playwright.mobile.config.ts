import { previewURL, previewPort } from "./playwrightSession";
import { defineConfig, devices } from "@playwright/test";

// Mobile coarse-pointer UI audit lane. A dedicated config (not a project on
// playwright.ledger.config.ts) because the touch-target-floor assertions only
// hold under `pointer: coarse`, which the Pixel 5 descriptor emulates
// (isMobile + hasTouch → Chromium reports `(pointer: coarse)`). Running the
// same spec on a Desktop Chrome project would report every control below the
// 44px floor and fail spuriously. Build/preview stay VERCEL-unset so both
// resolve the same `../server/dist` outDir (see vite.config.js).
export default defineConfig({
  testDir: "./tests/mobile",
  fullyParallel: false,
  forbidOnly: !!process.env["CI"],
  retries: 0,
  workers: 1,
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: process.env["PW_BASE_URL"] || previewURL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    // Та сама ручка, що в `playwright.config.ts` (a11y): контейнерні
    // QA-середовища постачають власний Chromium і забороняють
    // `playwright install`, а його ревізія не збігається з очікуваною.
    ...(process.env["PW_CHROMIUM_PATH"]
      ? {
          launchOptions: {
            executablePath: process.env["PW_CHROMIUM_PATH"],
          },
        }
      : {}),
  },
  projects: [
    {
      name: "mobile-chromium",
      use: { ...devices["Pixel 5"] },
    },
  ],
  // Спред замість `webServer: undefined`: під `exactOptionalPropertyTypes`
  // `undefined` не є `TestConfigWebServer`, і staged-typecheck червонів на
  // кожному дотику до файлу (той самий патерн, що в `playwright.config.ts`).
  ...(process.env["PW_SKIP_WEBSERVER"]
    ? {}
    : {
        webServer: {
          command: `npm run build && npm run preview -- --port ${previewPort} --host 127.0.0.1 --strictPort`,
          url: previewURL,
          env: { VITE_E2E_SEED: "true", VITE_ENABLE_VOICE_INPUT: "1" },
          reuseExistingServer: false,
          timeout: 360_000,
          stdout: "pipe",
          stderr: "pipe",
        },
      }),
});
