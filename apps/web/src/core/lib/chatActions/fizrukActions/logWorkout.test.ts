import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Workout } from "@sergeant/fizruk-domain";
import {
  __setFizrukSqliteCacheForTests,
  clearFizrukSqliteCache,
} from "../../../../modules/fizruk/lib/sqliteReader";

vi.mock("./shared", () => ({
  readFizrukWorkouts: vi.fn(() => []),
  persistFizrukWorkouts: vi.fn(),
  persistFizrukCustomExercises: vi.fn(),
  deleteFizrukWorkout: vi.fn(),
}));

import { deleteFizrukWorkout, persistFizrukWorkouts } from "./shared";
import { __resetPendingChatExercisesForTests } from "./exerciseResolve";
import { logWorkout } from "./logWorkout";
import type { ChatActionUndoableResult } from "../types";

const persist = vi.mocked(persistFizrukWorkouts);

const run = (input: Record<string, unknown>) =>
  logWorkout({ name: "log_workout", input } as never);

beforeEach(() => {
  vi.clearAllMocks();
  __resetPendingChatExercisesForTests();
  clearFizrukSqliteCache();
  __setFizrukSqliteCacheForTests({});
});
afterEach(() => clearFizrukSqliteCache());

describe("logWorkout", () => {
  it("записує завершене тренування заднім числом з підходами", () => {
    const out = run({
      date: "2026-01-10",
      exercises: [{ name: "Становa тяга", sets: 3, reps: 5, weight_kg: 100 }],
    }) as ChatActionUndoableResult;
    const w = (persist.mock.calls[0]![0] as Workout[])[0]!;
    expect(w.endedAt).toBeTruthy();
    expect(w["planned"]).toBe(false);
    expect(w.startedAt).toContain("2026-01-1");
    expect(w.items[0]!.sets).toHaveLength(3);
    expect(out.result).toContain("записано");
    out.undo?.();
    expect(deleteFizrukWorkout).toHaveBeenCalledTimes(1);
  });

  it("однакові вправи в одному виклику зливаються", () => {
    run({
      date: "2026-01-10",
      exercises: [
        { name: "Станова тяга", sets: 2, reps: 5, weight_kg: 100 },
        { name: "станова тяга", sets: 1, reps: 3, weight_kg: 120 },
      ],
    });
    const w = (persist.mock.calls[0]![0] as Workout[])[0]!;
    expect(w.items).toHaveLength(1);
    expect(w.items[0]!.sets).toHaveLength(3);
  });

  it("майбутню дату відхиляє і веде до plan_workout", () => {
    const out = run({
      date: "2999-01-01",
      exercises: [{ name: "Жим", reps: 5 }],
    });
    expect(out).toContain("plan_workout");
    expect(persist).not.toHaveBeenCalled();
  });

  it("порожній список вправ і вправа без назви", () => {
    expect(run({ exercises: [] })).toContain("Потрібен хоч один");
    expect(run({ exercises: [{ name: " ", reps: 5 }] })).toContain("без назви");
    expect(persist).not.toHaveBeenCalled();
  });
});
