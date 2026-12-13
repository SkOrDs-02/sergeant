import { describe, expect, it } from "vitest";
import { AttachmentRecognizeResponseSchema } from "@sergeant/shared";
import { normalizeRecognition, normalizeWorkout } from "./normalize.js";

describe("normalizeWorkout", () => {
  it("фунти переводяться в кг разом із показаним тоннажем", () => {
    const w = normalizeWorkout(
      {
        unit: "lb",
        exercises: [
          {
            nameSource: "Bench Press (Barbell)",
            catalogId: "bench_press_barbell",
            matchConfidence: 0.9,
            sets: [{ weight: 135, reps: 10 }],
            shownTotals: { tonnage: 1350 },
          },
        ],
      },
      [0],
    );
    expect(w.exercises[0]!.sets[0]!.weight).toBe(61.23);
    expect(w.exercises[0]!.shownTotals?.tonnageKg).toBe(612.35);
  });

  it("невідомий catalogId стає null з нульовою впевненістю", () => {
    const w = normalizeWorkout(
      {
        exercises: [
          { nameSource: "X", catalogId: "made_up", matchConfidence: 1 },
        ],
      },
      [0],
    );
    expect(w.exercises[0]).toMatchObject({
      catalogId: null,
      matchConfidence: 0,
    });
  });

  it("неможлива дата, кривий час і чужий setType відкидаються", () => {
    const w = normalizeWorkout(
      {
        date: "2026-02-31",
        startTime: "25:00",
        exercises: [
          { nameSource: "X", sets: [{ setType: "superset", rpe: 42 }] },
        ],
      },
      [0],
    );
    expect(w.date).toBeNull();
    expect(w.startTime).toBeNull();
    expect(w.exercises[0]!.sets[0]).toMatchObject({ setType: null, rpe: null });
  });

  it("номер файлу підходу лише з файлів запису; один файл стає дефолтом", () => {
    const sets = [{ file: 2 }, { file: 7 }, {}, { file: "3" }];
    const many = normalizeWorkout(
      { exercises: [{ nameSource: "X", sets }] },
      [2, 3],
    );
    expect(many.exercises[0]!.sets.map((s) => s.file)).toEqual([
      2,
      null,
      null,
      3,
    ]);
    const one = normalizeWorkout(
      { exercises: [{ nameSource: "X", sets }] },
      [4],
    );
    expect(one.exercises[0]!.sets.map((s) => s.file)).toEqual([4, 4, 4, 4]);
  });
});

describe("normalizeRecognition", () => {
  it("невідомий тип відкидається, індекси файлів обрізаються пачкою", () => {
    const out = normalizeRecognition(
      {
        records: [
          { kind: "spaceship", files: [0] },
          { kind: "other", files: [0, 5, 1, 1], data: { description: "мем" } },
        ],
      },
      2,
    );
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ kind: "other", files: [0, 1] });
  });

  it("результат будь-якого типу проходить схему відповіді", () => {
    const kinds = [
      "workout",
      "receipt",
      "meal",
      "training_plan",
      "meal_plan",
      "other",
    ];
    const out = normalizeRecognition(
      { records: kinds.map((kind) => ({ kind, files: [0], data: {} })) },
      1,
    );
    const records = out.map((r, i) => ({
      ...r,
      id: `r${i}`,
      status: "ok",
      checks: [],
    }));
    expect(() =>
      AttachmentRecognizeResponseSchema.parse({ records }),
    ).not.toThrow();
  });
});
