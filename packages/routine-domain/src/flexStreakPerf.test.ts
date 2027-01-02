import { computeWeeklyStreakBreakdownFromInstants } from "@sergeant/shared";
import { describe, expect, it } from "vitest";

import { dayNumberFromKey, keyFromDayNumber } from "./dayNumbers.js";
import {
  flexibleMaxStreakAllTime,
  flexibleStreakBreakdown,
  longestStreakAcrossHabits,
  longestStreakForHabit,
} from "./flexStreak.js";
import { maxStreakAllTime, streakForHabit } from "./streaks.js";
import type { Habit, HabitSkip } from "./types.js";
import { habitCountsTowardMetrics } from "./schedule.js";
import { weekEndKeyForDateKey, weeklyTargetForDate } from "./weeklyTarget.js";
import { weeklyGoalStreakWeeks } from "./weeklyGoalStreak.js";

/** Детермінований PRNG (mulberry32): тест не флакає і відтворюється за seed. */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const BASE = dayNumberFromKey("2025-01-01");
const key = (offset: number) => keyFromDayNumber(BASE + offset);
const SKIP: HabitSkip = { reason: "sick", at: "2025-01-01T09:00:00.000Z" };

// ---- Еталони: дослівні копії старих реалізацій (O(n²) / Intl на крок) ----

function oldFlexibleMax(
  habit: Habit,
  completions: string[],
  skips: Record<string, HabitSkip>,
): number {
  if (!habitCountsTowardMetrics(habit)) return 0;
  let best = 0;
  for (const k of completions) {
    const days = flexibleStreakBreakdown(habit, completions, k, {
      skipsForHabit: skips,
    }).days;
    if (days > best) best = days;
  }
  return best;
}

function oldWeeklyWeeks(
  habit: Habit,
  completions: string[],
  todayKey: string,
): number {
  return computeWeeklyStreakBreakdownFromInstants(
    completions.map((k) => `${k}T12:00:00.000Z`),
    {
      now: new Date(`${todayKey}T12:00:00.000Z`),
      targetPerWeek: weeklyTargetForDate(habit, todayKey),
      targetForWeek: (weekStartKey) =>
        weeklyTargetForDate(habit, weekEndKeyForDateKey(weekStartKey)),
    },
  ).weeks;
}

function oldWeeklyMax(habit: Habit, completions: string[]): number {
  const sorted = [...completions].sort();
  let best = 0;
  for (const k of sorted) {
    best = Math.max(best, oldWeeklyWeeks(habit, sorted, k));
  }
  return best;
}

describe("еквівалентність нових проходів старим реалізаціям", () => {
  const dailyRnd = prng(20261129);
  const dailyCases = Array.from({ length: 400 }, () => {
    const rnd = dailyRnd;
    const span = 20 + Math.floor(rnd() * 140);
    const density = 0.3 + rnd() * 0.65;
    const done: string[] = [];
    const skips: Record<string, HabitSkip> = {};
    for (let i = 0; i < span; i++) {
      const r = rnd();
      if (r < density) done.push(key(i));
      else if (r < density + 0.08) skips[key(i)] = SKIP;
    }
    const recurrences = ["daily", "weekdays", "weekly"] as const;
    const habit: Habit = {
      id: "h",
      name: "x",
      recurrence: recurrences[Math.floor(rnd() * 3)] ?? "daily",
      startDate: key(Math.floor(rnd() * 10) - 5),
      ...(rnd() < 0.5 ? { weekdays: [0, 2, 4] } : {}),
      ...(rnd() < 0.5
        ? {
            pauseIntervals: [
              {
                from: key(Math.floor(rnd() * span)),
                to: key(Math.floor(rnd() * span)),
              },
            ],
          }
        : {}),
    };
    return { habit, done, skips };
  });

  // Оракул знаходить максимум повторним проходом для кожної відмітки.
  // Кожна частина отримує окремий бюджет часу й зберігає спільний seed.
  for (let start = 0; start < dailyCases.length; start += 100) {
    const batch = dailyCases.slice(start, start + 100);
    it(`денна найдовша серія: історії ${start + 1}–${start + batch.length} (паузи, пропуски, розклад)`, () => {
      for (const [index, { habit, done, skips }] of batch.entries()) {
        expect(
          flexibleMaxStreakAllTime(habit, done, { skipsForHabit: skips }),
          `case ${start + index}`,
        ).toBe(oldFlexibleMax(habit, done, skips));
      }
    });
  }

  it("денний максимум узгоджується з еталоном для неповної гнучкої цілі", () => {
    const habit: Habit = {
      id: "partial",
      name: "Ходьба",
      recurrence: "flexible",
      startDate: "2026-01-05",
      weeklyTargetHistory: [{ from: "2026-01-05", target: 3 }],
    };
    const done = ["2026-01-05", "2026-01-07", "2026-01-12", "2026-01-14"];
    const skips = { "2026-01-06": SKIP };
    expect(
      flexibleMaxStreakAllTime(habit, done, { skipsForHabit: skips }),
    ).toBe(oldFlexibleMax(habit, done, skips));
  });

  it("гнучка найдовша серія й поточна: 60 рандомних історій без пауз", () => {
    const rnd = prng(7741);
    for (let c = 0; c < 60; c++) {
      const weeks = 3 + Math.floor(rnd() * 10);
      const target = 1 + Math.floor(rnd() * 6);
      const done: string[] = [];
      for (let w = 0; w < weeks; w++) {
        // ISO-понеділок поза межами BASE не важливий: беремо власні тижні.
        const monday = BASE - ((((BASE + 3) % 7) + 7) % 7) + 7 * w;
        const marks = Math.floor(rnd() * 8);
        const days = new Set<number>();
        for (let i = 0; i < marks; i++) days.add(Math.floor(rnd() * 7));
        for (const d of days) done.push(keyFromDayNumber(monday + d));
      }
      done.sort();
      const habit: Habit = {
        id: "h",
        name: "x",
        recurrence: "flexible",
        startDate: key(-30),
        weeklyTargetHistory: [{ from: key(-30), target }],
      };
      if (rnd() < 0.3) {
        habit.weeklyTargetHistory = [
          ...(habit.weeklyTargetHistory ?? []),
          {
            from: key(7 * Math.floor(rnd() * weeks)),
            target: 1 + Math.floor(rnd() * 6),
          },
        ];
      }
      const today = key(Math.floor(rnd() * (weeks * 7 + 7)));
      expect(maxStreakAllTime(habit, done), `max case ${c}`).toBe(
        oldWeeklyMax(habit, done),
      );
      expect(weeklyGoalStreakWeeks(habit, done, today), `cur case ${c}`).toBe(
        // Еталон рахував і майбутні відмітки; нова поточна серія їх відсікає
        // (як «найдовша»), тож еталону даємо історію до сьогодні включно.
        oldWeeklyWeeks(
          habit,
          done.filter((k) => k <= today),
          today,
        ),
      );
    }
  }, 120_000);
});

