import { previewURL, previewPort } from "./playwrightSession";
import { defineConfig, devices } from "@playwright/test";

/**
 * Браузерна перевірка публічних local-first PWA-регресій, яким не потрібні API
 * чи авторизований smoke-користувач. Цей контур не залежить від Docker, щоб
 * юридичні сторінки та сталість онбордингу можна було тестувати офлайн.
 */
export default defineConfig({
  testDir: "./tests/smoke",
  testMatch: /pwa-feedback-regressions\.spec\.ts/,
  fullyParallel: false,
  workers: 1,
  reporter: "list",
  use: {
    baseURL: previewURL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    // Та сама ручка, що в `playwright.config.ts` (a11y) і
    // `playwright.beta.config.ts`: контейнерні QA-середовища постачають
    // власний Chromium іншої ревізії й забороняють `playwright install`.
    // Без неї цей контур там не стартує взагалі — а саме тут тріажили
    // червоний `@critical` (аудит `web-qa-pre-beta.md` § 8).
    ...(process.env["PW_CHROMIUM_PATH"]
      ? {
          launchOptions: {
            executablePath: process.env["PW_CHROMIUM_PATH"],
          },
        }
      : {}),
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "mobile-safari", use: { ...devices["iPhone 14"] } },
  ],
  webServer: {
    command: `pnpm exec vite preview --host 127.0.0.1 --port ${previewPort} --strictPort`,
    url: previewURL,
    reuseExistingServer: false,
    timeout: 120_000,
    stdout: "pipe",
    stderr: "pipe",
  },
});
