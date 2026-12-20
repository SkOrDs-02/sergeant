import { previewURL, previewPort } from "./playwrightSession";
import { defineConfig, devices } from "@playwright/test";

/**
 * Playwright config used exclusively for the accessibility (axe-core)
 * pass. We don't run end-to-end flows here — the goal is to snapshot the
 * four major hub surfaces and fail the build on WCAG `serious` /
 * `critical` violations. See `tests/a11y/axe.spec.ts`.
 *
 * The project is currently a Vite SPA; `npm run preview` serves the
 * built assets on :4173. We let Playwright start/stop the server so
 * CI doesn't have to manage a background process by itself.
 *
 * Доступ до `process.env` — через дужки, а `webServer` і `launchOptions`
 * додаються умовним спредом: у репо `exactOptionalPropertyTypes: true`
 * плюс `noUncheckedIndexedAccess` (Hard Rule #19), тож `process.env.X`
 * і явний `undefined` в опційному полі не проходять typecheck. Файл
 * доти просто не потрапляв у staged-typecheck — його ніхто не чіпав.
 */
export default defineConfig({
  testDir: "./tests/a11y",
  testIgnore: ["**/ds-visual-qa.spec.ts"],
  fullyParallel: false,
  forbidOnly: !!process.env["CI"],
  retries: 0,
  workers: 1,
  // axe перепрогонює кожне правило на кожному елементі, тож найважчі
  // поверхні — `/routine/stats` рендерить ~365 клітинок heatmap, і кожну
  // перевіряють на контраст — упираються в дефолтні 30 с Playwright і на
  // завантаженій машині їх перевищують. Ті збої були таймаутами, ніколи не
  // асершенами (`tests/a11y/low-vision.spec.ts`, HC-прогін). Локально ці
  // тести вкладаються в ~10 с — ціна 90 с лише страховка для повільних
  // раннерів.
  timeout: 90_000,
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: process.env["PW_BASE_URL"] || previewURL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    // Та сама ручка, що в `playwright.beta.config.ts`: контейнерні
    // QA-середовища (напр. Claude Code on the web) постачають власний
    // Chromium і забороняють `playwright install`, а його ревізія не
    // збігається з очікуваною запіненою версією. Без неї a11y-гейт —
    // єдиний із лейнів, який локально там не запускається взагалі:
    // Playwright просить «run playwright install» і падає ще до тестів.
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
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  ...(process.env["PW_SKIP_WEBSERVER"]
    ? {}
    : {
        webServer: {
          command: `npm run build && npm run preview -- --port ${previewPort} --host 127.0.0.1 --strictPort`,
          url: previewURL,
          env: { VITE_E2E_SEED: "true" },
          reuseExistingServer: false,
          timeout: 180_000,
          stdout: "pipe" as const,
          stderr: "pipe" as const,
        },
      }),
});
