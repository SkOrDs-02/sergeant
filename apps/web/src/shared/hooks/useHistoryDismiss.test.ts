/** @vitest-environment jsdom */
/**
 * Last validated: 2026-09-03
 * Status: Active
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook, cleanup } from "@testing-library/react";

import {
  navigateAfterDialogBack,
  takeDismissedEntryForNavigation,
  useHistoryDismiss,
} from "./useHistoryDismiss";

afterEach(cleanup);

/**
 * jsdom не ходить по історії по-справжньому, тож Back імітуємо так, як його
 * бачить хук: `popstate` зі станом запису, який став верхнім.
 */
function popTo(state: unknown): void {
  window.dispatchEvent(new PopStateEvent("popstate", { state }));
}

describe("useHistoryDismiss", () => {
  it.each([false, true])(
    "тап після Back чекає на POP, зміна шляху: %s",
    (moved) => {
      vi.useFakeTimers();
      const back = vi
        .spyOn(window.history, "back")
        .mockImplementation(() => {});
      const href = location.href;
      try {
        const dialog = renderHook(() => useHistoryDismiss(true, vi.fn()));
        dialog.unmount();
        vi.advanceTimersByTime(200);
        expect(back).toHaveBeenCalledTimes(1);
        vi.advanceTimersByTime(2000);
        const navigate = vi.fn();
        expect(navigateAfterDialogBack(navigate)).toBe(true);
        expect(navigate).not.toHaveBeenCalled();
        if (moved) history.replaceState(null, "", "/routine");
        popTo(null);
        vi.advanceTimersByTime(1500);
        expect(navigate).toHaveBeenCalledTimes(moved ? 0 : 1);
        expect(navigateAfterDialogBack(navigate)).toBe(false);
      } finally {
        history.replaceState(null, "", href);
        back.mockRestore();
        vi.useRealTimers();
      }
    },
  );
  it("навігація забирає лише запис уже закритого діалогу і скасовує Back", () => {
    vi.useFakeTimers();
    const back = vi.spyOn(window.history, "back").mockImplementation(() => {});
    try {
      const dialog = renderHook(() => useHistoryDismiss(true, vi.fn()));
      expect(takeDismissedEntryForNavigation()).toBe(false);
      dialog.unmount();
      expect(takeDismissedEntryForNavigation()).toBe(true);
      expect(takeDismissedEntryForNavigation()).toBe(false);
      vi.advanceTimersByTime(500);
      expect(back).not.toHaveBeenCalled();
    } finally {
      back.mockRestore();
      vi.useRealTimers();
    }
  });
  it("Back закриває діалог", () => {
    const onClose = vi.fn();
    renderHook(() => useHistoryDismiss(true, onClose));
    popTo(null);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("повторно відкритий список не залишає зайвий запис над батьківським", () => {
    const outerClose = vi.fn();
    renderHook(() => useHistoryDismiss(true, outerClose));
    const outer = history.state;
    const inner = renderHook(({ open }) => useHistoryDismiss(open, vi.fn()), {
      initialProps: { open: true },
    });
    const first = history.state;
    const push = vi.spyOn(history, "pushState");
    try {
      inner.rerender({ open: false });
      inner.rerender({ open: true });
      expect(push).not.toHaveBeenCalled();
      expect(history.state).not.toEqual(first);
      inner.rerender({ open: false });
      popTo(outer);
      expect(outerClose).not.toHaveBeenCalled();
    } finally {
      push.mockRestore();
    }
  });

  it("закриття вкладеного діалогу не закриває зовнішній", () => {
    // Пікер заняття над формою запису: вкладений відкочує СВІЙ запис історії,
    // `popstate` прилітає обом, і зовнішній мусить впізнати, що його запис
    // усе ще верхній.
    const onCloseOuter = vi.fn();
    const onCloseInner = vi.fn();
    renderHook(() => useHistoryDismiss(true, onCloseOuter));
    const outerEntry = window.history.state;
    const inner = renderHook(
      ({ open }: { open: boolean }) => useHistoryDismiss(open, onCloseInner),
      { initialProps: { open: true } },
    );
    expect(window.history.state).not.toEqual(outerEntry);

    inner.rerender({ open: false });
    popTo(outerEntry);
    expect(onCloseOuter).not.toHaveBeenCalled();
    expect(onCloseInner).not.toHaveBeenCalled();

    // А ось справжній Back тепер закриває саме зовнішній.
    popTo(null);
    expect(onCloseOuter).toHaveBeenCalledTimes(1);
  });
});
