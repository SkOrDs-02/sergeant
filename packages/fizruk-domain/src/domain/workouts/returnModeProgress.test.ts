import { describe, expect, it } from "vitest";

import {
  epley1rmClamped,
  getExercisePR,
  personalRecordsExerciseCount,
  suggestNextSet,
} from "../../lib/workoutStats.js";
import { computeTopPRs } from "../dashboard/topPRs.js";
import { computeNextSetAging } from "./nextSetAging.js";
import {
  collectStrengthSessionPoints,
  type OneRmSessionPoint,
} from "./oneRmAging.js";
import {
  collectExerciseHistory,
  computeExerciseBest,
} from "./exerciseDetail.js";

/**
 * Аудит Фізрука 2026-11-29: режим повернення не закінчувався, якщо йти за
 * підказкою. Ці тести ходять за підказкою до кінця: «іду за підказкою N
 * сесій — вага не падає, режим закінчується».
 */

const DAY = 24 * 60 * 60 * 1000;
const T0 = Date.parse("2026-01-10T10:00:00.000Z");
const iso = (ms: number) => new Date(ms).toISOString();

const SQUAT = { equipment: ["barbell"], primaryGroup: "quadriceps" };
const CURL = { equipment: ["dumbbell"], primaryGroup: "biceps" };

interface Walk {
  /** Вага/повтори, які людина клала в кожній сесії після паузи. */
  readonly done: { weightKg: number; reps: number; returnMode: boolean }[];
  readonly exitedAt: number;
}

/**
 * Пік (дві сесії) → пауза → `n` сесій, у кожній людина робить РІВНО те, що
 * радила підказка після попередньої (перша сесія — підказка від останнього
 * підходу до паузи).
 */
function followHint(
  peak: { weightKg: number; reps: number },
  pauseDays: number,
  exercise: typeof SQUAT,
  n: number,
): Walk {
  const sessions: OneRmSessionPoint[] = [
    { at: iso(T0), best1rm: epley1rmClamped(peak) },
    { at: iso(T0 + 3 * DAY), best1rm: epley1rmClamped(peak) },
  ];
  let lastSet: { weightKg: number; reps: number } = peak;
  let lastAt = T0 + 3 * DAY;
  let now = lastAt + pauseDays * DAY;
  const done: Walk["done"] = [];
  let exitedAt = -1;
  for (let i = 0; i <= n; i++) {
    const aging = computeNextSetAging({
      lastBest1rm: epley1rmClamped(lastSet),
      lastSessionAt: iso(lastAt),
      sessions,
      now,
    });
    const hint = suggestNextSet(lastSet, { exercise, aging });
    if (!hint) throw new Error("no hint");
    if (i > 0) done.push({ ...lastSet, returnMode: aging.returnMode });
    if (!aging.returnMode && exitedAt < 0) exitedAt = i;
    lastSet = { weightKg: hint.weightKg, reps: hint.reps };
    lastAt = now;
    sessions.push({ at: iso(lastAt), best1rm: epley1rmClamped(lastSet) });
    now = lastAt + 3 * DAY;
  }
  return { done, exitedAt };
}

