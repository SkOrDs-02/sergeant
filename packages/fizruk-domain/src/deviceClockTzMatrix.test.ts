/**
 * Матриця часових поясів для лічильників Фізрука (ADR-0078: доба й тиждень за
 * годинником ПРИСТРОЮ).
 *
 * Ідея з аудиту модуля 2026-11-29: окремі функції вже мають TZ-тести, але
 * кожна у своєму файлі й лише з Києвом та Нью-Йорком. Тут одні й ті самі
 * інваріанти проганяються через чотири пояси: Київ (+2, DST), Нью-Йорк (-5,
 * DST), Токіо (+9, без DST) і Кірітіматі (+14, найраніша доба на Землі).
 *
 * Усі моменти будуються з ЛОКАЛЬНИХ компонентів `new Date(y, m, d, h, min)`
 * після виставлення `process.env.TZ`, тому «неділя 23:30» означає неділю 23:30
 * у кожному поясі, а не один UTC-момент.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { computeWeeklyTotals } from "./domain/dashboard/dashboardKpis.js";
import { computeWeeklyStreakBreakdown } from "./domain/dashboard/weeklyStreak.js";
import { aggregatePlannedByDate } from "./domain/plan/selectors.js";
import { PROGRAM_CATALOGUE } from "./domain/programs/catalogue.js";
import {
  resolveProgramCursor,
  resolveProgramDay,
} from "./domain/programs/cursor.js";
import { computeRecoveryBy } from "./lib/recoveryCompute.js";
import {
  countCompletedInCurrentWeek,
  weeklyVolumeSeriesNow,
} from "./lib/workoutStats.js";

const ZONES = [
  "Europe/Kyiv",
  "America/New_York",
  "Asia/Tokyo",
  "Pacific/Kiritimati",
] as const;

/** `getTimezoneOffset()` у листопаді 2026: контроль, що `TZ` справді діє. */
const NOV_OFFSET_MIN: Record<(typeof ZONES)[number], number> = {
  "Europe/Kyiv": -120,
  "America/New_York": 300,
  "Asia/Tokyo": -540,
  "Pacific/Kiritimati": -840,
};

const ORIGINAL_TZ = process.env["TZ"];

/** Локальний момент: 2026, листопад, день `d`, `h:min`. Пн 23.11 … Нд 29.11. */
const nov = (d: number, h = 0, min = 0) => new Date(2026, 10, d, h, min);

/** Повноцінне тренування: три зараховані підходи 60 × 5 = 900 кг. */
function fullWorkout(
  startedAt: Date,
  endedAt: Date,
  extra: Record<string, unknown> = {},
) {
  return {
    id: `w-${startedAt.getTime()}`,
    startedAt: startedAt.toISOString(),
    endedAt: endedAt.toISOString(),
    items: [
      {
        type: "strength" as const,
        musclesPrimary: ["chest"],
        sets: [
          { weightKg: 60, reps: 5 },
          { weightKg: 60, reps: 5 },
          { weightKg: 60, reps: 5 },
        ],
      },
    ],
    ...extra,
  };
}

