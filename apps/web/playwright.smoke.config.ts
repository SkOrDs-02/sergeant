import { previewURL, previewPort, configureSmoke } from "./playwrightSession";
import { defineConfig, devices } from "@playwright/test";
import { HUB_USER_AUTH_STATE } from "./tests/smoke/authState";

/**
 * Smoke E2E config (separate from the a11y lane).
 *
 * This lane boots:
 *  - Postgres via docker-compose (root `docker-compose.yml`)
 *  - API server (`@sergeant/server`, :3000)
 *  - Web preview (`@sergeant/web`, :4173) built against VITE_API_BASE_URL=:3000
 *
 * Setup-project pattern: the `setup` project (`tests/smoke/auth.setup.ts`)
 * runs once before any browser-engine project, signs up a Better Auth
 * test user, and saves the post-signup browser state to
 * `tests/smoke/.auth/hub-user.json`. The chromium/webkit/mobile-safari
 * projects then inherit that state via `storageState`, so suites that
 * visit `/` or `/?module=…` (e.g. `bottom-nav.spec.ts`) start from an
 * authenticated session instead of being redirected to /sign-in.
 *
 * The auth-state path lives in the side-effect-free `tests/smoke/authState.ts`
 * (NOT `auth.setup.ts`): this config imports the constant, and a config must
 * never import a module that calls `test()`/`setup()` at load time.
 *
 * `auth.spec.ts` and `auth-webkit.spec.ts` are deliberately unaffected
 * — they target the signup flow itself, so re-using a session would
 * defeat the assertion.
 *
 * Note: env vars are read via bracket notation (`process.env["CI"]`) to
 * satisfy `noPropertyAccessFromIndexSignature`/`exactOptionalPropertyTypes`
 * when this config is type-checked in isolation (pre-commit staged-typecheck).
 */
configureSmoke();
const isCI = !!process.env["CI"];

const webServer = process.env["PW_SKIP_WEBSERVER"]
  ? undefined
  : {
      // Keep `@sergeant/server dev` in background and
      // leave `web preview` in foreground for Playwright to manage.
      command: "node ./tests/smoke/start-smoke-webserver.mjs",
      url: previewURL,
      reuseExistingServer: false,
      timeout: 360_000,
      stdout: "pipe" as const,
      stderr: "pipe" as const,
      env: {
        ...process.env,
        PW_PORT: String(previewPort),
        DATABASE_URL:
          process.env["DATABASE_URL"] ||
          "postgresql://hub:hub@127.0.0.1:5432/hub",
        BETTER_AUTH_SECRET:
          process.env["BETTER_AUTH_SECRET"] ||
          // 32+ chars, deterministic but non-production.
          "smoke_test_better_auth_secret_32_chars_min",
        AI_QUOTA_DISABLED: process.env["AI_QUOTA_DISABLED"] || "1",
        // Лейн реєструє й логінить десятки акаунтів з однієї адреси, а
        // продовий ліміт 5 чутливих auth-запитів за 60 с на IP рахує їх усі.
        // На швидкій машині три різні тести по черзі падали на «Забагато
        // спроб» (прогін full-2026-11-25); CI проходив лише тому, що
        // повільніший. Сам ліміт стережуть серверні тести, не цей лейн.
        AUTH_RATE_LIMIT_MAX: process.env["AUTH_RATE_LIMIT_MAX"] || "200",
        // sec-46: межа обовʼязкового підтвердження email, як у проді.
        // Реєстрація дає «Перевір пошту», а клік у листі відтворює
        // `tests/smoke/smokeEmailVerification.ts` smoke-секретом вище.
        EMAIL_VERIFICATION_REQUIRED_FROM:
          process.env["EMAIL_VERIFICATION_REQUIRED_FROM"] ?? "2026-01-01",
        VITE_API_BASE_URL:
          process.env["VITE_API_BASE_URL"] || "http://127.0.0.1:3000",
        ALLOWED_ORIGINS: process.env["ALLOWED_ORIGINS"] || previewURL,
        // Better Auth derives cookie domain from baseURL. Without this,
        // baseURL falls back to `http://localhost:3000`, which sets cookies
        // for `localhost`. The web preview and API both run on 127.0.0.1,
        // and browsers make XHR/fetch to http://127.0.0.1:3000 (via
        // VITE_API_BASE_URL). Chromium treats `localhost` and `127.0.0.1`
        // as the same loopback host and sends the cookie either way; WebKit
        // does not — it enforces strict hostname-based cookie scoping, so a
        // `localhost` cookie is never sent to `127.0.0.1:3000`. After
        // page.reload(), the session fetch returns 401 and WebKit redirects
        // back to /sign-in. Pinning BETTER_AUTH_URL to the 127.0.0.1 address
        // ensures the Set-Cookie hostname matches the fetch hostname on all
        // browser engines. Prod is unaffected: BETTER_AUTH_URL is already set
        // to the Railway URL in production env.
        BETTER_AUTH_URL:
          process.env["BETTER_AUTH_URL"] || "http://127.0.0.1:3000",
      },
    };

// Та сама ручка, що в `playwright.config.ts` (a11y): контейнерні QA-середовища
// постачають власний Chromium і забороняють `playwright install`. Лише для
// chromium-проєктів — webkit/mobile-safari мають лишатись на своєму движку.
const chromiumLaunch = process.env["PW_CHROMIUM_PATH"]
  ? { launchOptions: { executablePath: process.env["PW_CHROMIUM_PATH"] } }
  : {};

export default defineConfig({
  testDir: "./tests/smoke",
  fullyParallel: false,
  forbidOnly: isCI,
  retries: isCI ? 1 : 0,
  workers: 1,
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: process.env["PW_BASE_URL"] || previewURL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  // Webkit + mobile-safari додані у PR-48 (`docs/initiatives/stack-pulse-2026-05/pr-10-better-auth-security-review.md`).
  // На local запуску браузерні движки tree-shake-аються через `--project chromium` за замовчуванням
  // (див. webServer config). У CI extended-e2e.yml prov-ить webkit на nightly-cron-i; для PR-у
  // з `extended-e2e` label-ом це теж активується. Локально webkit працює тільки після `pnpm exec
  // playwright install webkit`, тож chromium лишається default-project-ом для DX.
  projects: [
    {
      // Runs `tests/smoke/auth.setup.ts` once before all browser-engine
      // projects. Produces `tests/smoke/.auth/hub-user.json` (gitignored).
      name: "setup",
      testMatch: /.*\.setup\.ts/,
      use: { ...chromiumLaunch },
    },
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        ...chromiumLaunch,
        storageState: HUB_USER_AUTH_STATE,
      },
      dependencies: ["setup"],
    },
    {
      name: "webkit",
      use: {
        ...devices["Desktop Safari"],
        storageState: HUB_USER_AUTH_STATE,
      },
      dependencies: ["setup"],
    },
    {
      name: "mobile-safari",
      use: {
        ...devices["iPhone 14"],
        storageState: HUB_USER_AUTH_STATE,
      },
      dependencies: ["setup"],
    },
  ],
  ...(webServer ? { webServer } : {}),
});
