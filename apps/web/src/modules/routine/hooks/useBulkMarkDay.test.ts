// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { defaultRoutineState } from "@sergeant/routine-domain";
import type { RoutineState } from "../lib/types";

const DK = "2026-07-25";

const h = vi.hoisted(() => ({
  store: { current: null as unknown },
  save: vi.fn(),
  undoToast: vi.fn(),
  track: vi.fn(),
}));

vi.mock("@shared/hooks/useToast", () => ({ useToast: () => ({}) }));
vi.mock("@shared/lib/adapters/haptic", () => ({ hapticSuccess: vi.fn() }));
vi.mock("@shared/lib/ui/undoToast", () => ({ showUndoToast: h.undoToast }));
vi.mock("../../../core/observability/analytics", () => ({
  ANALYTICS_EVENTS: { ROUTINE_HABIT_CHECKED: "routine_habit_checked" },
  trackEvent: h.track,
}));
vi.mock("../../../core/observability/valueSignalAttribution", () => ({
  readSignalContext: () => ({}),
}));
vi.mock("../lib/routineStorage", () => ({
  loadRoutineState: () => h.store.current,
  saveRoutineState: (s: unknown) => {
    h.store.current = s;
    h.save(s);
    return true;
  },
  markAllScheduledHabitsComplete: (s: RoutineState, dk: string) => {
    const completions = { ...s.completions };
    let changed = false;
    for (const x of s.habits) {
      const list = completions[x.id] ?? [];
      if (list.includes(dk)) continue;
      completions[x.id] = [...list, dk];
      changed = true;
    }
    if (!changed) return s;
    const next = { ...s, completions };
    h.store.current = next;
    return next;
  },
}));

import {
  bulkMarkedHabitIds,
  revertBulkMark,
  useBulkMarkDay,
} from "./useBulkMarkDay";

function stateWith(done: Record<string, string[]>): RoutineState {
  return {
    ...defaultRoutineState(),
    habits: [
      { id: "a", name: "A", recurrence: "daily" },
      { id: "b", name: "B", recurrence: "daily" },
    ],
    completions: done,
  } as RoutineState;
}

describe("bulkMarkedHabitIds / revertBulkMark", () => {
  it("відкат знімає день лише там, де його додала масова дія", () => {
    const prev = stateWith({ a: [DK] });
    const next = stateWith({ a: [DK], b: [DK] });
    const ids = bulkMarkedHabitIds(prev, next, DK);
    expect(ids).toEqual(["b"]);
    const back = revertBulkMark(next, ids, DK);
    expect(back.completions["a"]).toEqual([DK]);
    expect(back.completions["b"]).toEqual([]);
  });

  it("повертає той самий state, якщо знімати нічого", () => {
    const s = stateWith({});
    expect(revertBulkMark(s, ["a"], DK)).toBe(s);
  });
});

describe("useBulkMarkDay", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.store.current = stateWith({ a: [DK] });
  });

  it("показує тост зі скасуванням, яке повертає попередні відмітки", () => {
    const setRoutine = vi.fn();
    const { result } = renderHook(() =>
      useBulkMarkDay({ startKey: DK, endKey: DK }, setRoutine),
    );
    act(() => result.current());

    expect(h.undoToast).toHaveBeenCalledTimes(1);
    expect(h.track).toHaveBeenCalledTimes(1);
    const { onUndo, undoLabel } = h.undoToast.mock.calls[0]![1];
    expect(undoLabel).toBe("Скасувати");

    onUndo();
    const saved = h.save.mock.calls[0]![0] as RoutineState;
    expect(saved.completions["a"]).toEqual([DK]);
    expect(saved.completions["b"]).toEqual([]);
    // Жодних хибних `undone`-подій: телеметрія лишається одним bulk-івентом.
    expect(h.track).toHaveBeenCalledTimes(1);
  });

  it("без змін не показує тост", () => {
    h.store.current = stateWith({ a: [DK], b: [DK] });
    const { result } = renderHook(() =>
      useBulkMarkDay({ startKey: DK, endKey: DK }, vi.fn()),
    );
    act(() => result.current());
    expect(h.undoToast).not.toHaveBeenCalled();
  });

  it("порожній відкат (день уже знято) нічого не пише", () => {
    const setRoutine = vi.fn();
    const { result } = renderHook(() =>
      useBulkMarkDay({ startKey: DK, endKey: DK }, setRoutine),
    );
    act(() => result.current());
    const { onUndo } = h.undoToast.mock.calls[0]![1];
    // Хтось уже зняв відмітку «b» (інша вкладка): знімати нічого.
    h.store.current = stateWith({ a: [DK], b: [] });
    h.save.mockClear();
    setRoutine.mockClear();
    onUndo();
    expect(h.save).not.toHaveBeenCalled();
    expect(setRoutine).not.toHaveBeenCalled();
  });
});
