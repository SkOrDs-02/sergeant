// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { routeViewTransition, supportsViewTransitions } from "./viewTransition";

const matchMediaStub = (matches: boolean) =>
  vi.fn(() => ({
    matches,
    media: "",
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    onchange: null,
    dispatchEvent: vi.fn(),
  }));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  // Ensure the API is cleaned up between cases.
  delete (document as unknown as { startViewTransition?: unknown })
    .startViewTransition;
});

describe("viewTransition (R2-V-1/V-2)", () => {
  it("supportsViewTransitions reflects API presence", () => {
    expect(supportsViewTransitions()).toBe(false);
    (
      document as unknown as { startViewTransition: () => void }
    ).startViewTransition = () => {};
    expect(supportsViewTransitions()).toBe(true);
  });

  it("routeViewTransition: off without the API", () => {
    vi.stubGlobal("matchMedia", matchMediaStub(false));
    expect(routeViewTransition()).toBe(false);
  });

  it("routeViewTransition: on with the API and no motion preference", () => {
    vi.stubGlobal("matchMedia", matchMediaStub(false));
    (
      document as unknown as { startViewTransition: () => void }
    ).startViewTransition = () => {};
    expect(routeViewTransition()).toBe(true);
  });

  it("routeViewTransition: off under prefers-reduced-motion", () => {
    vi.stubGlobal("matchMedia", matchMediaStub(true));
    (
      document as unknown as { startViewTransition: () => void }
    ).startViewTransition = () => {};
    expect(routeViewTransition()).toBe(false);
  });
});
