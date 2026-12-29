// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { renderHook } from "@testing-library/react";
import type { Workout } from "@sergeant/fizruk-domain";

const recordMoment = vi.fn();
const routineSignal = vi.fn();
vi.mock("../lib/workoutMoments", () => ({
  recordWorkoutMoment: (...a: unknown[]) => recordMoment(...a),
}));
vi.mock("../lib/routineAutoMarkSignal", () => ({
  signalFinishedWorkoutForRoutine: (...a: unknown[]) => routineSignal(...a),
}));
const restoreDetached = vi.fn();
vi.mock("../lib/restoreWorkoutDetached", () => ({
  restoreWorkoutDetached: (w: unknown) => restoreDetached(w),
}));

import { ToastProvider, useToast } from "@shared/hooks/useToast";
import { useResolveActiveWorkout } from "./useResolveActiveWorkout";

// Справжня телеметрія: `trackEvent` пише у ring-buffer `window.__hubAnalytics`
// (відкритий поза production). Рахуємо події від початку кожного тесту.
let analyticsBase = 0;
function analyticsLog(): { eventName: string }[] {
  const log = (window as unknown as { __hubAnalytics?: unknown[] })
    .__hubAnalytics;
  return ((log ?? []) as { eventName: string }[]).slice(analyticsBase);
}
const eventCount = (name: string) =>
  analyticsLog().filter((e) => e.eventName === name).length;

function useHarness(args: Parameters<typeof useResolveActiveWorkout>[0]) {
  const resolver = useResolveActiveWorkout(args);
  return { ...resolver, toasts: useToast().toasts };
}

function workout(startedAt: string): Workout {
  return {
    id: "w-old",
    startedAt,
    endedAt: null,
    items: [],
    groups: [],
    warmup: null,
    cooldown: null,
    note: "",
  };
}
const hoursAgo = (h: number) =>
  new Date(Date.now() - h * 3_600_000).toISOString();

function setup(workouts: Workout[] = []) {
  const endWorkout = vi.fn();
  const deleteWorkout = vi.fn();
  const hook = renderHook(
    () => useHarness({ endWorkout, deleteWorkout, workouts }),
    { wrapper: ToastProvider },
  );
  const Dialog = () => <>{hook.result.current.longSessionDialog}</>;
  const view = render(<Dialog />);
  return { endWorkout, deleteWorkout, hook, view, Dialog };
}

beforeEach(() => {
  localStorage.clear();
  restoreDetached.mockClear();
  recordMoment.mockClear();
  routineSignal.mockClear();
  analyticsBase = (
    (window as unknown as { __hubAnalytics?: unknown[] }).__hubAnalytics ?? []
  ).length;
});
afterEach(cleanup);

