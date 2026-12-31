/** @status Active */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ANALYTICS_EVENTS } from "@sergeant/shared/lib/analyticsEvents";

const sdk = { init: vi.fn(), register: vi.fn(), capture: vi.fn() };
const testKey = "phc_test_landing";
const view = { path: "/pytannya", locale: "uk" };
const faq = { question: "test-question", locale: "uk" };

describe("черга аналітики лендінгу", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.resetAllMocks();
    vi.stubEnv("VITE_POSTHOG_KEY", testKey);
    vi.stubEnv("VITE_POSTHOG_HOST", "");
    vi.stubEnv("VITE_APP_ENV", "");
    vi.doMock("posthog-js", () => ({ default: sdk }));
  });

  afterEach(() => {
    vi.doUnmock("posthog-js");
    vi.unstubAllEnvs();
  });

  it("не завантажує SDK і не накопичує події без ключа", async () => {
    vi.stubEnv("VITE_POSTHOG_KEY", "");
    const { initAnalytics, track } = await import("./analytics");
    initAnalytics();
    track(ANALYTICS_EVENTS.LANDING_VIEWED, view);
    await vi.dynamicImportSettled();
    expect(sdk.init).not.toHaveBeenCalled();

    vi.stubEnv("VITE_POSTHOG_KEY", testKey);
    initAnalytics();
    await vi.dynamicImportSettled();
    expect(sdk.init).toHaveBeenCalledTimes(1);
    expect(sdk.capture).not.toHaveBeenCalled();
  });

  it("один раз запускає SDK і відправляє події у порядку надходження", async () => {
    const { initAnalytics, track } = await import("./analytics");
    initAnalytics();
    initAnalytics();
    track(ANALYTICS_EVENTS.LANDING_VIEWED, view);
    track(ANALYTICS_EVENTS.LANDING_FAQ_OPENED, faq);
    expect(sdk.capture).not.toHaveBeenCalled();
    await vi.dynamicImportSettled();
    track(ANALYTICS_EVENTS.LANDING_TELEGRAM_CLICKED);

    expect(sdk.init).toHaveBeenCalledExactlyOnceWith(
      testKey,
      expect.objectContaining({
        api_host: "https://eu.i.posthog.com",
        persistence: "memory",
        person_profiles: "never",
        autocapture: false,
        capture_pageview: false,
        disable_session_recording: true,
      }),
    );
    expect(sdk.register).toHaveBeenCalledExactlyOnceWith({
      environment: "production",
    });
    expect(sdk.capture.mock.calls).toEqual([
      [ANALYTICS_EVENTS.LANDING_VIEWED, view],
      [ANALYTICS_EVENTS.LANDING_FAQ_OPENED, faq],
      [ANALYTICS_EVENTS.LANDING_TELEGRAM_CLICKED, {}],
    ]);
  });

  it("використовує хост і середовище зі збірки", async () => {
    vi.stubEnv("VITE_POSTHOG_HOST", "https://analytics.example");
    vi.stubEnv("VITE_APP_ENV", "preview");
    const { initAnalytics } = await import("./analytics");
    initAnalytics();
    await vi.dynamicImportSettled();

    expect(sdk.init).toHaveBeenCalledExactlyOnceWith(
      testKey,
      expect.objectContaining({ api_host: "https://analytics.example" }),
    );
    expect(sdk.register).toHaveBeenCalledExactlyOnceWith({
      environment: "preview",
    });
  });

  it("продовжує відправляти події, якщо одна подія з черги спричинила помилку SDK", async () => {
    sdk.capture.mockImplementationOnce(() => {
      throw new Error("Capture failed");
    });
    const { initAnalytics, track } = await import("./analytics");
    initAnalytics();
    track(ANALYTICS_EVENTS.LANDING_VIEWED, view);
    track(ANALYTICS_EVENTS.LANDING_FAQ_OPENED, faq);
    await vi.dynamicImportSettled();
    track(ANALYTICS_EVENTS.LANDING_TELEGRAM_CLICKED);

    expect(sdk.capture.mock.calls).toEqual([
      [ANALYTICS_EVENTS.LANDING_VIEWED, view],
      [ANALYTICS_EVENTS.LANDING_FAQ_OPENED, faq],
      [ANALYTICS_EVENTS.LANDING_TELEGRAM_CLICKED, {}],
    ]);
  });

  it("переживає блокування SDK без відправки подій і необробленої помилки", async () => {
    vi.doMock("posthog-js", () => {
      throw new Error("SDK blocked");
    });
    const { initAnalytics, track } = await import("./analytics");
    initAnalytics();
    track(ANALYTICS_EVENTS.LANDING_VIEWED, view);
    await vi.dynamicImportSettled();

    expect(() => track(ANALYTICS_EVENTS.LANDING_FAQ_OPENED, faq)).not.toThrow();
    expect(sdk.init).not.toHaveBeenCalled();
    expect(sdk.capture).not.toHaveBeenCalled();
  });
});
