/** @vitest-environment jsdom */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { PWA_ACTION_KEY } from "../app/pwaAction";
import { usePwaActions } from "./usePwaActions";

// ─── Helpers ──────────────────────────────────────────────────────────────────

function params(action?: string): URLSearchParams {
  const p = new URLSearchParams();
  if (action) p.set("action", action);
  return p;
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe("usePwaActions", () => {
  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    window.history.replaceState(null, "", "/");
  });

  it("returns null pwaAction when no URL param and no stored action", () => {
    const { result } = renderHook(() => usePwaActions(params()));
    expect(result.current.pwaAction).toBeNull();
  });

  it("picks up a valid action from the URL search params", () => {
    const { result } = renderHook(() => usePwaActions(params("add_expense")));
    expect(result.current.pwaAction).toBe("add_expense");
  });

  it("keeps a valid URL action in the current tab until the module handles it", () => {
    renderHook(() => usePwaActions(params("start_workout")));
    expect(sessionStorage.getItem(PWA_ACTION_KEY)).toBe("start_workout");
    expect(localStorage.getItem(PWA_ACTION_KEY)).toBeNull();
  });

  it("ignores invalid URL param values", () => {
    const { result } = renderHook(() =>
      usePwaActions(params("unknown_action")),
    );
    expect(result.current.pwaAction).toBeNull();
  });

  it("falls back to the pending tab action when URL param is absent", () => {
    sessionStorage.setItem(PWA_ACTION_KEY, "add_meal");
    const { result } = renderHook(() => usePwaActions(params()));
    expect(result.current.pwaAction).toBe("add_meal");
  });

  it("ignores an invalid storage action", () => {
    sessionStorage.setItem(PWA_ACTION_KEY, "bogus");
    const { result } = renderHook(() => usePwaActions(params()));
    expect(result.current.pwaAction).toBeNull();
  });

  it("clearPwaAction removes the pending action so remount cannot reopen the form", () => {
    sessionStorage.setItem(PWA_ACTION_KEY, "add_habit");
    localStorage.setItem(PWA_ACTION_KEY, "add_habit");
    const { result, unmount } = renderHook(() => usePwaActions(params()));
    expect(result.current.pwaAction).toBe("add_habit");
    act(() => {
      result.current.clearPwaAction();
    });
    expect(result.current.pwaAction).toBeNull();
    expect(sessionStorage.getItem(PWA_ACTION_KEY)).toBeNull();
    expect(localStorage.getItem(PWA_ACTION_KEY)).toBeNull();
    unmount();
    const reopened = renderHook(() => usePwaActions(params()));
    expect(reopened.result.current.pwaAction).toBeNull();
  });

  it("setPwaAction updates pwaAction to the given value", () => {
    const { result } = renderHook(() => usePwaActions(params()));
    act(() => {
      result.current.setPwaAction("add_meal_photo");
    });
    expect(result.current.pwaAction).toBe("add_meal_photo");
    expect(sessionStorage.getItem(PWA_ACTION_KEY)).toBe("add_meal_photo");
  });

  it("exposes the full set of valid actions", () => {
    const { result } = renderHook(() => usePwaActions(params()));
    expect(result.current.validActions.has("add_expense")).toBe(true);
    expect(result.current.validActions.has("start_workout")).toBe(true);
    expect(result.current.validActions.has("add_meal")).toBe(true);
    expect(result.current.validActions.has("add_meal_photo")).toBe(true);
    expect(result.current.validActions.has("add_habit")).toBe(true);
  });

  it("URL action takes precedence over stored action", () => {
    sessionStorage.setItem(PWA_ACTION_KEY, "add_habit");
    const { result } = renderHook(() => usePwaActions(params("add_expense")));
    expect(result.current.pwaAction).toBe("add_expense");
  });

  it("clears the handled query parameter while keeping URL and router state", () => {
    const state = { idx: 1, key: "log" };
    window.history.replaceState(
      state,
      "",
      "/nutrition/log?action=add_meal&source=pwa#day",
    );
    const { result } = renderHook(() => usePwaActions(params("add_meal")));

    act(() => result.current.clearPwaAction());

    expect(window.location.pathname).toBe("/nutrition/log");
    expect(window.location.search).toBe("?source=pwa");
    expect(window.location.hash).toBe("#day");
    expect(window.history.state).toEqual(state);
  });

  it("keeps the current URL when called without an action to acknowledge", () => {
    window.history.replaceState(
      null,
      "",
      "/nutrition/log?action=other&source=pwa",
    );
    const { result } = renderHook(() => usePwaActions(params("other")));
    expect(result.current.pwaAction).toBeNull();

    act(() => result.current.clearPwaAction());

    expect(window.location.search).toBe("?action=other&source=pwa");
  });

  it("clears the tab action even when the browser rejects changing history", () => {
    window.history.replaceState(null, "", "/nutrition/log?action=add_meal");
    const { result } = renderHook(() => usePwaActions(params("add_meal")));
    const replace = vi
      .spyOn(window.history, "replaceState")
      .mockImplementationOnce(() => {
        throw new DOMException("blocked", "SecurityError");
      });
    try {
      act(() => result.current.clearPwaAction());
      expect(result.current.pwaAction).toBeNull();
      expect(sessionStorage.getItem(PWA_ACTION_KEY)).toBeNull();
    } finally {
      replace.mockRestore();
    }
  });
});
