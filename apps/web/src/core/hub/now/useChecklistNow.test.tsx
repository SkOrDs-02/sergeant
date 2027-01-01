// @vitest-environment jsdom
import { type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import {
  getChecklistState,
  resetAllChecklists,
  type DashboardModuleId,
} from "@sergeant/shared";
import { webKVStore } from "@shared/lib/storage/storage";
import { ToastProvider, useToast } from "@shared/hooks/useToast";

const { signalsMock } = vi.hoisted(() => ({ signalsMock: vi.fn() }));
vi.mock("../../onboarding/useChecklistSignals", () => ({
  useChecklistSignals: signalsMock,
}));

import { useChecklistNow } from "./useChecklistNow";

function wrapper({ children }: { children: ReactNode }) {
  return <ToastProvider>{children}</ToastProvider>;
}

beforeEach(() => {
  resetAllChecklists(webKVStore);
  signalsMock.mockReset().mockReturnValue({});
});
afterEach(() => resetAllChecklists(webKVStore));

describe("useChecklistNow", () => {
  it("returns no steps and does not read signals for a closed checklist", () => {
    const { result } = renderHook(() => useChecklistNow(null), { wrapper });
    expect(result.current).toEqual({ open: [], done: [] });
    expect(signalsMock).toHaveBeenCalledWith(null);
  });

  it("latches steps as data proves them and moves them from open to done", async () => {
    signalsMock.mockReturnValue({ add_expense: true });
    const { result, rerender } = renderHook(() => useChecklistNow("finyk"), {
      wrapper,
    });
    await waitFor(() =>
      expect(result.current.done.map((step) => step.id)).toContain(
        "add_expense",
      ),
    );
    expect(result.current.open).toEqual([]);
    expect(getChecklistState(webKVStore, "finyk").firstSeenAt).toBeNull();
    // A later loss of the live signal cannot undo the achieved onboarding step.
    signalsMock.mockReturnValue({});
    rerender();
    expect(result.current.open).toEqual([]);
    expect(result.current.done.map((step) => step.id)).toContain("add_expense");
  });

  it.each([
    [
      "finyk",
      { add_expense: true },
      ["set_budget", "connect_bank", "view_analytics"],
    ],
    ["nutrition", { log_meal: true }, ["photo_analysis", "daily_plan"]],
    [
      "fizruk",
      { start_workout: true },
      ["complete_workout", "set_program", "check_progress"],
    ],
    ["routine", { create_habit: true }, ["complete_habit", "three_day_streak"]],
  ] as const)(
    "один модуль %s зберігає власні незавершені кроки",
    async (moduleId, signals, expected) => {
      signalsMock.mockReturnValue(signals);
      const { result } = renderHook(() => useChecklistNow(moduleId, true), {
        wrapper,
      });
      await waitFor(() =>
        expect(result.current.open.map((s) => s.id)).toEqual(expected),
      );
    },
  );

  it("єдиний Фінік не показує Аналіз після видалення останньої витрати", async () => {
    signalsMock.mockReturnValue({ add_expense: true });
    const { result, rerender } = renderHook(
      () => useChecklistNow("finyk", true),
      { wrapper },
    );
    await waitFor(() =>
      expect(getChecklistState(webKVStore, "finyk").completedSteps).toContain(
        "add_expense",
      ),
    );
    expect(result.current.open.map((step) => step.id)).toContain(
      "view_analytics",
    );
    signalsMock.mockReturnValue({ add_expense: false });
    rerender();
    expect(result.current.open.map((step) => step.id)).toEqual([
      "set_budget",
      "connect_bank",
    ]);
  });

  it.each(["set_budget", "connect_bank"])(
    "аналітика лише з витратою й налаштуванням %s",
    async (setup) => {
      signalsMock.mockReturnValue({ [setup]: true });
      const { result } = renderHook(() => useChecklistNow("finyk"), {
        wrapper,
      });
      expect(result.current.open).toEqual([]);
      expect(getChecklistState(webKVStore, "finyk").firstSeenAt).toBeNull();
      signalsMock.mockReturnValue({ add_expense: true, [setup]: true });
      const second = renderHook(() => useChecklistNow("finyk"), { wrapper });
      await waitFor(() =>
        expect(second.result.current.open.map((s) => s.id)).toEqual([
          "view_analytics",
        ]),
      );
      expect(getChecklistState(webKVStore, "finyk").firstSeenAt).not.toBeNull();
      signalsMock.mockReturnValue({
        add_expense: true,
        [setup]: true,
        view_analytics: true,
      });
      second.rerender();
      expect(second.result.current.open).toEqual([]);
    },
  );

  it("switches module state and shows one completion toast on the transition", async () => {
    signalsMock.mockReturnValue({});
    const { result, rerender } = renderHook(
      ({ moduleId }) => [useChecklistNow(moduleId), useToast()] as const,
      {
        initialProps: { moduleId: "finyk" as DashboardModuleId },
        wrapper,
      },
    );
    signalsMock.mockReturnValue({
      add_expense: true,
      set_budget: true,
      connect_bank: true,
      view_analytics: true,
    });
    rerender({ moduleId: "finyk" });
    await waitFor(() => expect(result.current[0].done).toHaveLength(4));
    await waitFor(() =>
      expect(
        result.current[1].toasts.some((toast) =>
          String(toast.msg).includes("перші кроки виконано"),
        ),
      ).toBe(true),
    );
    rerender({ moduleId: "routine" });
    expect(result.current[0]).toEqual({ open: [], done: [] });
  });
});
