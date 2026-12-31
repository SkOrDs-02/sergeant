// @vitest-environment jsdom
/** @status Active */
import { act, createElement, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import { ANALYTICS_EVENTS, track } from "./lib/analytics";
import { useCurrentRoute } from "./lib/currentRoute";

vi.mock("./lib/analytics", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./lib/analytics")>()),
  track: vi.fn(),
}));

function TestPage() {
  return createElement("main", { id: "faq" }, useCurrentRoute());
}

describe("клієнтський вхід на лендінг", () => {
  let container: HTMLDivElement;
  let root: Root;
  let scrollIntoView: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.useFakeTimers({
      toFake: ["requestAnimationFrame", "cancelAnimationFrame"],
    });
    scrollIntoView = vi.fn();
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
      configurable: true,
      value: scrollIntoView,
    });
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    vi.mocked(track).mockClear();
  });

  afterEach(async () => {
    await act(() => root.unmount());
    container.remove();
    window.history.replaceState(null, "", "/");
    Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it.each([
    ["https://example.com/article", "https://example.com/article"],
    ["/prev", undefined],
    ["це не URL", undefined],
    ["", undefined],
  ])(
    "передає джерело переходу %j лише для зовнішньої адреси",
    async (ref, expected) => {
      const value =
        ref === "/prev" ? new URL(ref, window.location.origin).href : ref;
      vi.spyOn(document, "referrer", "get").mockReturnValue(value);
      await act(() =>
        root.render(createElement(App, { pathname: "/about", Page: TestPage })),
      );

      expect(container.querySelector("main")?.textContent).toBe("/about");
      expect(track).toHaveBeenCalledExactlyOnceWith(
        ANALYTICS_EVENTS.LANDING_VIEWED,
        expected
          ? { path: "/about", locale: "uk", referrer: expected }
          : { path: "/about", locale: "uk" },
      );
      expect(vi.getTimerCount()).toBe(0);
    },
  );

  it("рахує перегляд невідомої адреси як 404", async () => {
    await act(() =>
      root.render(
        createElement(App, { pathname: "/nevidoma", Page: TestPage }),
      ),
    );
    expect(track).toHaveBeenCalledExactlyOnceWith(
      ANALYTICS_EVENTS.LANDING_VIEWED,
      {
        path: "/404",
        locale: "uk",
      },
    );
  });

  it("прокручує до якоря один раз при повторному запуску ефекту в StrictMode", async () => {
    window.history.replaceState(null, "", "/#faq");
    await act(() =>
      root.render(
        createElement(
          StrictMode,
          null,
          createElement(App, { pathname: "/", Page: TestPage }),
        ),
      ),
    );
    expect(scrollIntoView).not.toHaveBeenCalled();

    vi.advanceTimersToNextFrame();
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
  });

  it("скасовує прокрутку після демонтажу сторінки", async () => {
    window.history.replaceState(null, "", "/#faq");
    await act(() =>
      root.render(createElement(App, { pathname: "/", Page: TestPage })),
    );
    await act(() => root.render(null));

    expect(vi.getTimerCount()).toBe(0);
  });

  it("спокійно пропускає якір, для якого на сторінці немає секції", async () => {
    window.history.replaceState(null, "", "/#missing");
    await act(() =>
      root.render(createElement(App, { pathname: "/", Page: TestPage })),
    );
    vi.advanceTimersToNextFrame();

    expect(scrollIntoView).not.toHaveBeenCalled();
  });
});
