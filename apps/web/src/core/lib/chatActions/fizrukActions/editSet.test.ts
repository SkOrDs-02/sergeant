import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Workout } from "@sergeant/fizruk-domain";

vi.mock("./shared", () => ({
  readFizrukWorkouts: vi.fn(),
  persistFizrukWorkouts: vi.fn(),
}));

import { persistFizrukWorkouts, readFizrukWorkouts } from "./shared";
import { editSet } from "./editSet";
import { workoutDetail } from "./workoutDetail";
import type { ChatActionUndoableResult } from "../types";

const read = vi.mocked(readFizrukWorkouts);
const persist = vi.mocked(persistFizrukWorkouts);

function workout(): Workout {
  return {
    id: "w1",
    startedAt: "2026-12-03T10:00:00.000Z",
    endedAt: "2026-12-03T11:00:00.000Z",
    groups: [],
    warmup: null,
    items: [
      {
        id: "it1",
        exerciseId: "bench_press_barbell",
        nameUk: "Жим лежачи",
        primaryGroup: "chest",
        musclesPrimary: [],
        musclesSecondary: [],
        type: "strength",
        sets: [
          { weightKg: 80, reps: 8 },
          { weightKg: 80, reps: 8 },
        ],
      },
    ],
  } as unknown as Workout;
}

function call(input: Record<string, unknown>) {
  return editSet({
    name: "edit_set",
    input: {
      workout_id: "w1",
      exercise: "Жим лежачи",
      set_number: 2,
      ...input,
    },
  } as never);
}

beforeEach(() => {
  vi.clearAllMocks();
  read.mockReturnValue([workout()]);
});

describe("editSet", () => {
  it("змінює вагу одного підходу й повертає undo", () => {
    const out = call({ weight_kg: 85 }) as ChatActionUndoableResult;
    expect(out.result).toContain("№2");
    const saved = persist.mock.calls[0]![0] as Workout[];
    expect(saved[0]!.items[0]!.sets!.map((s) => s.weightKg)).toEqual([80, 85]);
    out.undo?.();
    expect(persist).toHaveBeenCalledTimes(2);
  });

  it("шукає вправу за item: id", () => {
    const out = call({ exercise: "item:it1", reps: 10 });
    expect(typeof out).toBe("object");
  });

  it("видалення останнього підходу прибирає вправу", () => {
    read.mockReturnValue([
      {
        ...workout(),
        items: [{ ...workout().items[0]!, sets: [{ weightKg: 50, reps: 5 }] }],
      } as Workout,
    ]);
    const out = call({
      set_number: 1,
      remove: true,
    }) as ChatActionUndoableResult;
    expect(out.result).toContain("вправа теж прибрана");
    expect((persist.mock.calls[0]![0] as Workout[])[0]!.items).toHaveLength(0);
  });

  it("чесні відмови без запису", () => {
    expect(call({ workout_id: "nope", weight_kg: 1 })).toContain("не знайдено");
    expect(call({ exercise: "Присідання", weight_kg: 1 })).toContain(
      "немає вправи",
    );
    expect(call({ set_number: 5, weight_kg: 1 })).toContain("немає підходу №5");
    expect(call({})).toContain("Не вказано");
    expect(call({ weight_kg: 99999 })).toContain("максимум");
    expect(persist).not.toHaveBeenCalled();
  });
});

describe("workoutDetail", () => {
  it("друкує підходи з item: id", () => {
    const out = workoutDetail("w1") as string;
    expect(out).toContain("id:w1");
    expect(out).toContain("item:it1");
    expect(out).toContain("№2");
  });

  it("невідоме тренування", () => {
    expect(workoutDetail("zzz")).toContain("не знайдено");
  });
});
