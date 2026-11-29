// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import { promptRefresh } from "./outdatedPrompt";

afterEach(() => {
  delete window.__pwaUpdateReady;
});

describe("promptRefresh", () => {
  it("client_outdated піднімає pwa-update-ready один раз", () => {
    const onReady = vi.fn();
    window.addEventListener("pwa-update-ready", onReady);
    expect(promptRefresh("client_outdated")).toBe(true);
    expect(promptRefresh("client_outdated")).toBe(true);
    window.removeEventListener("pwa-update-ready", onReady);
    expect(onReady).toHaveBeenCalledTimes(1);
    expect(window.__pwaUpdateReady).toBe(true);
  });

  it("інші причини не чіпають промпт", () => {
    const onReady = vi.fn();
    window.addEventListener("pwa-update-ready", onReady);
    expect(promptRefresh("lww_conflict")).toBe(false);
    window.removeEventListener("pwa-update-ready", onReady);
    expect(onReady).not.toHaveBeenCalled();
    expect(window.__pwaUpdateReady).toBeUndefined();
  });
});