describe("режим повернення закінчується, коли йдеш за підказкою", () => {
  it("5 повторів: пік 120×5, пауза 4 міс — вага не падає, вихід ≤ 20 сесій", () => {
    const walk = followHint({ weightKg: 120, reps: 5 }, 122, SQUAT, 24);
    expect(walk.exitedAt).toBeGreaterThan(0);
    expect(walk.exitedAt).toBeLessThanOrEqual(20);
    for (let i = 1; i < walk.done.length; i++) {
      expect(walk.done[i]!.weightKg).toBeGreaterThanOrEqual(
        walk.done[i - 1]!.weightKg,
      );
    }
    // Перша підказка після паузи знижена (орієнтир 105 → 75% від 120 = 90).
    expect(walk.done[0]!.weightKg).toBe(90);
  });

  it("12 повторів: підсобна 40×10 → 4 міс → за підказкою вага не падає спіраллю, вихід ≤ 20 сесій", () => {
    const walk = followHint({ weightKg: 40, reps: 10 }, 122, CURL, 24);
    expect(walk.exitedAt).toBeGreaterThan(0);
    expect(walk.exitedAt).toBeLessThanOrEqual(20);
    const weights = walk.done.map((d) => d.weightKg);
    for (let i = 1; i < weights.length; i++) {
      expect(weights[i]!).toBeGreaterThanOrEqual(weights[i - 1]!);
    }
    expect(Math.min(...weights)).toBeGreaterThan(0);
  });

  it("вправа на 12-15 повторів: пік 20×12, пауза 90 днів, 20×12 — без спіралі 20→15→12.5", () => {
    const walk = followHint({ weightKg: 20, reps: 12 }, 90, CURL, 12);
    const weights = walk.done.map((d) => d.weightKg);
    expect(Math.min(...weights)).toBeGreaterThanOrEqual(15);
    for (let i = 1; i < weights.length; i++) {
      expect(weights[i]!).toBeGreaterThanOrEqual(weights[i - 1]!);
    }
    expect(walk.exitedAt).toBeGreaterThanOrEqual(0);
  });

  it("мʼякий режим веде повтори вгору в межах діапазону, а не стоїть на мінімумі", () => {
    const aging = {
      returnMode: true,
      returnReason: "layoff",
      reductionPct: 0,
    };
    const s = suggestNextSet(
      { weightKg: 65, reps: 5 },
      { exercise: SQUAT, aging },
    );
    expect(s).toMatchObject({ weightKg: 65, reps: 6, softMode: true });
  });

  it("стеля повторів: перша сесія після паузи лишає вагу (канон §6: 60×8 → 60×5)", () => {
    const aging = {
      returnMode: true,
      returnReason: "layoff",
      reductionPct: 0,
      weightStepAllowed: false,
    };
    const s = suggestNextSet(
      { weightKg: 60, reps: 8 },
      { exercise: SQUAT, aging },
    );
    expect(s).toMatchObject({ weightKg: 60, reps: 5, softMode: true });
  });

  it("стеля повторів після ≥2 сесій повернення дозволяє крок ваги", () => {
    const aging = {
      returnMode: true,
      returnReason: "layoff",
      reductionPct: 0,
      weightStepAllowed: true,
    };
    const s = suggestNextSet(
      { weightKg: 60, reps: 8 },
      { exercise: SQUAT, aging },
    );
    expect(s).toMatchObject({ weightKg: 65, reps: 5, softMode: true });
  });

  it("травма: у 21-денному вікні підказка не знижує вагу на кожній сесії (−10% двічі)", () => {
    const cleared = T0;
    const sessions: OneRmSessionPoint[] = [
      {
        at: iso(T0 - 20 * DAY),
        best1rm: epley1rmClamped({ weightKg: 100, reps: 5 }),
      },
    ];
    let set: { weightKg: number; reps: number } = { weightKg: 100, reps: 5 };
    const used: number[] = [];
    for (let i = 0; i < 4; i++) {
      const at = cleared + (i + 1) * 3 * DAY;
      const aging = computeNextSetAging({
        lastBest1rm: epley1rmClamped(set),
        lastSessionAt: sessions[sessions.length - 1]!.at,
        sessions,
        injuryClearedAt: iso(cleared),
        now: at,
      });
      const hint = suggestNextSet(set, { exercise: SQUAT, aging });
      used.push(hint!.weightKg);
      set = { weightKg: hint!.weightKg, reps: hint!.reps };
      sessions.push({ at: iso(at), best1rm: epley1rmClamped(set) });
    }
    // Перша підказка −10% (100 → 90), далі 90 тримається, не 80 → 70.
    expect(used[0]).toBe(90);
    expect(used.slice(1).every((w) => w >= 90)).toBe(true);
  });
});

describe("epley1rmClamped і collectStrengthSessionPoints: одна шкала", () => {
  it("повтори понад кеп рахуються як кеп, не як 0", () => {
    expect(epley1rmClamped({ weightKg: 20, reps: 12 })).toBeCloseTo(
      20 * (1 + 10 / 30),
      6,
    );
    expect(epley1rmClamped({ weightKg: 20, reps: 10 })).toBeCloseTo(
      epley1rmClamped({ weightKg: 20, reps: 15 }),
      6,
    );
    expect(epley1rmClamped({ weightKg: 100, reps: 1 })).toBe(100);
    expect(epley1rmClamped({ weightKg: 0, reps: 5 })).toBe(0);
  });

  it("вправа «лише повтори»: сесія є точкою, але e1RM від залишкової ваги = 0", () => {
    const history = collectExerciseHistory(
      [
        {
          id: "w1",
          startedAt: iso(T0),
          endedAt: iso(T0 + 3600_000),
          items: [
            {
              id: "i1",
              exerciseId: "pu",
              nameUk: "Підтягування",
              type: "strength",
              measure: "reps",
              musclesPrimary: [],
              musclesSecondary: [],
              sets: [{ weightKg: 80, reps: 8 }],
            },
          ],
        },
      ] as never,
      "pu",
    );
    const points = collectStrengthSessionPoints(history);
    expect(points).toHaveLength(1);
    expect(points[0]!.best1rm).toBe(0);
    expect(computeExerciseBest(history).best1rm).toBe(0);
  });
});

describe("«лише повтори» не дає PR за залишковою вагою (як тоннаж)", () => {
  const repsOnly = [
    {
      startedAt: "2026-11-20T10:00:00Z",
      endedAt: "2026-11-20T11:00:00Z",
      items: [
        {
          exerciseId: "pu",
          type: "strength",
          measure: "reps",
          sets: [{ weightKg: 80, reps: 8 }],
        },
      ],
    },
  ];
  const weighted = [
    {
      startedAt: "2026-11-20T10:00:00Z",
      endedAt: "2026-11-20T11:00:00Z",
      items: [
        {
          exerciseId: "pu",
          type: "strength",
          measure: "weight_reps",
          sets: [{ weightKg: 80, reps: 8 }],
        },
      ],
    },
  ];

  it("getExercisePR / personalRecordsExerciseCount", () => {
    expect(getExercisePR(repsOnly, "pu").best1rm).toBe(0);
    expect(getExercisePR(weighted, "pu").best1rm).toBeGreaterThan(0);
    expect(personalRecordsExerciseCount(repsOnly)).toBe(0);
    expect(personalRecordsExerciseCount(weighted)).toBe(1);
  });

  it("computeTopPRs", () => {
    expect(computeTopPRs(repsOnly as never)).toEqual([]);
    expect(computeTopPRs(weighted as never)).toHaveLength(1);
  });
});
