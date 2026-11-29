import { describe, expect, it } from "vitest";
import { deriveWorkoutTitle } from "./workoutTitle.js";
import { computeWorkoutHistoryStats } from "./historyStats.js";
import { PROGRAM_CATALOGUE } from "../programs/catalogue.js";

const strength = (nameUk: string, sets: object[]) => ({
  exerciseId: nameUk,
  nameUk,
  type: "strength",
  sets,
});

describe("deriveWorkoutTitle", () => {
  it("програма: назва програми й сесії з каталогу", () => {
    const program = PROGRAM_CATALOGUE[0]!;
    const entry = program.schedule[1]!;
    const t = deriveWorkoutTitle({
      programRef: { programId: program.id, slot: 1 },
      items: [],
    });
    expect(t).toEqual({
      source: "program",
      title: `${program.name} · ${entry.name}`,
    });
  });

  it("невідома програма падає в назву за вправами", () => {
    const t = deriveWorkoutTitle({
      programRef: { programId: "gone", slot: 0 },
      items: [strength("Присідання", [{ weightKg: 80, reps: 5 }])],
    });
    expect(t).toEqual({ source: "exercises", title: "Присідання" });
  });

  it("заняття з «Заняття й час» називається власною назвою", () => {
    const t = deriveWorkoutTitle({
      items: [
        {
          exerciseId: "activity:yoga",
          nameUk: "Йога",
          type: "time",
          durationSec: 1800,
        },
      ],
    });
    expect(t).toEqual({ source: "activity", title: "Йога" });
  });

  it("перші дві зроблені вправи й «+N» за решту", () => {
    const done = { weightKg: 60, reps: 8 };
    const t = deriveWorkoutTitle({
      items: [
        strength("Жим лежачи", [done]),
        strength("Тяга блока", [done]),
        strength("Розведення", [done]),
        strength("French press", [done]),
        strength("Не зроблено", [{ weightKg: 20, reps: 0 }]),
      ],
    });
    expect(t?.title).toBe("Жим лежачи, Тяга блока +2");
  });

  it("без зроблених підходів називає за запланованим, дублі зливає", () => {
    const plan = { weightKg: 60, reps: 0, done: false };
    const t = deriveWorkoutTitle({
      items: [strength("Жим", [plan]), strength("Жим", [plan])],
    });
    expect(t?.title).toBe("Жим");
  });

  it("«+N» рахується від числа вправ, а не унікальних назв", () => {
    const done = { weightKg: 60, reps: 8 };
    const t = deriveWorkoutTitle({
      items: [
        strength("Жим", [done]),
        strength("Жим", [done]),
        strength("Тяга", [done]),
      ],
    });
    expect(t?.title).toBe("Жим, Тяга +1");
  });

  it("порожнє тренування: null", () => {
    expect(deriveWorkoutTitle({ items: [] })).toBeNull();
    expect(deriveWorkoutTitle(null)).toBeNull();
  });
});

describe("computeWorkoutHistoryStats", () => {
  it("силове: підходи, обʼєм і тривалість; timedOnly=false", () => {
    const s = computeWorkoutHistoryStats({
      startedAt: "2026-11-01T10:00:00.000Z",
      endedAt: "2026-11-01T10:45:00.000Z",
      items: [
        strength("Жим", [
          { weightKg: 80, reps: 8 },
          { weightKg: 80, reps: 8 },
          { weightKg: 40, reps: 10, setType: "warmup" },
        ]),
      ],
    });
    expect(s).toMatchObject({
      durationSec: 2700,
      itemCount: 1,
      doneItemCount: 1,
      setCount: 2,
      tonnageKg: 1280,
      timedOnly: false,
      distanceM: 0,
      paceMinKm: null,
    });
  });

  it("кардіо: дистанція, час і темп; timedOnly=true", () => {
    const s = computeWorkoutHistoryStats({
      startedAt: "2026-11-01T10:00:00.000Z",
      endedAt: "2026-11-01T10:30:00.000Z",
      items: [
        {
          type: "distance",
          measure: "distance_time",
          sets: [{ weightKg: 0, reps: 0, durationSec: 1650, distanceM: 5000 }],
        },
      ],
    });
    expect(s.timedOnly).toBe(true);
    expect(s.distanceM).toBe(5000);
    expect(s.cardioDurationSec).toBe(1650);
    expect(s.paceMinKm).toBeCloseTo(5.5, 5);
  });

  it("«Заняття й час»: лише тривалість, без дистанції й темпу", () => {
    const s = computeWorkoutHistoryStats({
      startedAt: "2026-11-01T10:00:00.000Z",
      endedAt: "2026-11-01T10:40:00.000Z",
      items: [{ type: "time", durationSec: 2400 }],
    });
    expect(s.timedOnly).toBe(true);
    expect(s.durationSec).toBe(2400);
    expect(s.distanceM).toBe(0);
    expect(s.paceMinKm).toBeNull();
  });

  it("старий запис кардіо без підходів бере суми з вправи", () => {
    const s = computeWorkoutHistoryStats({
      items: [{ type: "distance", distanceM: 3000, durationSec: 900 }],
    });
    expect(s.distanceM).toBe(3000);
    expect(s.paceMinKm).toBeCloseTo(5, 5);
  });

  it("незавершене тренування: тривалості немає", () => {
    const s = computeWorkoutHistoryStats({
      startedAt: "2026-11-01T10:00:00.000Z",
      endedAt: null,
      items: [],
    });
    expect(s.durationSec).toBeNull();
    expect(s.timedOnly).toBe(false);
  });
});