describe.each(ZONES)("годинник пристрою: %s", (zone) => {
  beforeEach(() => {
    process.env["TZ"] = zone;
  });
  afterEach(() => {
    if (ORIGINAL_TZ === undefined) delete process.env["TZ"];
    else process.env["TZ"] = ORIGINAL_TZ;
  });

  it("пояс застосовано (інакше матриця нічого б не перевіряла)", () => {
    expect(new Date(2026, 10, 25, 12).getTimezoneOffset()).toBe(
      NOV_OFFSET_MIN[zone],
    );
  });

  describe("тренування через північ: нд 23:30 → пн 00:30", () => {
    // Тиждень завершеного тренування визначає КІНЕЦЬ (`endedAt`) в усіх
    // лічильниках: сесія, що перейшла в понеділок, — тренування понеділка.
    const w = () => fullWorkout(nov(22, 23, 30), nov(23, 0, 30));

    it("кінець у понеділок: усі лічильники бачать його в поточному тижні", () => {
      const now = nov(25, 12);
      const workouts = [w()];

      expect(computeWeeklyTotals(workouts, now)).toEqual({
        count: 1,
        volumeKg: 900,
      });
      expect(countCompletedInCurrentWeek(workouts, now.getTime())).toBe(1);

      const series = weeklyVolumeSeriesNow(workouts, now.getTime());
      expect(series.volumeKg[0]).toBe(900);
      expect(series.volumeKg.reduce((a, b) => a + b, 0)).toBe(900);

      const streak = computeWeeklyStreakBreakdown(workouts, {
        targetPerWeek: 1,
        now,
      });
      expect(streak.currentWeekWorkouts).toBe(1);
      expect(streak.weeks).toBe(1);
    });

    it("неділя 23:59 того ж тижня: ще в тому самому тижні в усіх лічильниках", () => {
      const now = nov(29, 23, 59);
      const workouts = [w()];
      expect(computeWeeklyTotals(workouts, now).count).toBe(1);
      expect(countCompletedInCurrentWeek(workouts, now.getTime())).toBe(1);
      expect(weeklyVolumeSeriesNow(workouts, now.getTime()).volumeKg[0]).toBe(
        900,
      );
      expect(
        computeWeeklyStreakBreakdown(workouts, { targetPerWeek: 1, now })
          .currentWeekWorkouts,
      ).toBe(1);
    });

    it("наступний понеділок 00:10: тиждень минув в усіх лічильниках", () => {
      const now = nov(30, 0, 10);
      const workouts = [w()];
      expect(computeWeeklyTotals(workouts, now).count).toBe(0);
      expect(countCompletedInCurrentWeek(workouts, now.getTime())).toBe(0);
      expect(
        weeklyVolumeSeriesNow(workouts, now.getTime()).volumeKg.every(
          (v) => v === 0,
        ),
      ).toBe(true);
      const streak = computeWeeklyStreakBreakdown(workouts, {
        targetPerWeek: 1,
        now,
      });
      expect(streak.currentWeekWorkouts).toBe(0);
      // Попередній тиждень зараховано: серія не обнулилась.
      expect(streak.weeks).toBe(1);
    });

    it("минулий тиждень: той самий запис у ньому не лічиться тут", () => {
      // Кінець у неділю 22.11 23:50 (до півночі) — тиждень 16–22.11.
      const before = fullWorkout(nov(22, 22, 40), nov(22, 23, 50));
      const now = nov(25, 12);
      expect(computeWeeklyTotals([before], now).count).toBe(0);
      expect(countCompletedInCurrentWeek([before], now.getTime())).toBe(0);
    });
  });

  describe("computeRecoveryBy: daysSince", () => {
    const daysSince = (startedAt: Date, now: Date) =>
      computeRecoveryBy(
        [
          {
            startedAt: startedAt.toISOString(),
            items: [
              {
                type: "strength" as const,
                musclesPrimary: ["chest"],
                sets: [{ weightKg: 60, reps: 8 }],
              } as never,
            ],
          },
        ],
        {},
        now.getTime(),
      )["chest"]?.daysSince;

    it("вчора ввечері → сьогодні вранці = 1", () => {
      expect(daysSince(nov(24, 21, 0), nov(25, 7, 0))).toBe(1);
    });
    it("сьогодні вранці → сьогодні ввечері = 0", () => {
      expect(daysSince(nov(25, 7, 0), nov(25, 21, 0))).toBe(0);
    });
    it("23:50 → 00:10 наступної доби = 1", () => {
      expect(daysSince(nov(24, 23, 50), nov(25, 0, 10))).toBe(1);
    });
  });

  describe("aggregatePlannedByDate", () => {
    it("ключ — доба пристрою, а не UTC-префікс", () => {
      const sun = nov(22, 23, 30);
      const mon = nov(23, 0, 30);
      const by = aggregatePlannedByDate([
        { id: "a", planned: true, startedAt: sun.toISOString() },
        { id: "b", planned: true, startedAt: mon.toISOString() },
        // Без часу — уже день-ключ.
        { id: "c", planned: true, startedAt: "2026-11-24" },
      ]);
      expect(by["2026-11-22"]?.map((x) => x.id)).toEqual(["a"]);
      expect(by["2026-11-23"]?.map((x) => x.id)).toEqual(["b"]);
      expect(by["2026-11-24"]?.map((x) => x.id)).toEqual(["c"]);
    });
  });

  describe("resolveProgramCursor: сесія через північ", () => {
    const ss = PROGRAM_CATALOGUE.find((p) => p.id === "starting_strength")!;
    const session = () =>
      fullWorkout(nov(22, 23, 30), nov(23, 0, 30), {
        programRef: { programId: ss.id, slot: 0 },
      });

    it("слот просувається незалежно від поясу", () => {
      const c = resolveProgramCursor(ss, [session()], nov(23, 8));
      expect(c?.slot).toBe(1);
    });

    it("«сьогодні закрито» рахується від ПОЧАТКУ сесії за добою пристрою", () => {
      // Початок — неділя 23:30: у неділю 23:45 день закрито, у понеділок
      // уранці — вже ні, хоч сесія й закінчилась у понеділок.
      expect(
        resolveProgramCursor(ss, [session()], nov(22, 23, 45))?.doneToday,
      ).toBe(true);
      expect(resolveProgramCursor(ss, [session()], nov(23, 8))?.doneToday).toBe(
        false,
      );
    });
  });

  describe("resolveProgramDay: день тижня розкладу", () => {
    const ss = PROGRAM_CATALOGUE.find((p) => p.id === "starting_strength")!;

    it("понеділок 00:10 пристрою вже тренувальний, неділя 23:50 ще відпочинок", () => {
      expect(
        resolveProgramDay(ss, [], nov(23, 0, 10)).today?.schedule.day,
      ).toBe(1);
      const sunday = resolveProgramDay(ss, [], nov(22, 23, 50));
      expect(sunday.today).toBeNull();
      expect(sunday.rest?.daysFromNow).toBe(1);
    });
  });
});