describe("useResolveActiveWorkout", () => {
  it("не продовжує старт і не відмічає Рутину, коли годинник відстає", async () => {
    const { getCachedFizrukSqliteState, clearFizrukSqliteCache } =
      await import("../lib/sqliteReader");
    const { endWorkout, hook } = setup();
    const next = vi.fn();
    const active = workout(hoursAgo(1));
    Object.assign(getCachedFizrukSqliteState(), {
      workoutVersions: new Map([[active.id, "2099-01-01T00:00:00.000Z"]]),
    });
    try {
      act(() => hook.result.current.resolve(active, "finish", next));
      expect(endWorkout).not.toHaveBeenCalled();
      expect(next).not.toHaveBeenCalled();
      expect(recordMoment).not.toHaveBeenCalled();
      expect(routineSignal).not.toHaveBeenCalled();
    } finally {
      clearFizrukSqliteCache();
    }
  });
  it("«Завершити» звичайної сесії: одразу endWorkout і продовження", () => {
    const { endWorkout, hook } = setup();
    const next = vi.fn();
    act(() =>
      hook.result.current.resolve(workout(hoursAgo(1)), "finish", next),
    );
    expect(endWorkout).toHaveBeenCalledWith("w-old");
    expect(next).toHaveBeenCalledTimes(1);
    expect(hook.result.current.longSessionDialog).toBeNull();
  });

  it.each(["finished", "deleted", "retimed"])(
    "скасовує відкладене завершення після синхронізації (%s)",
    (change) => {
      const active = workout(hoursAgo(20));
      const list = [active];
      const { endWorkout, hook, view, Dialog } = setup(list);
      const next = vi.fn();
      act(() => hook.result.current.resolve(active, "finish", next));
      view.rerender(<Dialog />);
      expect(
        screen.getByRole("button", { name: /як є|Лишити/i }),
      ).toBeVisible();
      if (change === "deleted") list.pop();
      else
        list[0] =
          change === "finished"
            ? { ...active, endedAt: hoursAgo(19) }
            : { ...active, startedAt: hoursAgo(1) };
      hook.rerender();
      view.rerender(<Dialog />);
      expect(screen.queryByRole("button", { name: /як є|Лишити/i })).toBeNull();
      expect(endWorkout).not.toHaveBeenCalled();
      expect(next).not.toHaveBeenCalled();
      expect(routineSignal).not.toHaveBeenCalled();
      expect(recordMoment).not.toHaveBeenCalled();
    },
  );
  it("«Завершити» забутої сесії (20 год): діалог, поки без endWorkout і без старту нового", () => {
    const active = workout(hoursAgo(20));
    const { endWorkout, hook } = setup([active]);
    const next = vi.fn();
    act(() => hook.result.current.resolve(active, "finish", next));
    expect(endWorkout).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
    expect(hook.result.current.longSessionDialog).not.toBeNull();
  });

  it("дозволяє одразу повторити дію для виправленого початку", () => {
    const active = workout(hoursAgo(20));
    const list = [active];
    const { hook, endWorkout } = setup(list);
    const next = vi.fn();
    act(() => hook.result.current.resolve(active, "finish", next));
    const retimed = { ...active, startedAt: hoursAgo(1) };
    list[0] = retimed;
    hook.rerender();
    act(() => hook.result.current.resolve(retimed, "finish", next));
    expect(endWorkout).toHaveBeenCalledOnce();
    expect(next).toHaveBeenCalledOnce();
  });
  it("бере актуальний запис для Рутини, якщо під час діалогу оновили нотатку", () => {
    const active = workout(hoursAgo(20));
    const list = [active];
    const { hook, view, Dialog } = setup(list);
    const next = vi.fn();
    act(() => hook.result.current.resolve(active, "finish", next));
    const updated = { ...active, note: "оновлено" };
    list[0] = updated;
    hook.rerender();
    view.rerender(<Dialog />);
    fireEvent.click(screen.getByRole("button", { name: /як є|Лишити/i }));
    expect(routineSignal.mock.calls[0]?.[0]).toBe(updated);
    expect(next).toHaveBeenCalledOnce();
  });
  it("діалог задовгої сесії: «Лишити як є» завершує й продовжує", () => {
    const active = workout(hoursAgo(20));
    const { endWorkout, hook, view, Dialog } = setup([active]);
    const next = vi.fn();
    act(() => hook.result.current.resolve(active, "finish", next));
    view.rerender(<Dialog />);
    fireEvent.click(screen.getByRole("button", { name: /як є|Лишити/i }));
    expect(endWorkout).toHaveBeenCalledWith("w-old");
    expect(next).toHaveBeenCalledTimes(1);
  });

  it("закриття діалогу скасовує і завершення, і старт нового", () => {
    const active = workout(hoursAgo(20));
    const { endWorkout, hook, view, Dialog } = setup([active]);
    const next = vi.fn();
    act(() => hook.result.current.resolve(active, "finish", next));
    view.rerender(<Dialog />);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(endWorkout).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  it("«Викинути»: видаляє з undo-тостом, undo повертає знімок", () => {
    const { deleteWorkout, hook } = setup();
    const next = vi.fn();
    const w = workout(hoursAgo(1));
    act(() => hook.result.current.resolve(w, "discard", next));
    expect(deleteWorkout).toHaveBeenCalledWith("w-old");
    expect(next).toHaveBeenCalledTimes(1);
    expect(hook.result.current.toasts).toHaveLength(1);
    act(() => hook.result.current.toasts[0]!.action!.onClick());
    expect(restoreDetached).toHaveBeenCalledWith(w);
  });

  it("«Завершити» робить усе, що звичайний фініш: подія, момент, Рутина", () => {
    const { endWorkout, hook } = setup();
    const w = workout(hoursAgo(1));
    endWorkout.mockReturnValue({ ...w, endedAt: "2026-11-29T10:00:00.000Z" });
    act(() => hook.result.current.resolve(w, "finish", vi.fn()));
    expect(eventCount("fizruk_workout_finished")).toBe(1);
    expect(recordMoment).toHaveBeenCalledWith("w-old", w.startedAt);
    expect(routineSignal).toHaveBeenCalledWith(
      expect.objectContaining({ id: "w-old" }),
      "2026-11-29T10:00:00.000Z",
    );
  });

  it("«Викинути» шле fizruk_workout_discarded з хука", () => {
    const { hook } = setup();
    act(() =>
      hook.result.current.resolve(workout(hoursAgo(1)), "discard", vi.fn()),
    );
    expect(eventCount("fizruk_workout_discarded")).toBe(1);
  });

  it("undo «Викинути», коли вже є нове активне: старе вертається ЗАВЕРШЕНИМ", () => {
    const old = workout(hoursAgo(1));
    const fresh = { ...workout(hoursAgo(0)), id: "w-new" };
    const { hook } = setup([fresh]);
    act(() => hook.result.current.resolve(old, "discard", vi.fn()));
    act(() => hook.result.current.toasts[0]!.action!.onClick());
    expect(restoreDetached).toHaveBeenCalledTimes(1);
    const restored = restoreDetached.mock.calls[0]![0] as Workout;
    expect(restored.id).toBe("w-old");
    expect(restored.endedAt).not.toBeNull();
    expect(hook.result.current.toasts.some((t) => t.type === "info")).toBe(
      true,
    );
  });

  it("задовге викинуте при такому undo закривається стелею, а не «зараз»", () => {
    const old = workout(hoursAgo(40));
    const fresh = { ...workout(hoursAgo(0)), id: "w-new" };
    const { hook } = setup([fresh]);
    act(() => hook.result.current.resolve(old, "discard", vi.fn()));
    act(() => hook.result.current.toasts[0]!.action!.onClick());
    const restored = restoreDetached.mock.calls[0]![0] as Workout;
    expect(Date.parse(restored.endedAt!) - Date.parse(old.startedAt)).toBe(
      12 * 3_600_000,
    );
  });

  it("подвійний тап для того самого тренування виконується один раз", () => {
    const { endWorkout, hook } = setup();
    const next = vi.fn();
    const w = workout(hoursAgo(1));
    act(() => {
      hook.result.current.resolve(w, "finish", next);
      hook.result.current.resolve(w, "finish", next);
    });
    expect(endWorkout).toHaveBeenCalledTimes(1);
    expect(next).toHaveBeenCalledTimes(1);
  });
});
