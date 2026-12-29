import { describe, expect, it } from "vitest";
import { findExerciseById } from "@sergeant/fizruk-domain/data";
import type { Workout } from "@sergeant/fizruk-domain";
import { isEmptyWorkoutForFinish } from "../components/workouts/finishConfirm";
import { buildRepeatWorkout } from "./buildRepeatWorkout";

const DAY = 86_400_000;
const daysAgo = (n: number) => new Date(Date.now() - n * DAY).toISOString();
const bench = findExerciseById("bench_press_barbell")!;

const item = (id: string, exerciseId: string, extra: object = {}) => ({
  id,
  exerciseId,
  nameUk: exerciseId,
  primaryGroup: "chest",
  musclesPrimary: ["pectoralis_major"],
  musclesSecondary: [],
  type: "strength",
  ...extra,
});
const workout = (id: string, ago: number, items: object[], extra = {}) =>
  ({
    id,
    startedAt: daysAgo(ago),
    endedAt: daysAgo(ago),
    items,
    groups: [],
    warmup: null,
    cooldown: null,
    note: "стара нотатка",
    ...extra,
  }) as unknown as Workout;

const pyramid = [
  { weightKg: 40, reps: 10, setType: "warmup" },
  { weightKg: 60, reps: 8, done: true },
  { weightKg: 70, reps: 6, done: true },
];

describe("buildRepeatWorkout", () => {
  it("сіє робочі підходи з вагою, без повторів і без зарахування", () => {
    const source = workout("w1", 3, [
      item("i1", bench.id, { sets: pyramid }),
      item("i2", "row", { sets: [{ weightKg: 0, reps: 0 }] }),
    ]);
    const w = buildRepeatWorkout(source, {
      exercises: [bench],
      workouts: [source],
    });
    expect(w.id).not.toBe("w1");
    expect(w.endedAt).toBeNull();
    expect(w.note).toBe("");
    expect(w.items[0]!.sets).toEqual([
      { weightKg: 60, reps: 0, done: false },
      { weightKg: 70, reps: 0, done: false },
    ]);
    expect(w.items[1]!.sets).toEqual([{ weightKg: 0, reps: 0 }]);
    expect(isEmptyWorkoutForFinish(w, 0)).toBe(true);
  });

  it("бере план вибраного тренування, а не останнього", () => {
    const old = workout("w-old", 60, [item("i1", bench.id, { sets: pyramid })]);
    const recent = workout("w-new", 2, [
      item("i1", bench.id, { sets: [{ weightKg: 72.5, reps: 6 }] }),
    ]);
    const w = buildRepeatWorkout(old, {
      exercises: [bench],
      workouts: [old, recent],
    });
    expect(w.items[0]!.sets?.map((s) => s.weightKg)).toEqual([60, 70]);
  });

  it("після довгої паузи не сіє стару вагу", () => {
    const old = workout("w-old", 120, [
      item("i1", bench.id, { sets: pyramid }),
    ]);
    const w = buildRepeatWorkout(old, { exercises: [bench], workouts: [old] });
    expect(w.items[0]!.sets).toHaveLength(2);
    expect(w.items[0]!.sets![1]!.weightKg).toBeLessThan(70);
  });

  it("вправі поза каталогом лишає підходи, але не вагу", () => {
    const source = workout("w1", 3, [item("i1", "gone", { sets: pyramid })]);
    const w = buildRepeatWorkout(source, { exercises: [], workouts: [source] });
    expect(w.items[0]!.sets?.map((s) => s.weightKg)).toEqual([0, 0]);
  });

  it("переносить суперсет на нові id вправ", () => {
    const source = workout("w1", 3, [item("i1", "a"), item("i2", "b")], {
      groups: [
        { id: "g", type: "superset", itemIds: ["i1", "i2"], restSec: 45 },
      ],
    });
    const w = buildRepeatWorkout(source, { exercises: [], workouts: [source] });
    expect(w.groups).toHaveLength(1);
    expect(w.groups[0]).toMatchObject({ type: "superset", restSec: 45 });
    expect(w.groups[0]!.itemIds).toEqual(w.items.map((i) => i.id));
    expect(w.items.map((i) => i.id)).not.toContain("i1");
  });
});
