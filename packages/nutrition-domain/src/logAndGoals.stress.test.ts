/**
 * Стрес- і property-тести журналу їжі, цілей, стріка, TDEE і день-ключа
 * пристрою (ADR-0078). Каркас property-тестів у `stressKit.testkit.ts`.
 *
 * Часовий пояс пристрою перемикається через `process.env.TZ` усередині
 * тестів і завжди повертається: результат не залежить від поясу машини.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { addDeviceDays, deviceDayKey } from "./deviceDayKey.js";
import {
  clampGoalDelta,
  measuredTdee,
  measuredTdeeFromBalance,
  weightTrendEma,
  MAX_PLAUSIBLE_TDEE_KCAL,
  MIN_PLAUSIBLE_TDEE_KCAL,
  type IntakeDay,
  type WeightPoint,
} from "./adaptiveTdee.js";
import { countKcalStreakDays } from "./kcalStreak.js";
import { suggestRemainingMacros } from "./macroSuggestion.js";
import {
  resolveEffectiveGoal,
  resolveEffectiveGoalsForRange,
  type GoalPeriod,
} from "./nutritionGoals.js";
import {
  getDayMacros,
  getDaySummary,
  lastNDayKeysOldestFirst,
  mergeNutritionLogs,
} from "./nutritionLog.js";
import type { NutritionLogLike } from "./nutritionTypes.js";
import { addWaterMl, subtractWaterMl } from "./waterLog.js";
import { dayLabel, forAll, pick } from "./stressKit.testkit.js";

const ZONES = [
  "UTC",
  "Europe/Kyiv",
  "America/New_York",
  "Asia/Kolkata",
  "Pacific/Kiritimati",
  "Etc/GMT+12",
  "Pacific/Auckland",
  "Australia/Lord_Howe",
] as const;

const initialTz = process.env["TZ"];
function withTz<T>(zone: string, fn: () => T): T {
  process.env["TZ"] = zone;
  try {
    // Страховка: якщо пул воркерів не підхопив зміну, тест не має мовчки
    // перевіряти не той пояс.
    if (zone === "Asia/Kolkata") {
      expect(new Date(Date.UTC(2026, 5, 1)).getTimezoneOffset()).toBe(-330);
    }
    return fn();
  } finally {
    if (initialTz === undefined) delete process.env["TZ"];
    else process.env["TZ"] = initialTz;
  }
}

afterEach(() => {
  vi.useRealTimers();
});

describe("deviceDayKey / addDeviceDays: формат і межі доби в різних поясах", () => {
  it("хвилина до і після півночі пристрою, 29 лютого, межа року, переходи DST", () => {
    for (const zone of ZONES) {
      withTz(zone, () => {
        for (let y = 2024; y <= 2028; y += 1) {
          for (let m = 0; m < 12; m += 1) {
            const days = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
            for (let d = 1; d <= days; d += 1) {
              const here = dayLabel(y, m, d);
              const where = `${zone} ${here}`;
              const midnight = new Date(y, m, d, 0, 0);
              // У поясі без півночі (ґеп DST) 00:00 зсувається на 01:00 того ж дня.
              expect(deviceDayKey(midnight), where).toBe(here);
              expect(deviceDayKey(new Date(y, m, d, 23, 59)), where).toBe(here);
              expect(
                deviceDayKey(new Date(midnight.getTime() - 60_000)),
                where,
              ).toBe(dayLabel(y, m, d - 1));
              expect(deviceDayKey(new Date(y, m, d, 12, 0)), where).toMatch(
                /^\d{4}-\d{2}-\d{2}$/,
              );
            }
          }
        }
      });
    }
  });

  it("addDeviceDays збігається з календарною арифметикою і оборотний", () => {
    for (const zone of ZONES) {
      withTz(zone, () => {
        forAll(
          `addDeviceDays ${zone}`,
          21,
          (r) => ({
            y: 2020 + Math.floor(r() * 12),
            m: Math.floor(r() * 12),
            d: 1 + Math.floor(r() * 28),
            n: Math.floor(r() * 2001) - 1000,
          }),
          ({ y, m, d, n }) => {
            const start = dayLabel(y, m, d);
            const moved = addDeviceDays(start, n);
            expect(moved).toBe(dayLabel(y, m, d + n));
            expect(addDeviceDays(moved, -n)).toBe(start);
          },
          150,
        );
      });
    }
  });

  it("10 000 днів назад: ключі суцільні, строго спадні, без дублів", () => {
    withTz("America/New_York", () => {
      const keys = lastNDayKeysOldestFirst("2026-12-15", 10_000);
      expect(keys).toHaveLength(10_000);
      expect(new Set(keys).size).toBe(10_000);
      for (let i = 1; i < keys.length; i += 1) {
        expect(keys[i]! > keys[i - 1]!).toBe(true);
      }
      expect(keys[keys.length - 1]).toBe("2026-12-15");
    });
  });

  // Інваліду дати нічим замінити, тож потрібне рішення власника: кинути, повернути
  // null чи лишити сміттєвий ключ, який потім отруює Map-и журналу.
  it.fails("невалідна дата на вході не дає «NaN-NaN-NaN»", () => {
    expect(deviceDayKey(new Date(Number.NaN))).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

function mealOf(macros: unknown, id: string): unknown {
  return {
    id,
    name: "x",
    time: "",
    mealType: "snack",
    label: "Перекус",
    macros,
  };
}

describe("getDayMacros / getDaySummary", () => {
  const POISON = [
    Number.NaN,
    Infinity,
    -Infinity,
    -50,
    "abc",
    "",
    null,
    undefined,
    {},
    [],
    "1e999",
  ];

  it("сума дня дорівнює сумі валідних прийомів при будь-якому порядку; сміття суму не отруює", () => {
    forAll(
      "сума дня",
      31,
      (r) =>
        Array.from({ length: Math.floor(r() * 10) }, () => {
          const bad = r() < 0.35;
          const v = bad ? pick(r, POISON) : Math.round(r() * 1e5) / 100;
          return { kcal: v, good: bad ? 0 : (v as number) };
        }),
      (rows) => {
        const expected = rows.reduce((s, x) => s + x.good, 0);
        const log = (order: typeof rows): NutritionLogLike =>
          ({
            "2026-01-01": {
              meals: order.map((x, i) =>
                mealOf(
                  { kcal: x.kcal, protein_g: x.kcal, fat_g: 0, carbs_g: 0 },
                  `m${i}`,
                ),
              ),
            },
          }) as unknown as NutritionLogLike;
        const fwd = getDayMacros(log(rows), "2026-01-01");
        const rev = getDayMacros(log([...rows].reverse()), "2026-01-01");
        for (const m of [fwd, rev]) {
          for (const v of Object.values(m))
            expect(Number.isFinite(v) && v >= 0).toBe(true);
          expect(Math.abs(m.kcal - expected)).toBeLessThanOrEqual(
            1e-6 * Math.max(1, expected),
          );
        }
        const s = getDaySummary(log(rows), "2026-01-01");
        expect(s.estimatedKcalShare).toBeGreaterThanOrEqual(0);
        expect(s.estimatedKcalShare).toBeLessThanOrEqual(1);
      },
    );
  });

  it("mergeNutritionLogs ідемпотентний: merge(L, L) не множить прийоми", () => {
    forAll(
      "merge ідемпотентний",
      32,
      (r) => {
        const log: Record<string, unknown> = {};
        for (let d = 0; d < 1 + Math.floor(r() * 6); d += 1) {
          log[dayLabel(2026, 0, 1 + d)] = {
            meals: Array.from({ length: 1 + Math.floor(r() * 4) }, (_, i) =>
              mealOf({ kcal: Math.floor(r() * 900) }, `d${d}m${i}`),
            ),
          };
        }
        return log;
      },
      (log) => {
        const once = mergeNutritionLogs(log, {});
        const twice = mergeNutritionLogs(once, once);
        expect(twice).toEqual(once);
      },
    );
  });
});

describe("countKcalStreakDays", () => {
  const goalPeriod = (): GoalPeriod[] => [
    {
      id: "g",
      effectiveFrom: "2000-01-01",
      kcal: 2000,
      proteinG: null,
      fatG: null,
      carbsG: null,
      waterMl: null,
      origin: "manual",
      createdAt: "2000-01-01T00:00:00.000Z",
    },
  ];
  const logOf = (kcalByKey: Record<string, number>): NutritionLogLike =>
    Object.fromEntries(
      Object.entries(kcalByKey).map(([k, v]) => [
        k,
        { meals: [mealOf({ kcal: v }, `m${k}`)] },
      ]),
    ) as unknown as NutritionLogLike;

  it("серія = k учорашніх днів у нормі; сьогодні: норма +1, недобір 0, перебір скидає", () => {
    for (const zone of ["UTC", "America/New_York", "Pacific/Auckland"]) {
      withTz(zone, () => {
        forAll(
          `стрік ${zone}`,
          41,
          (r) => ({
            k: Math.floor(r() * 30),
            today: pick(r, ["within", "below", "over", "none"] as const),
            start: dayLabel(
              2026,
              Math.floor(r() * 12),
              1 + Math.floor(r() * 28),
            ),
          }),
          ({ k, today, start }) => {
            const kcal: Record<string, number> = {};
            for (let i = 1; i <= k; i += 1)
              kcal[addDeviceDays(start, -i)] = 1900 + (i % 5) * 50;
            // Пропуск дня перед серією: нічого не записано.
            kcal[addDeviceDays(start, -(k + 2))] = 2000;
            if (today === "within") kcal[start] = 2000;
            if (today === "below") kcal[start] = 300;
            if (today === "over") kcal[start] = 5000;
            const expected =
              today === "over" ? 0 : k + (today === "within" ? 1 : 0);
            expect(countKcalStreakDays(logOf(kcal), goalPeriod(), start)).toBe(
              expected,
            );
          },
          120,
        );
      });
    }
  });

  it("порожній лог: 0; 10 000 днів у нормі: рівно стеля сканування, швидко", () => {
    expect(countKcalStreakDays({}, goalPeriod(), "2026-06-01")).toBe(0);
    const kcal: Record<string, number> = {};
    for (let i = 0; i < 10_000; i += 1)
      kcal[addDeviceDays("2026-06-01", -i)] = 2000;
    const t0 = performance.now();
    const streak = countKcalStreakDays(logOf(kcal), goalPeriod(), "2026-06-01");
    expect(performance.now() - t0).toBeLessThan(3000);
    expect(streak).toBe(400);
  });
});

describe("adaptiveTdee", () => {
  const WEIRD = [Number.NaN, Infinity, -Infinity, -70, 0];

  it("measuredTdee на довільних даних: або null, або в фізіологічних межах без NaN", () => {
    forAll(
      "TDEE",
      51,
      (r) => {
        const nDays = Math.floor(r() * 30);
        const nW = Math.floor(r() * 20);
        const base = 60 + r() * 60;
        const trend = (r() - 0.5) * 0.2;
        const intake: IntakeDay[] = Array.from({ length: nDays }, (_, i) => ({
          dateKey: dayLabel(2026, 0, 1 + i),
          kcal: r() < 0.08 ? pick(r, WEIRD) : 1200 + r() * 2500,
          complete: r() < 0.9,
        }));
        const weights: WeightPoint[] = Array.from({ length: nW }, (_, i) => ({
          dateKey:
            r() < 0.05
              ? "bad-key"
              : dayLabel(2026, 0, 1 + Math.floor(r() * 30) + (i % 2)),
          weightKg:
            r() < 0.08
              ? pick(r, WEIRD)
              : r() < 0.1
                ? base * 5
                : base + trend * i,
        }));
        return { intake, weights };
      },
      ({ intake, weights }) => {
        const res = measuredTdee(intake, weights);
        if (res === null) return;
        for (const v of Object.values(res))
          expect(Number.isFinite(v)).toBe(true);
        expect(res.tdeeKcal).toBeGreaterThanOrEqual(MIN_PLAUSIBLE_TDEE_KCAL);
        expect(res.tdeeKcal).toBeLessThanOrEqual(MAX_PLAUSIBLE_TDEE_KCAL);
      },
    );
  });

  it("0 і 1 точка ваги, однакові ваги, ті самі дні: null або нульова зміна, без NaN", () => {
    expect(weightTrendEma([])).toBeNull();
    expect(
      weightTrendEma([{ dateKey: "2026-01-01", weightKg: 80 }]),
    ).toBeNull();
    const flat = Array.from({ length: 10 }, (_, i) => ({
      dateKey: dayLabel(2026, 0, 1 + i),
      weightKg: 80,
    }));
    expect(weightTrendEma(flat)?.deltaKg).toBeCloseTo(0, 9);
    const sameDay = [
      { dateKey: "2026-01-01", weightKg: 80 },
      { dateKey: "2026-01-01", weightKg: 81 },
    ];
    expect(weightTrendEma(sameDay)).toBeNull();
    const intake = Array.from({ length: 12 }, (_, i) => ({
      dateKey: dayLabel(2026, 0, 1 + i),
      kcal: 2400,
      complete: true,
    }));
    expect(measuredTdee(intake, flat)?.tdeeKcal).toBe(2400);
  });

  it("measuredTdeeFromBalance і clampGoalDelta не віддають NaN на брудному вході", () => {
    const dirty = [Number.NaN, Infinity, -Infinity, -1, 0, 1, 2500, 1e12];
    for (const a of dirty) {
      for (const b of dirty) {
        const t = measuredTdeeFromBalance(a, b, 14);
        expect(t === null || (Number.isFinite(t) && t > 0)).toBe(true);
        for (const c of dirty) {
          const out = clampGoalDelta(a, b, c);
          expect(Number.isFinite(out), `${a} ${b} ${c}`).toBe(true);
          if (Number.isFinite(c))
            expect(out).toBeGreaterThanOrEqual(Math.round(c));
        }
      }
    }
  });
});

describe("suggestRemainingMacros", () => {
  it("пропозиція + введене дає ціль знизу з похибкою < 45 ккал і без відʼємних грамів", () => {
    forAll(
      "макро",
      61,
      (r) => {
        const maybe = (max: number): number | null =>
          r() < 0.45 ? null : Math.floor(r() * max);
        return {
          kcal:
            r() < 0.05
              ? pick(r, [Number.NaN, -5, 0, Infinity])
              : Math.floor(r() * 7000),
          protein_g: maybe(300),
          fat_g: maybe(200),
          carbs_g: maybe(500),
          weightKg:
            r() < 0.3 ? null : pick(r, [0, -3, 1, 40, 70, 150, 600, 1e6]),
        };
      },
      (input) => {
        const res = suggestRemainingMacros(input);
        if (res.status !== "ready") return;
        const entered =
          (input.protein_g ?? 0) * 4 +
          (input.fat_g ?? 0) * 9 +
          (input.carbs_g ?? 0) * 4;
        const add =
          (res.macros.protein_g ?? 0) * 4 +
          (res.macros.fat_g ?? 0) * 9 +
          (res.macros.carbs_g ?? 0) * 4;
        for (const g of Object.values(res.macros)) {
          expect(Number.isFinite(g) && g > 0 && g % 5 === 0).toBe(true);
        }
        expect(entered + add).toBeLessThanOrEqual(input.kcal + 1e-9);
        expect(input.kcal - (entered + add)).toBeLessThan(45 + 1e-9);
      },
      1500,
    );
  });
});

describe("цілі", () => {
  const mk = (
    i: number,
    day: string,
    createdAt: string,
    kcal: number,
  ): GoalPeriod => ({
    id: `p${i}`,
    effectiveFrom: day,
    kcal,
    proteinG: null,
    fatG: null,
    carbsG: null,
    waterMl: null,
    origin: "manual",
    createdAt,
    deletedAt: i % 7 === 0 ? "2026-12-01T00:00:00Z" : null,
  });

  it("діапазонний і поштучний розв'язок збігаються й не залежать від порядку періодів", () => {
    forAll(
      "цілі",
      71,
      (r) => {
        const used = new Set<string>();
        const periods = Array.from(
          { length: 1 + Math.floor(r() * 8) },
          (_, i) => {
            const day = dayLabel(2026, 0, 1 + Math.floor(r() * 20));
            let ms = Date.UTC(2026, 0, 1) + Math.floor(r() * 1e6) * 1000;
            while (used.has(`${day}${ms}`)) ms += 1000;
            used.add(`${day}${ms}`);
            return mk(
              i,
              day,
              new Date(ms).toISOString(),
              1000 + Math.floor(r() * 2000),
            );
          },
        );
        return {
          periods,
          perm: periods.map((_, i) => i).sort(() => r() - 0.5),
        };
      },
      ({ periods, perm }) => {
        const shuffled = perm.map((i) => periods[i]!);
        const range = resolveEffectiveGoalsForRange(
          periods,
          "2025-12-28",
          "2026-02-05",
        );
        for (const [key, goal] of range) {
          expect(goal).toEqual(resolveEffectiveGoal(periods, key));
          expect(goal.kcal).toEqual(resolveEffectiveGoal(shuffled, key).kcal);
        }
      },
      200,
    );
  });
});

describe("вода", () => {
  it("будь-яка послідовність add/sub лишає значення додатними цілими", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 2, 8, 23, 59));
    forAll(
      "вода",
      81,
      (r) =>
        Array.from({ length: 1 + Math.floor(r() * 12) }, () => ({
          add: r() < 0.5,
          ml: pick(r, [
            250,
            0,
            -5,
            Number.NaN,
            Infinity,
            "300",
            "abc",
            12.9,
            1e15,
            null,
          ]),
        })),
      (ops) => {
        let log: Record<string, number> = {};
        for (const op of ops)
          log = op.add ? addWaterMl(log, op.ml) : subtractWaterMl(log, op.ml);
        for (const [k, v] of Object.entries(log)) {
          expect(k).toMatch(/^\d{4}-\d{2}-\d{2}$/);
          expect(Number.isInteger(v) && v > 0).toBe(true);
        }
      },
    );
  });
});
