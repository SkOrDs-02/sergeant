/** @vitest-environment jsdom */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { renderHook, act, cleanup } from "@testing-library/react";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { useLocale } from "./useLocale";

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  // Reset URL between tests so query-param leak doesn't bleed.
  window.history.replaceState({}, "", "/");
});

beforeEach(() => {
  window.localStorage.clear();
  window.history.replaceState({}, "", "/");
});

/**
 * Contract tests for `useLocale`. Lock the resolution priority chain
 * (URL > localStorage > default) and the persist-on-set behavior so future
 * Stripe-redirect / marketing-link flows don't drift the contract.
 */
describe("useLocale", () => {
  it("defaults to 'uk' with no URL param and no localStorage", () => {
    const { result } = renderHook(() => useLocale());
    expect(result.current.locale).toBe("uk");
    // Sanity: messages object resolves
    expect(result.current.messages.auth).toBeDefined();
  });

  it("reads ?lang=en from URL on initial render", () => {
    window.history.replaceState({}, "", "/?lang=en");
    const { result } = renderHook(() => useLocale());
    expect(result.current.locale).toBe("en");
    const paywall = result.current.messages.paywall as Record<
      string,
      Record<string, string>
    >;
    expect(paywall["ai.photo"]?.["title"]).toBe(
      "Unlimited meal photos: Premium",
    );
  });

  it("keeps a supported URL locale on the next page without a language parameter", () => {
    window.history.replaceState({}, "", "/pricing?lang=en-US");
    const { unmount } = renderHook(() => useLocale());
    unmount();
    window.history.replaceState({}, "", "/pricing");

    const { result } = renderHook(() => useLocale());
    expect(result.current.locale).toBe("en");
    expect(window.localStorage.getItem("sergeant:locale")).toBe("en");
  });

  it("reads localStorage when URL has no ?lang=", () => {
    window.localStorage.setItem("sergeant:locale", "en");
    const { result } = renderHook(() => useLocale());
    expect(result.current.locale).toBe("en");
  });

  it("URL param wins over localStorage when both are present", () => {
    window.localStorage.setItem("sergeant:locale", "uk");
    window.history.replaceState({}, "", "/?lang=en");
    const { result } = renderHook(() => useLocale());
    expect(result.current.locale).toBe("en");
  });

  it("setLocale persists to localStorage", () => {
    const { result } = renderHook(() => useLocale());
    act(() => result.current.setLocale("en"));
    expect(result.current.locale).toBe("en");
    expect(window.localStorage.getItem("sergeant:locale")).toBe("en");
  });

  it("setLocale strips ?lang= from URL when present", () => {
    const historyState = { idx: 3, key: "pricing", usr: { from: "insights" } };
    window.history.replaceState(
      historyState,
      "",
      "/pricing?lang=en&source=paywall",
    );
    const { result } = renderHook(() => useLocale());
    act(() => result.current.setLocale("uk"));
    // ?lang= gone; other params preserved
    expect(window.location.search).toBe("?source=paywall");
    expect(window.history.state).toEqual(historyState);
    expect(window.localStorage.getItem("sergeant:locale")).toBe("uk");
  });

  it("ignores unsupported locale in URL and falls back to default", () => {
    window.history.replaceState({}, "", "/?lang=fr");
    const { result } = renderHook(() => useLocale());
    expect(result.current.locale).toBe("uk");
  });

  it("preserves the saved language when the URL locale is unsupported", () => {
    window.localStorage.setItem("sergeant:locale", "en");
    window.history.replaceState({}, "", "/?lang=fr");
    const { result } = renderHook(() => useLocale());
    expect(result.current.locale).toBe("en");
    expect(window.localStorage.getItem("sergeant:locale")).toBe("en");
  });

  it("accepts BCP-47 prefix (en-US → en)", () => {
    window.history.replaceState({}, "", "/?lang=en-US");
    const { result } = renderHook(() => useLocale());
    expect(result.current.locale).toBe("en");
  });

  it("updates the locale on a popstate change when the query parameter changes", () => {
    const { result } = renderHook(() => useLocale());
    expect(result.current.locale).toBe("uk");

    window.history.pushState({}, "", "/?lang=en");
    act(() => window.dispatchEvent(new PopStateEvent("popstate")));

    expect(result.current.locale).toBe("en");
    expect(window.localStorage.getItem("sergeant:locale")).toBe("en");
  });

  it("keeps the current locale when popstate resolves to the same locale", () => {
    window.history.replaceState({}, "", "/?lang=en");
    const { result } = renderHook(() => useLocale());

    window.history.pushState({}, "", "/?lang=en-US");
    act(() => window.dispatchEvent(new PopStateEvent("popstate")));

    expect(result.current.locale).toBe("en");
  });

  it("uses the most recent explicit choice when popstate removes the parameter", () => {
    window.history.replaceState({}, "", "/?lang=en");
    const { result } = renderHook(() => useLocale());

    window.history.pushState({}, "", "/");
    act(() => window.dispatchEvent(new PopStateEvent("popstate")));

    expect(result.current.locale).toBe("en");
  });

  it("falls back to uk when localStorage throws while resolving the initial locale", () => {
    const local = vi.spyOn(globalThis, "localStorage", "get");
    local.mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });

    try {
      const { result } = renderHook(() => useLocale());
      expect(result.current.locale).toBe("uk");
    } finally {
      local.mockRestore();
    }
  });

  it("saves the explicit choice even if history replacement is blocked", () => {
    window.history.replaceState({}, "", "/?lang=en");
    const { result } = renderHook(() => useLocale());
    const replace = vi.spyOn(window.history, "replaceState");
    replace.mockImplementationOnce(() => {
      throw new DOMException("blocked", "SecurityError");
    });

    try {
      act(() => result.current.setLocale("uk"));
      expect(result.current.locale).toBe("uk");
      expect(window.localStorage.getItem("sergeant:locale")).toBe("uk");
      expect(window.location.search).toBe("?lang=en");
    } finally {
      replace.mockRestore();
    }
  });

  it("renders the default locale on the server", () => {
    function LocaleProbe() {
      return useLocale().locale;
    }
    window.localStorage.setItem("sergeant:locale", "en");
    vi.stubGlobal("window", undefined);
    try {
      expect(renderToString(createElement(LocaleProbe))).toBe("uk");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
