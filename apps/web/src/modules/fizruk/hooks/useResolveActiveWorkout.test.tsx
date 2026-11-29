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
    info: vi.fn(),
    dismiss: vi.fn(),
  }),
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

function setup() {
  const endWorkout = vi.fn();
  const deleteWorkout = vi.fn();
  const hook = renderHook(() =>
    useResolveActiveWorkout({ endWorkout, deleteWorkout }),
  );
  const Dialog = () => <>{hook.result.current.longSessionDialog}</>;
  const view = render(<Dialog />);
  return { endWorkout, deleteWorkout, hook, view, Dialog };
}

beforeEach(() => {
  localStorage.clear();
  toastShow.mockClear();
  restoreDetached.mockClear();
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
});
