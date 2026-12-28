// @vitest-environment jsdom
/**
 * Last validated: 2026-10-08
 * Status: Active
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ToastApi } from "@shared/hooks/useToast";
import type { Workout } from "@sergeant/fizruk-domain";
import {
  clearFizrukSqliteCache,
  getCachedFizrukSqliteState,
} from "./sqliteReader";
import * as writer from "./sqliteWriter/index";
import { deleteWorkoutWithUndo } from "./deleteWorkoutWithUndo";

const workout: Workout = {
  id: "w1",
  startedAt: "2026-09-29T18:00:00.000Z",
  endedAt: "2026-09-29T19:00:00.000Z",
  items: [],
  groups: [],
  warmup: null,
  cooldown: null,
  note: "",
};

function makeToast() {
  const captured: { action?: { onClick: () => void } } = {};
  const api: ToastApi = {
    show: vi.fn((_msg, _type, _duration, action) => {
      if (action) captured.action = action;
      return 1;
    }),
    success: vi.fn(() => 1),
    error: vi.fn(() => 2),
    info: vi.fn(() => 1),
    warning: vi.fn(() => 1),
    dismiss: vi.fn(),
    pause: vi.fn(),
    resume: vi.fn(),
  };
  return { api, captured };
}

describe("deleteWorkoutWithUndo", () => {
  beforeEach(() => {
    navigator.vibrate = vi.fn();
  });

  it("не повертає тренування іншому власнику", () => {
    const owner = vi.spyOn(writer, "getFizrukWriteOwner").mockReturnValue("A");
    try {
      const { api, captured } = makeToast();
      const restoreWorkout = vi.fn();
      deleteWorkoutWithUndo({
        toast: api,
        workout,
        deleteWorkout: vi.fn(),
        restoreWorkout,
      });
      owner.mockReturnValue("B");
      expect(captured.action).toBeDefined();
      captured.action!.onClick();
      expect(restoreWorkout).not.toHaveBeenCalled();
    } finally {
      owner.mockRestore();
    }
  });
  it("не повідомляє про видалення, коли годинник відстає від версії запису", () => {
    const { api, captured } = makeToast();
    const deleteWorkout = vi.fn();
    const cache = getCachedFizrukSqliteState();
    Object.assign(cache, {
      workoutVersions: new Map([[workout.id, "2099-01-01T00:00:00.000Z"]]),
    });
    try {
      deleteWorkoutWithUndo({
        toast: api,
        workout,
        deleteWorkout,
        restoreWorkout: vi.fn(),
      });
      expect(deleteWorkout).not.toHaveBeenCalled();
      expect(api.warning).toHaveBeenCalledOnce();
      expect(captured.action).toBeUndefined();
    } finally {
      clearFizrukSqliteCache();
    }
  });
  it("видаляє тренування і показує undo-тост із текстом видалення", () => {
    const { api, captured } = makeToast();
    const deleteWorkout = vi.fn();
    const restoreWorkout = vi.fn();

    deleteWorkoutWithUndo({
      toast: api,
      workout,
      deleteWorkout,
      restoreWorkout,
    });

    expect(deleteWorkout).toHaveBeenCalledWith("w1");
    expect(api.show).toHaveBeenCalledTimes(1);
    expect(vi.mocked(api.show).mock.calls[0]?.[0]).toBe("Тренування видалено");
    expect(captured.action).toBeDefined();
    expect(restoreWorkout).not.toHaveBeenCalled();
  });

  it("onUndo відновлює знімок тренування", () => {
    const { api, captured } = makeToast();
    const deleteWorkout = vi.fn();
    const restoreWorkout = vi.fn();

    deleteWorkoutWithUndo({
      toast: api,
      workout,
      deleteWorkout,
      restoreWorkout,
    });
    captured.action?.onClick();

    expect(restoreWorkout).toHaveBeenCalledTimes(1);
    expect(restoreWorkout).toHaveBeenCalledWith(workout);
  });
});
