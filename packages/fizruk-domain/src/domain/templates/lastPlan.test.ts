import { describe, expect, it } from "vitest";
import { lastExercisePlan, templateExercisePlans } from "./lastPlan.js";

const set = (weightKg: number, reps: number, extra: object = {}) => ({
  weightKg,
  reps,
  ...extra,
});

const workout = (
  id: string,
  startedAt: string,
  items: object[],
  endedAt: string | null = "2026-11-01T11:00:00.000Z",
) => ({ id, startedAt, endedAt, items }) as never;

const bench = (sets: object[], extra: object = {}) => ({
  exerciseId: "bench",
  type: "strength",
  sets,
  ...extra,
});

describe("lastExercisePlan", () => {
  it("рахує лише робочі підходи: розминка й незроблені рядки поза планом", () => {
    const w = workout("w1", "2026-11-01T10:00:00.000Z", [
      bench([
        set(40, 10, { setType: "warmup" }),
        set(80, 8),
        set(80, 8),
        set(80, 8),
        set(80, 0, { done: false }),
      ]),
    ]);
    expect(lastExercisePlan([w], "bench")).toEqual({
      kind: "reps",
      sets: 3,
      repsMin: 8,
      repsMax: 8,
      weightKg: 80,
      weightMinKg: 80,
      weightsKg: [80, 80, 80],
      sourceWorkoutId: "w1",
    });
  });

  it("піраміда: ваги по підходах і діапазон", () => {
    const w = workout("w1", "2026-11-01T10:00:00.000Z", [
      bench([
        set(40, 10, { setType: "warmup" }),
        set(60, 8),
        set(70, 7),
        set(80, 6),
      ]),
    ]);
    expect(lastExercisePlan([w], "bench")).toMatchObject({
      sets: 3,
      weightKg: 80,
      weightMinKg: 60,
      weightsKg: [60, 70, 80],
    });
  });

  it("різні повтори дають діапазон, вага береться найбільша", () => {
    const w = workout("w1", "2026-11-01T10:00:00.000Z", [
      bench([set(80, 8), set(80, 7), set(70, 10)]),
    ]);
    expect(lastExercisePlan([w], "bench")).toMatchObject({
      sets: 3,
      repsMin: 7,
      repsMax: 10,
      weightKg: 80,
    });
  });

  it("бере найпізніше завершене тренування незалежно від порядку масиву", () => {
    const older = workout("old", "2026-10-01T10:00:00.000Z", [
      bench([set(60, 5)]),
    ]);
    const newer = workout("new", "2026-11-01T10:00:00.000Z", [
      bench([set(70, 6), set(70, 6)]),
    ]);
    expect(lastExercisePlan([newer, older], "bench")).toMatchObject({
      sourceWorkoutId: "new",
      sets: 2,
    });
    expect(lastExercisePlan([older, newer], "bench")).toMatchObject({
      sourceWorkoutId: "new",
    });
  });

  it("пропускає незавершене тренування й те, де вправа без робочих підходів", () => {
    const active = workout(
      "active",
      "2026-11-05T10:00:00.000Z",
      [bench([set(90, 5)])],
      null,
    );
    const planOnly = workout("plan", "2026-11-03T10:00:00.000Z", [
      bench([set(80, 8, { done: false })]),
    ]);
    const real = workout("real", "2026-10-01T10:00:00.000Z", [
      bench([set(60, 5)]),
    ]);
    expect(lastExercisePlan([active, planOnly, real], "bench")).toMatchObject({
      sourceWorkoutId: "real",
      weightKg: 60,
    });
  });

  it("вправа на час: «3 × 45 с»", () => {
    const w = workout("w1", "2026-11-01T10:00:00.000Z", [
      {
        exerciseId: "plank",
        type: "time",
        measure: "time",
        sets: [
          { weightKg: 0, reps: 0, durationSec: 45 },
          { weightKg: 0, reps: 0, durationSec: 45 },
          { weightKg: 0, reps: 0, durationSec: 40 },
        ],
      },
    ]);
    expect(lastExercisePlan([w], "plank")).toEqual({
      kind: "time",
      sets: 3,
      secMin: 40,
      secMax: 45,
      weightKg: 0,
      weightMinKg: 0,
      weightsKg: [0, 0, 0],
      sourceWorkoutId: "w1",
    });
  });

  it("кардіо на дистанцію плану не має", () => {
    const w = workout("w1", "2026-11-01T10:00:00.000Z", [
      {
        exerciseId: "run",
        type: "distance",
        measure: "distance_time",
        sets: [{ weightKg: 0, reps: 0, durationSec: 600, distanceM: 2000 }],
      },
    ]);
    expect(lastExercisePlan([w], "run")).toBeNull();
  });

  it("без історії або з порожнім входом: null", () => {
    expect(lastExercisePlan([], "bench")).toBeNull();
    expect(lastExercisePlan(null, "bench")).toBeNull();
    expect(lastExercisePlan(undefined, "bench")).toBeNull();
  });
});

describe("templateExercisePlans", () => {
  it("мапа по вправах шаблону, null для вправ без історії", () => {
    const w = workout("w1", "2026-11-01T10:00:00.000Z", [bench([set(80, 8)])]);
    const plans = templateExercisePlans([w], ["bench", "squat", "bench"]);
    expect([...plans.keys()]).toEqual(["bench", "squat"]);
    expect(plans.get("bench")).toMatchObject({ sets: 1 });
    expect(plans.get("squat")).toBeNull();
  });
});
