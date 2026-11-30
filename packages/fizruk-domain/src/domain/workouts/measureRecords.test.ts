import { describe, expect, it } from "vitest";

import {
  itemTonnageKg,
  personalRecordsExerciseCount,
} from "../../lib/workoutStats.js";

const plankWorkout = (date: string, secs: number[]) => ({
  startedAt: date,
  items: [
    {
      exerciseId: "plank",
      type: "time",
      measure: "time",
      sets: secs.map((s) => ({ weightKg: 0, reps: 0, durationSec: s })),
    },
  ],
});

describe("рекорди за типом виміру", () => {
  it("лічильник вправ із рекордом рахує й утримання; тоннаж — лише вага × повтори", () => {
    expect(personalRecordsExerciseCount([plankWorkout("d", [30])])).toBe(1);
    expect(
      itemTonnageKg({
        type: "strength",
        measure: "reps",
        sets: [{ weightKg: 0, reps: 10 }],
      }),
    ).toBe(0);
    expect(
      itemTonnageKg({
        type: "time",
        measure: "weight_time",
        sets: [{ weightKg: 24, reps: 0, durationSec: 40 }],
      }),
    ).toBe(0);
    expect(
      itemTonnageKg({ type: "strength", sets: [{ weightKg: 10, reps: 10 }] }),
    ).toBe(100);
  });
});
