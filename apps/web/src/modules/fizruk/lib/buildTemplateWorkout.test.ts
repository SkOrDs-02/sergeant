import { describe, expect, it } from "vitest";
import { findExerciseById } from "@sergeant/fizruk-domain/data";
import type { Workout } from "@sergeant/fizruk-domain";
import {
  countUnmarkedFilledSets,
  isEmptyWorkoutForFinish,
} from "../components/workouts/finishConfirm";
import { buildTemplateWorkout } from "./buildTemplateWorkout";

const ex = (id: string) =>
  ({
    id,
    name: { uk: id },
    primaryGroup: "chest",
    muscles: { primary: ["pec"], secondary: [] },
  }) as never;

describe("buildTemplateWorkout", () => {
  it("збирає розділені групи без втрати інших вправ", () => {
    const w = buildTemplateWorkout(
      {
        groups: [
          { id: "g", type: "superset", exerciseIds: ["e", "a"] },
          { id: "h", type: "circuit", exerciseIds: ["d", "b"] },
        ],
      },
      ["a", "b", "c", "d", "e", "f"].map(ex),
    );
    expect(w.items.map((i) => i.exerciseId)).toEqual([
      "a",
      "e",
      "b",
      "d",
      "c",
      "f",
    ]);
  });

  it("нумерує суперсет за новим порядком вправ після редагування шаблону", () => {
    const w = buildTemplateWorkout(
      { groups: [{ id: "g", type: "superset", exerciseIds: ["a", "b"] }] },
      [ex("b"), ex("a")],
    );
    expect(w.groups?.[0]?.itemIds).toEqual(w.items.map((item) => item.id));
  });

  it("кладе вправи й групи в один обʼєкт; itemIds вказують на id вправ", () => {
    const w = buildTemplateWorkout(
      {
        groups: [
          { id: "g1", type: "superset", exerciseIds: ["a", "b"], restSec: 45 },
        ],
      },
      [ex("a"), ex("b"), ex("c")],
    );
    expect(w.endedAt).toBeNull();
    expect(w.items.map((i) => i.exerciseId)).toEqual(["a", "b", "c"]);
    expect(w.groups).toHaveLength(1);
    expect(w.groups![0]).toMatchObject({ type: "superset", restSec: 45 });
    expect(w.groups![0]!.itemIds).toEqual([w.items[0]!.id, w.items[1]!.id]);
  });

  it("відкидає групу, де лишилось менше двох вправ каталогу", () => {
    const w = buildTemplateWorkout(
      { groups: [{ id: "g1", exerciseIds: ["a", "gone"] }] },
      [ex("a")],
    );
    expect(w.groups).toEqual([]);
  });
});

