import { describe, expect, it } from "vitest";
import type { WorkoutItem } from "@sergeant/fizruk-domain";
import { dateKeyFromDate } from "@sergeant/fizruk-domain/domain/plan/calendar";

import {
  buildStrengthProgressData,
  startOfLocalIsoWeek,
} from "./exerciseProgress";

function strengthItem(sets: WorkoutItem["sets"]): WorkoutItem {
  return {
    id: "item-1",
    exerciseId: "bench",
    nameUk: "Bench",
    primaryGroup: "chest",
    musclesPrimary: ["chest"],
    musclesSecondary: [],
    type: "strength",
    sets,
  };
}

describe("exercise progress aggregation", () => {
  it("buckets early-Monday local workouts into the same local ISO week", () => {
    const monday = new Date(2026, 0, 5, 0, 30);
    const wednesday = new Date(2026, 0, 7, 18, 0);

    expect(dateKeyFromDate(startOfLocalIsoWeek(monday))).toBe("2026-01-05");

    const progress = buildStrengthProgressData([
      {
        workout: { startedAt: monday.toISOString() },
        item: strengthItem([{ weightKg: 100, reps: 5 }]),
      },
      {
        workout: { startedAt: wednesday.toISOString() },
        item: strengthItem([{ weightKg: 80, reps: 10 }]),
      },
    ]);

    expect(progress.rmPoints).toHaveLength(1);
    expect(progress.rmPoints[0]!.value).toBe(117);
    expect(progress.rmPoints[0]!.dateLabel).toMatch(/5\s*–\s*11 січня/);
    expect(progress.volPoints).toEqual([
      { dateLabel: progress.rmPoints[0]!.dateLabel, value: 1300 },
    ]);
  });

  it("розминка й незроблений рядок не дають ні обʼєму, ні 1RM (П-Фз3-1)", () => {
    const at = new Date(2026, 0, 6, 18, 0).toISOString();
    const progress = buildStrengthProgressData([
      {
        workout: { startedAt: at },
        item: strengthItem([
          { weightKg: 40, reps: 10, done: true, setType: "warmup" },
          { weightKg: 200, reps: 5, done: false },
          { weightKg: 80, reps: 10, done: true },
        ]),
      },
    ]);
    expect(progress.volPoints[0]!.value).toBe(800);
    expect(progress.rmPoints[0]!.value).toBe(107);
  });

  it("тиждень без зробленого підходу не дає точки з нулем", () => {
    const progress = buildStrengthProgressData([
      {
        workout: { startedAt: new Date(2026, 0, 13, 18, 0).toISOString() },
        item: strengthItem([{ weightKg: 85, reps: 10, done: false }]),
      },
      {
        workout: { startedAt: new Date(2026, 0, 6, 18, 0).toISOString() },
        item: strengthItem([{ weightKg: 80, reps: 10, done: true }]),
      },
    ]);
    expect(progress.rmPoints.map((p) => p.value)).toEqual([107]);
    expect(progress.volPoints.map((p) => p.value)).toEqual([800]);
    // Лишився один тиждень, тож підпис це його дати.
    expect(progress.rmPoints[0]!.dateLabel).toMatch(/5\s*–\s*11 січня/);
  });

  it("підхід понад кеп Еплі рухає обʼєм, але не тягне 1RM до нуля", () => {
    const progress = buildStrengthProgressData([
      {
        workout: { startedAt: new Date(2026, 0, 6, 18, 0).toISOString() },
        item: strengthItem([{ weightKg: 80, reps: 10 }]),
      },
      {
        workout: { startedAt: new Date(2026, 0, 13, 18, 0).toISOString() },
        item: strengthItem([{ weightKg: 20, reps: 30 }]),
      },
    ]);
    expect(progress.rmPoints.map((p) => p.value)).toEqual([107]);
    expect(progress.volPoints.map((p) => p.value)).toEqual([800, 600]);
  });
});
