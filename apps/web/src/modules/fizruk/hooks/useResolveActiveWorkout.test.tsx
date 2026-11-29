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

const toastShow = vi.fn();
vi.mock("@shared/hooks/useToast", () => ({
  useToast: () => ({
    show: toastShow,
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
    info: toastInfo,
    dismiss: vi.fn(),
  }),
}));
const toastInfo = vi.fn();
const recordMoment = vi.fn();
const routineSignal = vi.fn();
const trackEventMock = vi.fn();
const trackDiscarded = vi.fn();
vi.mock("../lib/workoutMoments", () => ({
  recordWorkoutMoment: (...a: unknown[]) => recordMoment(...a),
}));
vi.mock("../lib/routineAutoMarkSignal", () => ({
  signalFinishedWorkoutForRoutine: (...a: unknown[]) => routineSignal(...a),
}));
vi.mock("../lib/workoutTelemetry", () => ({
  trackFizrukWorkoutDiscarded: () => trackDiscarded(),
}));
vi.mock("../../../core/observability/analytics", async (orig) => ({
  ...(await orig<object>()),
  trackEvent: (...a: unknown[]) => trackEventMock(...a),
}));
const restoreDetached = vi.fn();
vi.mock("../lib/restoreWorkoutDetached", () => ({
  restoreWorkoutDetached: (w: unknown) => restoreDetached(w),
}));

import { useResolveActiveWorkout } from "./useResolveActiveWorkout";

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
  const hook = renderHook(() =>
    useResolveActiveWorkout({ endWorkout, deleteWorkout, workouts }),
  );
  const Dialog = () => <>{hook.result.current.longSessionDialog}</>;
  const view = render(<Dialog />);
  return { endWorkout, deleteWorkout, hook, view, Dialog };
}

beforeEach(() => {
  localStorage.clear();
  toastShow.mockClear();
  restoreDetached.mockClear();
  toastInfo.mockClear();
  recordMoment.mockClear();
  routineSignal.mockClear();
  trackEventMock.mockClear();
  trackDiscarded.mockClear();
});
afterEach(cleanup);

describe("useResolveActiveWorkout", () => {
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

  it("«Завершити» забутої сесії (20 год): діалог, поки без endWorkout і без старту нового", () => {
    const { endWorkout, hook } = setup();
    const next = vi.fn();
    act(() =>
      hook.result.current.resolve(workout(hoursAgo(20)), "finish", next),
    );
    expect(endWorkout).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
    expect(hook.result.current.longSessionDialog).not.toBeNull();
  });

  it("діалог задовгої сесії: «Лишити як є» завершує й продовжує", () => {
    const { endWorkout, hook, view, Dialog } = setup();
    const next = vi.fn();
    act(() =>
      hook.result.current.resolve(workout(hoursAgo(20)), "finish", next),
    );
    view.rerender(<Dialog />);
    fireEvent.click(screen.getByRole("button", { name: /як є|Лишити/i }));
    expect(endWorkout).toHaveBeenCalledWith("w-old");
    expect(next).toHaveBeenCalledTimes(1);
  });

  it("закриття діалогу скасовує і завершення, і старт нового", () => {
    const { endWorkout, hook, view, Dialog } = setup();
    const next = vi.fn();
    act(() =>
      hook.result.current.resolve(workout(hoursAgo(20)), "finish", next),
    );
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
    expect(toastShow).toHaveBeenCalledTimes(1);
    const opts = toastShow.mock.calls[0]![3] as { onClick: () => void };
    opts.onClick();
    expect(restoreDetached).toHaveBeenCalledWith(w);
  });

  it("«Завершити» робить усе, що звичайний фініш: подія, момент, Рутина", () => {
    const { endWorkout, hook } = setup();
    const w = workout(hoursAgo(1));
    endWorkout.mockReturnValue({ ...w, endedAt: "2026-11-29T10:00:00.000Z" });
    act(() => hook.result.current.resolve(w, "finish", vi.fn()));
    expect(trackEventMock).toHaveBeenCalledWith(
      "fizruk_workout_finished",
      expect.any(Object),
    );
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
    expect(trackDiscarded).toHaveBeenCalledTimes(1);
  });

  it("undo «Викинути», коли вже є нове активне: старе вертається ЗАВЕРШЕНИМ", () => {
    const old = workout(hoursAgo(1));
    const fresh = { ...workout(hoursAgo(0)), id: "w-new" };
    const { hook } = setup([fresh]);
    act(() => hook.result.current.resolve(old, "discard", vi.fn()));
    const opts = toastShow.mock.calls[0]![3] as { onClick: () => void };
    opts.onClick();
    expect(restoreDetached).toHaveBeenCalledTimes(1);
    const restored = restoreDetached.mock.calls[0]![0] as Workout;
    expect(restored.id).toBe("w-old");
    expect(restored.endedAt).not.toBeNull();
    expect(toastInfo).toHaveBeenCalled();
  });

  it("задовге викинуте при такому undo закривається стелею, а не «зараз»", () => {
    const old = workout(hoursAgo(40));
    const fresh = { ...workout(hoursAgo(0)), id: "w-new" };
    const { hook } = setup([fresh]);
    act(() => hook.result.current.resolve(old, "discard", vi.fn()));
    (toastShow.mock.calls[0]![3] as { onClick: () => void }).onClick();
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
