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

  it("catalogId з розпізнавання не приймається: його ставить окремий виклик", () => {
    const w = normalizeWorkout(
      {
        exercises: [
          { nameSource: "X", catalogId: "shrugs", matchConfidence: 1 },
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

  it("порожня позиція в масиві з одного файла не стає посиланням", () => {
    const files = new Array<number>(1);
    const workout = normalizeWorkout({ exercises: [{ sets: [{}] }] }, files);
    expect(workout.exercises[0]?.sets[0]?.file).toBeNull();
  });

  it("зберігає високосну дату, локальний час і підхід без прив’язки до файлу", () => {
    const workout = normalizeWorkout(
      {
        date: "2028-02-29",
        startTime: " 7:05 ",
        durationSec: "1800",
        shownTotals: { reps: 0, sets: 1 },
        exercises: [
          {
            nameSource: " ",
            shownTotals: { tonnage: -1, reps: -1 },
            sets: [
              {
                weight: 2500,
                reps: "10",
                rpe: 8.5,
                setType: "warmup",
                file: 0,
              },
            ],
          },
        ],
      },
      [],
    );
    expect(workout).toEqual({
      date: "2028-02-29",
      startTime: "07:05",
      durationSec: 1800,
      shownTotals: { tonnageKg: null, reps: 0, sets: 1 },
      exercises: [
        {
          nameSource: "Вправа",
          catalogId: null,
          matchConfidence: 0,
          shownTotals: null,
          sets: [
            {
              weight: 2000,
              reps: 10,
              rpe: 8.5,
              setType: "warmup",
              file: null,
              distanceM: null,
              durationSec: null,
            },
          ],
        },
      ],
    });
  });

  it.each([
    ["0099-06-01", "7-05"],
    ["1999-12-31", "23:60"],
    ["2101-01-01", "24:00"],
    ["2028-13-01", "08:XX"],
  ])(
    "відкидає дату %s і час %s поза допустимим форматом або діапазоном",
    (date, startTime) => {
      expect(normalizeWorkout({ date, startTime }, [])).toMatchObject({
        date: null,
        startTime: null,
      });
    },
  );
});

describe("normalizeRecognition", () => {
  it("приймає порожні й неструктуровані результати моделі", () => {
    expect(normalizeRecognition(null, 2)).toEqual([]);
    expect(
      normalizeRecognition(
        {
          records: [
            null,
            { kind: 1 },
            { kind: "workout", data: null },
            { kind: "training_plan", data: [] },
            { kind: "meal_plan", data: false },
            { kind: "other", data: "опис поза структурою" },
          ],
        },
        2,
      ).map(({ kind, data }) => ({ kind, data })),
    ).toEqual([
      {
        kind: "workout",
        data: {
          date: null,
          startTime: null,
          durationSec: null,
          exercises: [],
          shownTotals: null,
        },
      },
      { kind: "training_plan", data: { title: null, days: [] } },
      { kind: "meal_plan", data: { title: null, days: [] } },
      { kind: "other", data: { description: "Без опису" } },
    ]);
  });

  it("зберігає план тренувань із числовими й текстовими повторами", () => {
    const [plan] = normalizeRecognition(
      {
        records: [
          {
            kind: "training_plan",
            files: [0],
            data: {
              title: " Силовий план ",
              days: [
                {
                  label: " Понеділок ",
                  exercises: [
                    {
                      nameSource: "Присідання",
                      sets: 3,
                      reps: 10,
                      weight: "50",
                    },
                    { reps: " 8-12 ", notes: " повільно " },
                    { reps: 1001, sets: -1 },
                  ],
                },
                { label: " ", exercises: [null] },
              ],
            },
          },
        ],
      },
      1,
    );
    expect(plan?.data).toMatchObject({
      title: "Силовий план",
      days: [
        {
          label: "Понеділок",
          exercises: [
            { nameSource: "Присідання", sets: 3, reps: "10", weight: 50 },
            { nameSource: "Вправа", reps: "8-12", notes: "повільно" },
            { nameSource: "Вправа", reps: null, sets: null },
          ],
        },
        { label: "День 2", exercises: [] },
      ],
    });
  });

  it("очищує план харчування, сортує посилання на файли й обмежує пачку", () => {
    const mealPlan = {
      kind: "meal_plan",
      files: [9, 1, 1, 12, "0"],
      sourceApp: " Застосунок ",
      confidence: "0.8",
      data: {
        title: " План ",
        days: [
          {
            label: " Вівторок ",
            meals: [
              { name: " Вівсянка ", kcal: "320", time: " 08:30 " },
              { name: " ", kcal: 20001, notes: " з водою " },
              false,
            ],
          },
          { meals: [] },
        ],
      },
    };
    const records = normalizeRecognition(
      {
        records: [
          mealPlan,
          ...Array.from({ length: 25 }, () => ({ kind: "other" })),
        ],
      },
      15,
    );
    expect(records).toHaveLength(20);
    expect(records[0]).toMatchObject({
      kind: "meal_plan",
      files: [0, 1, 9],
      sourceApp: "Застосунок",
      confidence: 0.8,
      data: {
        title: "План",
        days: [
          {
            label: "Вівторок",
            meals: [
              { name: "Вівсянка", kcal: 320, time: "08:30", notes: null },
              { name: "Прийом їжі", kcal: null, time: null, notes: "з водою" },
            ],
          },
          { label: "День 2", meals: [] },
        ],
      },
    });
  });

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
