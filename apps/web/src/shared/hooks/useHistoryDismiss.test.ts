/** @vitest-environment jsdom */
/**
 * Last validated: 2026-09-03
 * Status: Active
 */
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { renderHook, cleanup } from "@testing-library/react";

import {
  navigateAfterDialogBack,
  takeDismissedEntryForNavigation,
  useHistoryDismiss,
} from "./useHistoryDismiss";

afterEach(cleanup);
beforeEach(() => window.history.replaceState(null, "", "/"));

/**
 * jsdom не ходить по історії по-справжньому, тож Back імітуємо так, як його
 * бачить хук: `popstate` зі станом запису, який став верхнім.
 */
function popTo(state: unknown): void {
  window.dispatchEvent(new PopStateEvent("popstate", { state }));
}

describe("useHistoryDismiss", () => {
  it.each([false, true])(
    "повторний діалог чекає на попередній Back, закритий раніше: %s",
    (closed) => {
      vi.useFakeTimers();
      const back = vi
        .spyOn(window.history, "back")
        .mockImplementation(() => {});
      const push = vi.spyOn(window.history, "pushState");
      try {
        const first = renderHook(() => useHistoryDismiss(true, vi.fn()));
        first.unmount();
        vi.advanceTimersByTime(151);
        expect(back).toHaveBeenCalledTimes(1);
        const close = vi.fn();
        const navigate = vi.fn();
        expect(navigateAfterDialogBack(navigate)).toBe(true);
        const second = renderHook(() => useHistoryDismiss(true, close));
        if (closed) second.unmount();
        window.history.replaceState(null, "");
        popTo(null);
        expect(close).not.toHaveBeenCalled();
        expect(navigate).toHaveBeenCalledTimes(1);
        expect(push).toHaveBeenCalledTimes(closed ? 1 : 2);
        if (!closed) {
          expect(window.history.state.sergeantDialog).toBeDefined();
          popTo(null);
          expect(close).toHaveBeenCalledTimes(1);
          second.unmount();
        }
        vi.runAllTimers();
        expect(back).toHaveBeenCalledTimes(1);
      } finally {
        push.mockRestore();
        back.mockRestore();
        vi.useRealTimers();
      }
    },
  );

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

  it("зберігає ключ і стан маршруту в записі діалогу", () => {
    const routeState = { idx: 3, key: "workouts", usr: { from: "dashboard" } };
    history.replaceState(routeState, "", "/fizruk/workouts");

    renderHook(() => useHistoryDismiss(true, vi.fn()));

    expect(history.state).toMatchObject({ ...routeState, idx: 4 });
  });

  it("закриває новий діалог на Back до запису старої версії", () => {
    const legacy = { sergeantDialog: 1, idx: 5 };
    history.replaceState(legacy, "");
    const onClose = vi.fn();
    renderHook(() => useHistoryDismiss(true, onClose));

    popTo(legacy);

    expect(onClose).toHaveBeenCalledOnce();
  });

  it("виконує запланований перехід, якщо браузер не доставив POP", () => {
    vi.useFakeTimers();
    const back = vi.spyOn(window.history, "back").mockImplementation(() => {});
    try {
      const dialog = renderHook(() => useHistoryDismiss(true, vi.fn()));
      dialog.unmount();
      vi.advanceTimersByTime(200);
      expect(back).toHaveBeenCalledOnce();
      const superseded = vi.fn();
      const navigate = vi.fn();
      expect(navigateAfterDialogBack(superseded)).toBe(true);
      expect(navigateAfterDialogBack(navigate)).toBe(true);

      vi.advanceTimersByTime(1000);
      popTo(null);

      expect(superseded).not.toHaveBeenCalled();
      expect(navigate).toHaveBeenCalledOnce();
    } finally {
      back.mockRestore();
      vi.useRealTimers();
    }
  });

  it.each(["route", "entry"])(
    "не викликає Back, коли навігація вже замінила %s",
    (changed) => {
      vi.useFakeTimers();
      const back = vi
        .spyOn(window.history, "back")
        .mockImplementation(() => {});
      try {
        const dialog = renderHook(() => useHistoryDismiss(true, vi.fn()));
        dialog.unmount();
        history.replaceState(
          null,
          "",
          changed === "route" ? "/routine" : location.href,
        );

        vi.advanceTimersByTime(200);

        expect(back).not.toHaveBeenCalled();
      } finally {
        back.mockRestore();
        vi.useRealTimers();
      }
    },
  );

  it("повторно відкритий список не залишає зайвий запис над батьківським", () => {
    history.replaceState({ idx: 7 }, "");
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
      expect(history.state.idx).toBe(first.idx);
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

  it("Back з третього діалогу лишає два батьківські діалоги відкритими", () => {
    const closeOuter = vi.fn();
    const closeMiddle = vi.fn();
    const closeInner = vi.fn();
    renderHook(() => useHistoryDismiss(true, closeOuter));
    renderHook(() => useHistoryDismiss(true, closeMiddle));
    const middleEntry = history.state;
    renderHook(() => useHistoryDismiss(true, closeInner));

    popTo(middleEntry);

    expect(closeInner).toHaveBeenCalledOnce();
    expect(closeMiddle).not.toHaveBeenCalled();
    expect(closeOuter).not.toHaveBeenCalled();
  });
});
