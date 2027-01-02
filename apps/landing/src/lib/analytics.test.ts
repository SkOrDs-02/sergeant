// Status: Active.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sdk = vi.hoisted(() => ({
  init: vi.fn(),
  register: vi.fn(),
  capture: vi.fn(),
}));
vi.mock("posthog-js", () => ({ default: sdk }));

beforeEach(() => {
  vi.resetModules();
  sdk.init.mockReset();
  sdk.register.mockReset();
  sdk.capture.mockReset();
  vi.stubEnv("VITE_POSTHOG_KEY", undefined);
  vi.stubEnv("VITE_POSTHOG_HOST", undefined);
  vi.stubEnv("VITE_APP_ENV", undefined);
});
afterEach(() => vi.unstubAllEnvs());

describe("аналітика лендингу", () => {
  it("без ключа не ініціалізує SDK і не надсилає подій", async () => {
    const { initAnalytics, track, ANALYTICS_EVENTS } =
      await import("./analytics");
    initAnalytics();
    track(ANALYTICS_EVENTS.LANDING_VIEWED, { path: "/" });
    await vi.dynamicImportSettled();
    expect(sdk.init).not.toHaveBeenCalled();
    expect(sdk.capture).not.toHaveBeenCalled();
  });

  it("ініціалізується один раз і відсилає ранні події в порядку появи", async () => {
    vi.stubEnv("VITE_POSTHOG_KEY", "synthetic-token");
    vi.stubEnv("VITE_APP_ENV", "preview");
    vi.stubEnv("VITE_POSTHOG_HOST", "https://example.test");
    const { initAnalytics, track, ANALYTICS_EVENTS } =
      await import("./analytics");
    initAnalytics();
    track(ANALYTICS_EVENTS.LANDING_VIEWED, { path: "/guides", locale: "uk" });
    track(ANALYTICS_EVENTS.LANDING_FAQ_OPENED, { question_id: "example" });
    initAnalytics();
    expect(sdk.capture).not.toHaveBeenCalled();
    await vi.dynamicImportSettled();
    expect(sdk.init).toHaveBeenCalledExactlyOnceWith(
      "synthetic-token",
      expect.objectContaining({
        api_host: "https://example.test",
        persistence: "memory",
        capture_pageview: false,
        autocapture: false,
        disable_session_recording: true,
      }),
    );
    expect(sdk.register).toHaveBeenCalledExactlyOnceWith({
      environment: "preview",
    });
    expect(sdk.capture.mock.calls).toEqual([
      [ANALYTICS_EVENTS.LANDING_VIEWED, { path: "/guides", locale: "uk" }],
      [ANALYTICS_EVENTS.LANDING_FAQ_OPENED, { question_id: "example" }],
    ]);
    sdk.capture.mockImplementationOnce(() => {
      throw new Error("capture unavailable");
    });
    expect(() =>
      track(ANALYTICS_EVENTS.LANDING_TELEGRAM_CLICKED),
    ).not.toThrow();
  });

  it("збій ініціалізації не зупиняє код сторінки", async () => {
    vi.stubEnv("VITE_POSTHOG_KEY", "synthetic-token");
    sdk.init.mockImplementationOnce(() => {
      throw new Error("sdk unavailable");
    });
    const { initAnalytics, track, ANALYTICS_EVENTS } =
      await import("./analytics");
    initAnalytics();
    track(ANALYTICS_EVENTS.LANDING_VIEWED, { path: "/" });
    await vi.dynamicImportSettled();
    expect(sdk.register).not.toHaveBeenCalled();
    expect(sdk.capture).not.toHaveBeenCalled();
    expect(() =>
      track(ANALYTICS_EVENTS.LANDING_TELEGRAM_CLICKED),
    ).not.toThrow();
  });

  it("без явно заданого середовища використовує production і стандартний хост", async () => {
    vi.stubEnv("VITE_POSTHOG_KEY", "synthetic-token");
    const { initAnalytics } = await import("./analytics");
    initAnalytics();
    await vi.dynamicImportSettled();
    expect(sdk.init).toHaveBeenCalledExactlyOnceWith(
      "synthetic-token",
      expect.objectContaining({ api_host: "https://eu.i.posthog.com" }),
    );
    expect(sdk.register).toHaveBeenCalledExactlyOnceWith({
      environment: "production",
    });
  });
});
