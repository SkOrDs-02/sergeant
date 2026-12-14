import { describe, expect, it } from "vitest";

import {
  assertNoSecretViteEnv,
  findSecretLikeViteEnvNames,
} from "../../viteEnvGuard.js";

describe("sec-51: VITE_* з секретним іменем у прод-білді", () => {
  it("знаходить INTERNAL / SECRET / PRIVATE лише серед VITE_*", () => {
    expect(
      findSecretLikeViteEnvNames({
        VITE_INTERNAL_API_KEY: "k",
        VITE_STRIPE_SECRET: "s",
        VITE_PRIVATE_TOKEN: "",
        VITE_POSTHOG_KEY: "phc",
        INTERNAL_API_KEY: "server-only",
        VITE_SENTRY_DSN: "dsn",
      }),
    ).toEqual(["VITE_INTERNAL_API_KEY", "VITE_STRIPE_SECRET"]);
  });

  it("порожнє значення (`VITE_INTERNAL_API_KEY=`) не валить прод-білд", () => {
    expect(() =>
      assertNoSecretViteEnv({
        mode: "production",
        command: "build",
        env: { VITE_INTERNAL_API_KEY: "" },
        processEnv: {},
      }),
    ).not.toThrow();
  });

  it("валить build у mode=production", () => {
    expect(() =>
      assertNoSecretViteEnv({
        mode: "production",
        command: "build",
        env: { VITE_INTERNAL_API_KEY: "k" },
        processEnv: {},
      }),
    ).toThrow(/sec-51.*VITE_INTERNAL_API_KEY/);
  });

  it("валить build на Vercel навіть в іншому mode", () => {
    expect(() =>
      assertNoSecretViteEnv({
        mode: "staging",
        command: "build",
        env: {},
        processEnv: { VERCEL: "1", VITE_INTERNAL_API_KEY: "k" },
      }),
    ).toThrow(/VITE_INTERNAL_API_KEY/);
  });

  it("не чіпає dev-сервер і dev-білд", () => {
    expect(() =>
      assertNoSecretViteEnv({
        mode: "production",
        command: "serve",
        env: { VITE_INTERNAL_API_KEY: "k" },
        processEnv: {},
      }),
    ).not.toThrow();
    expect(() =>
      assertNoSecretViteEnv({
        mode: "development",
        command: "build",
        env: { VITE_INTERNAL_API_KEY: "k" },
        processEnv: {},
      }),
    ).not.toThrow();
  });

  it("пропускає чистий прод-білд", () => {
    expect(() =>
      assertNoSecretViteEnv({
        mode: "production",
        command: "build",
        env: { VITE_POSTHOG_KEY: "phc", VITE_SENTRY_DSN: "dsn" },
        processEnv: { VERCEL: "1" },
      }),
    ).not.toThrow();
  });
});