// ---- Бюджет часу ----

function fiveYears(pick: (i: number) => boolean): string[] {
  const out: string[] = [];
  for (let i = 0; i < 5 * 365; i++) if (pick(i)) out.push(key(i));
  return out;
}

/**
 * Найкращий із кількох прогонів. Один замір на годиннику ловить не лише
 * алгоритм, а й паузу раннера (GC після важкого тесту вище, сусідні таски
 * turbo): у CI той самий виклик одного разу зайняв 1195 мс при 3 мс локально.
 * Мінімум із пʼяти паузу відсіює, а квадрат (секунди на КОЖЕН прогін) ні.
 */
function bestOf<T>(run: () => T, times = 5): { ms: number; value: T } {
  let ms = Infinity;
  let value = run();
  for (let i = 0; i < times; i++) {
    const t0 = performance.now();
    value = run();
    ms = Math.min(ms, performance.now() - t0);
  }
  return { ms, value };
}

describe("бюджет часу найдовшої серії (5 років відміток)", () => {
  it("гнучка 5 разів на тиждень < 200 мс", () => {
    const done = fiveYears((i) => (i + BASE + 3) % 7 < 5);
    const habit: Habit = {
      id: "h",
      name: "x",
      recurrence: "flexible",
      startDate: key(0),
      weeklyTargetHistory: [{ from: key(0), target: 5 }],
    };
    const today = key(5 * 365 - 1);
    const { ms, value: v } = bestOf(() =>
      longestStreakForHabit(habit, done, today),
    );
    expect(ms).toBeLessThan(200);
    expect(v).toBeGreaterThan(200);
  });

  it("денна щодня < 200 мс, а 10 звичок разом не ловлять квадрат", () => {
    const done = fiveYears((i) => i % 11 !== 5);
    const habit: Habit = {
      id: "h",
      name: "x",
      recurrence: "daily",
      startDate: key(0),
    };
    const today = key(5 * 365 - 1);
    expect(
      bestOf(() => longestStreakForHabit(habit, done, today)).ms,
    ).toBeLessThan(200);

    const habits = Array.from({ length: 10 }, (_, n) => ({
      ...habit,
      id: `h${n}`,
    }));
    const completions = Object.fromEntries(habits.map((h) => [h.id, done]));
    expect(
      bestOf(() => longestStreakAcrossHabits(habits, completions, today), 3).ms,
    ).toBeLessThan(1500);
  });
});

describe("longestStreakForHabit: майбутнє і дублікати", () => {
  const habit: Habit = {
    id: "h",
    name: "x",
    recurrence: "daily",
    startDate: key(0),
  };

  it("майбутні відмітки не роздувають найдовшу", () => {
    const today = key(10);
    const past = [key(9), key(10)];
    const future = [key(20), key(21), key(22), key(23), key(24)];
    expect(longestStreakForHabit(habit, [...past, ...future], today)).toBe(
      longestStreakForHabit(habit, past, today),
    );
  });

  it("дублікати ключів не рахуються двічі у тижневій серії", () => {
    const flex: Habit = {
      id: "h",
      name: "x",
      recurrence: "flexible",
      startDate: key(-30),
      weeklyTargetHistory: [{ from: key(-30), target: 3 }],
    };
    const monday = BASE - ((((BASE + 3) % 7) + 7) % 7);
    const dupes = [0, 0, 0].map((d) => keyFromDayNumber(monday + d));
    const today = keyFromDayNumber(monday + 2);
    expect(weeklyGoalStreakWeeks(flex, dupes, today)).toBe(0);
    expect(longestStreakForHabit(flex, dupes, today)).toBe(0);
    expect(streakForHabit(flex, dupes, today)).toBe(0);
  });
});