describe("buildTemplateWorkout: план із останнього виконання (F5)", () => {
  const bench = findExerciseById("bench_press_barbell")!;
  const plank = findExerciseById("plank")!;

  const past = (
    exerciseId: string,
    sets: object[],
    startedAt: string,
    extra: object = {},
  ): Workout =>
    ({
      id: `w_${startedAt}`,
      startedAt,
      endedAt: new Date(Date.parse(startedAt) + 3_600_000).toISOString(),
      items: [{ id: "i", exerciseId, nameUk: exerciseId, sets, ...extra }],
      groups: [],
      warmup: null,
      cooldown: null,
      note: "",
    }) as unknown as Workout;

  const recent = () => new Date(Date.now() - 3 * 86_400_000).toISOString();

  it("без історії вправа стартує з одним порожнім рядком, як раніше", () => {
    const w = buildTemplateWorkout(null, [bench]);
    expect(w.items[0]!.sets).toEqual([{ weightKg: 0, reps: 0 }]);
    const withEmpty = buildTemplateWorkout(null, [bench], { workouts: [] });
    expect(withEmpty.items[0]!.sets).toEqual([{ weightKg: 0, reps: 0 }]);
  });

  it("сіє стільки рядків, скільки було робочих підходів, з вагою минулого разу, повтори 0 і done:false", () => {
    const history = [
      past(
        "bench_press_barbell",
        [
          { weightKg: 40, reps: 10, setType: "warmup" },
          { weightKg: 80, reps: 8 },
          { weightKg: 80, reps: 8 },
          { weightKg: 80, reps: 7 },
        ],
        recent(),
        { type: "strength" },
      ),
    ];
    const w = buildTemplateWorkout(null, [bench], { workouts: history });
    expect(w.items[0]!.sets).toEqual([
      { weightKg: 80, reps: 0, done: false },
      { weightKg: 80, reps: 0, done: false },
      { weightKg: 80, reps: 0, done: false },
    ]);
  });

  it("сіяні рядки не зараховані: ✓ зараховує рядок лише після виконання", () => {
    const history = [
      past("bench_press_barbell", [{ weightKg: 80, reps: 8 }], recent(), {
        type: "strength",
      }),
    ];
    const w = buildTemplateWorkout(null, [bench], { workouts: history });
    const [row] = w.items[0]!.sets!;
    expect(row!.reps).toBe(0);
    expect(row!.done).toBe(false);
  });

  it("вправа на час: порожні рядки (секунди не сіються), done:false", () => {
    const history = [
      past(
        "plank",
        [
          { weightKg: 0, reps: 0, durationSec: 45 },
          { weightKg: 0, reps: 0, durationSec: 45 },
        ],
        recent(),
        { type: "time", measure: "time" },
      ),
    ];
    const w = buildTemplateWorkout(null, [plank], { workouts: history });
    expect(w.items[0]!.sets).toEqual([
      { weightKg: 0, reps: 0, done: false },
      { weightKg: 0, reps: 0, done: false },
    ]);
  });

  it("режим повернення (пауза): вага з підказки, не з минулого разу", () => {
    const history = [
      past(
        "bench_press_barbell",
        [
          { weightKg: 100, reps: 5 },
          { weightKg: 100, reps: 5 },
        ],
        "2024-01-10T10:00:00.000Z",
        { type: "strength" },
      ),
    ];
    const w = buildTemplateWorkout(null, [bench], { workouts: history });
    const rows = w.items[0]!.sets!;
    expect(rows).toHaveLength(2);
    for (const r of rows) {
      expect(r.reps).toBe(0);
      expect(r.done).toBe(false);
      expect(r.weightKg).toBeLessThan(100);
    }
  });

  it("вправа, якої не було в історії, лишається з одним порожнім рядком", () => {
    const history = [
      past("plank", [{ weightKg: 0, reps: 0, durationSec: 30 }], recent(), {
        type: "time",
        measure: "time",
      }),
    ];
    const w = buildTemplateWorkout(null, [bench, plank], { workouts: history });
    expect(w.items[0]!.sets).toEqual([{ weightKg: 0, reps: 0 }]);
    expect(w.items[1]!.sets).toHaveLength(1);
    expect(w.items[1]!.sets![0]).toEqual({
      weightKg: 0,
      reps: 0,
      done: false,
    });
  });

  it("піраміда: i-й рядок отримує вагу i-го робочого підходу", () => {
    const history = [
      past(
        "bench_press_barbell",
        [
          { weightKg: 40, reps: 10, setType: "warmup" },
          { weightKg: 60, reps: 8 },
          { weightKg: 70, reps: 7 },
          { weightKg: 80, reps: 6 },
        ],
        recent(),
        { type: "strength" },
      ),
    ];
    const w = buildTemplateWorkout(null, [bench], { workouts: history });
    expect(w.items[0]!.sets!.map((r) => r.weightKg)).toEqual([60, 70, 80]);
  });

  it("режим повернення: знижена вага не вища за вагу відповідного підходу", () => {
    const history = [
      past(
        "bench_press_barbell",
        [
          { weightKg: 60, reps: 8 },
          { weightKg: 100, reps: 5 },
        ],
        "2024-01-10T10:00:00.000Z",
        { type: "strength" },
      ),
    ];
    const w = buildTemplateWorkout(null, [bench], { workouts: history });
    const [a, b] = w.items[0]!.sets!;
    expect(a!.weightKg).toBeLessThanOrEqual(60);
    expect(b!.weightKg).toBeLessThan(100);
  });

  it("щойно стартований шаблон із планкою порожній для діалогу завершення", () => {
    const history = [
      past(
        "plank",
        [
          { weightKg: 0, reps: 0, durationSec: 45 },
          { weightKg: 0, reps: 0, durationSec: 45 },
        ],
        recent(),
        { type: "time", measure: "time" },
      ),
    ];
    const w = buildTemplateWorkout(null, [plank], { workouts: history });
    expect(countUnmarkedFilledSets(w)).toBe(0);
    expect(isEmptyWorkoutForFinish(w, 0)).toBe(true);
  });
});
