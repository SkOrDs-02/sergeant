/**
 * METRICS_VERSION 27 → 28 (рішення власника 2026-11-29): відсоток гнучкої звички у
 * вікні, що ріже тиждень, рахується ПРОПОРЦІЙНО ДНЯМ. Тут — приклади зі
 * спостереженої проблеми й property-тест єдиної реалізації на всіх конвеєрах.
 */
import { describe, expect, it } from "vitest";

import { routineMonthCompletions } from "./bestMonth.js";
import {
  dayNumberFromKey,
  keyFromDayNumber,
  mondayDayNumber,
} from "./dayNumbers.js";
import {
  flexibleCompletionForDays,
  roundedCompletionCounts,
} from "./flexibleWindowShare.js";
import { buildHabitRangeRows } from "./habitRangeRows.js";
import { calcRoutinePeriodCompletion } from "./periodCompletion.js";
import { completionRateForRange, habitCompletionRate } from "./streaks.js";
import type { Habit, HabitSkip } from "./types.js";

// Пн 2025-01-06.
const MON0 = dayNumberFromKey("2025-01-06");
const k = (n: number): string => keyFromDayNumber(n);
const range = (a: string, b: string): string[] => {
  const out: string[] = [];
  for (let d = dayNumberFromKey(a); d <= dayNumberFromKey(b); d++)
    out.push(k(d));
  return out;
};

function flex(over: Partial<Habit> = {}, target = 3): Habit {
  return {
    id: "f",
    name: "f",
    recurrence: "flexible",
    startDate: "2025-01-06",
    weeklyTargetHistory: [{ from: "2025-01-06", target }],
    ...over,
  } as Habit;
}

/** Відмітки у вибрані дні тижня (0=Пн) кожного тижня до `today` включно. */
function marks(weekdays: number[], weeks: number, today: string): string[] {
  const out: string[] = [];
  for (let w = 0; w < weeks; w++) {
    for (const wd of weekdays) {
      const key = k(MON0 + w * 7 + wd);
      if (key <= today) out.push(key);
    }
  }
  return out;
}

function rateOver(habit: Habit, done: string[], len: number, today: string) {
  const start = k(dayNumberFromKey(today) - (len - 1));
  const r = habitCompletionRate(habit, done, start, today, {
    pausedFrom: today,
  });
  return r;
}

describe("гнучка звичка: пропорційно дням", () => {
  it("ціль 3, Пн-Вт-Ср щотижня: 100% у кожен день тижня для вікон 7/30/90", () => {
    const habit = flex();
    for (let wd = 0; wd < 7; wd++) {
      const today = k(MON0 + 20 * 7 + wd);
      const done = marks([0, 1, 2], 30, today);
      for (const len of [7, 30, 90]) {
        const r = rateOver(habit, done, len, today);
        expect(r.rate).toBeCloseTo(1, 9);
      }
    }
  });

  it("ціль 3, Пт-Сб-Нд 12 тижнів: 100% за кожен місяць і за 30 днів", () => {
    const habit = flex();
    const today = k(MON0 + 12 * 7 + 6); // нд
    const done = marks([4, 5, 6], 13, today);
    expect(rateOver(habit, done, 30, today).rate).toBeCloseTo(1, 9);
    const months = routineMonthCompletions(
      [habit],
      { f: done },
      { todayKey: today },
    );
    expect(months.length).toBeGreaterThan(1);
    for (const m of months) {
      // Тиждень, що ріже межу місяця, ділиться за частками; повні 100%.
      expect(m.scheduled).toBeGreaterThan(0);
      expect(m.completed).toBeCloseTo(m.scheduled, 9);
    }
  });

  it("минулий тиждень 3/3, цього нуль: досяжно — лише хвіст минулого, далі фактичний результат", () => {
    const habit = flex();
    const prev = marks([0, 1, 2], 5, k(MON0 + 5 * 7 - 1));
    const rates: number[] = [];
    for (let wd = 0; wd < 7; wd++) {
      const today = k(MON0 + 5 * 7 + wd);
      const r = rateOver(habit, prev, 7, today);
      rates.push(r.rate);
    }
    // Пн-Пт: поточний тиждень досяжний (залишок ≥ 3) і не входить.
    for (let wd = 0; wd <= 4; wd++) expect(rates[wd]).toBeCloseTo(1, 9);
    // Сб: лишились сб і нд (0 + 2 < 3) → недосяжно, входить фактичним 0/3.
    // Вікно 7 днів: хвіст минулого тижня (3/7 цілі, 3/3) + Пн-Сб (18/7, 0) = 1/7.
    const sat = rateOver(habit, prev, 7, k(MON0 + 5 * 7 + 5));
    expect(sat.completed / sat.scheduled).toBeCloseTo(1 / 7, 9);
    const monToSat = flexibleCompletionForDays(
      habit,
      new Set(prev),
      range(k(MON0 + 5 * 7), k(MON0 + 5 * 7 + 5)),
      { todayKey: k(MON0 + 5 * 7 + 5) },
    );
    // Фактичний результат порожнього тижня: 0%, а не «найкращі 2/3» (було 67%).
    expect(monToSat.scheduled).toBeCloseTo(18 / 7, 9);
    expect(monToSat.completed).toBe(0);
    const monToSun = flexibleCompletionForDays(
      habit,
      new Set(prev),
      range(k(MON0 + 5 * 7), k(MON0 + 5 * 7 + 6)),
      { todayKey: k(MON0 + 5 * 7 + 6) },
    );
    // Неділя: було 33% («найкращий» 1/3), стало 0%.
    expect(monToSun.scheduled).toBeCloseTo(3, 9);
    expect(monToSun.completed).toBe(0);
  });

  it("завжди Пт-Сб-Нд / Пн-Вт-Ср: 100% у кожен день тижня (поточний тиждень не карає)", () => {
    const habit = flex();
    for (const wds of [
      [4, 5, 6],
      [0, 1, 2],
    ]) {
      for (let wd = 0; wd < 7; wd++) {
        const today = k(MON0 + 20 * 7 + wd);
        const done = marks(wds, 30, today);
        for (const len of [7, 30]) {
          expect(rateOver(habit, done, len, today).rate).toBeCloseTo(1, 9);
        }
      }
    }
  });

  it("ціль 1, понеділок без відмітки: лише минулий тиждень, не «0 з 1»", () => {
    const habit = flex({}, 1);
    const today = k(MON0 + 4 * 7);
    const done = [k(MON0 + 4 * 7 - 3)];
    const r = rateOver(habit, done, 7, today);
    expect(r.scheduled).toBeGreaterThan(0);
    expect(r.rate).toBeCloseTo(1, 9);
  });

  it("вікно лише з досяжного поточного тижня: scheduled = 0 («—»)", () => {
    const habit = flex({ startDate: k(MON0 + 2 * 7 + 2) });
    const today = k(MON0 + 2 * 7 + 2);
    const r = habitCompletionRate(habit, [], today, today, {
      pausedFrom: today,
    });
    expect(r.scheduled).toBe(0);
  });

  it("сьогодні остання доступна дата, ціль не добрано: фактичний результат", () => {
    const habit = flex();
    const sun = k(MON0 + 2 * 7 + 6);
    const r = flexibleCompletionForDays(
      habit,
      new Set([k(MON0 + 2 * 7)]),
      range(k(MON0 + 2 * 7), sun),
      { todayKey: sun },
    );
    // Неділя без відмітки: 1 з 3 (було «найкращі» 2/3).
    expect(r.completed / r.scheduled).toBeCloseTo(1 / 3, 9);
  });

  it("ціль 3, відмітка в Пн: у суботу ще досяжно (1+2=3), у неділю недосяжно, 1/3", () => {
    const habit = flex();
    const mon = k(MON0 + 2 * 7);
    const week = (lastWd: number) => range(mon, k(MON0 + 2 * 7 + lastWd));
    const sat = flexibleCompletionForDays(habit, new Set([mon]), week(5), {
      todayKey: k(MON0 + 2 * 7 + 5),
    });
    expect(sat.scheduled).toBe(0);
    const sun = flexibleCompletionForDays(habit, new Set([mon]), week(6), {
      todayKey: k(MON0 + 2 * 7 + 6),
    });
    expect(sun.completed / sun.scheduled).toBeCloseTo(1 / 3, 9);
  });

  it("порожній тиждень цілі 3 у суботу й неділю: 0%, а не 67/33%", () => {
    const habit = flex();
    for (const wd of [5, 6]) {
      const r = flexibleCompletionForDays(
        habit,
        new Set<string>(),
        range(k(MON0 + 2 * 7), k(MON0 + 2 * 7 + wd)),
        { todayKey: k(MON0 + 2 * 7 + wd) },
      );
      expect(r.scheduled).toBeGreaterThan(0);
      expect(r.completed).toBe(0);
    }
  });

  it("ціль 7, Пн пропущено, Вт відмічено: тиждень входить як 1/7 і росте з кожною відміткою", () => {
    const habit = flex({}, 7);
    const win = range(k(MON0 + 2 * 7), k(MON0 + 2 * 7 + 2)); // Пн-Ср
    const today = k(MON0 + 2 * 7 + 2);
    const run = (d: string[]) =>
      flexibleCompletionForDays(habit, new Set(d), win, {
        todayKey: today,
      });
    const tue = k(MON0 + 2 * 7 + 1);
    const wed = k(MON0 + 2 * 7 + 2);
    // Ср не відмічено: remaining = 4 + 1(сьогодні) = 5; 1 + 5 < 7 — недосяжно.
    const one = run([tue]);
    expect(one.scheduled).toBeCloseTo(3, 9);
    expect(one.completed / one.scheduled).toBeCloseTo(1 / 7, 9);
    const two = run([tue, wed]);
    expect(two.completed / two.scheduled).toBeCloseTo(2 / 7, 9);
    expect(two.completed).toBeGreaterThan(one.completed);
  });

  it("ідеальне виконання в будь-які дні: 100% або «—»", () => {
    const habit = flex();
    for (const wds of [
      [0, 1, 2],
      [2, 3, 4],
      [4, 5, 6],
      [0, 3, 6],
    ]) {
      for (let wd = 0; wd < 7; wd++) {
        const today = k(MON0 + 20 * 7 + wd);
        const done = marks(wds, 30, today);
        const r = rateOver(habit, done, 7, today);
        if (r.scheduled > 1e-9) expect(r.rate).toBeCloseTo(1, 9);
      }
    }
  });

  it("1 відмітка у вівторок: ціль досяжна, тиждень не входить", () => {
    const habit = flex();
    const today = k(MON0 + 2 * 7 + 1);
    const r = habitCompletionRate(habit, [today], k(MON0 + 2 * 7), today, {
      pausedFrom: today,
    });
    expect(r.scheduled).toBe(0);
  });

  it("ціль добрано посеред тижня: тиждень входить як виконаний", () => {
    const habit = flex();
    const today = k(MON0 + 2 * 7 + 3);
    const r = habitCompletionRate(
      habit,
      [k(MON0 + 2 * 7), k(MON0 + 2 * 7 + 1), k(MON0 + 2 * 7 + 2)],
      k(MON0 + 2 * 7),
      today,
      { pausedFrom: today },
    );
    expect(r.scheduled).toBeCloseTo((3 * 4) / 7, 9);
    expect(r.completed).toBeCloseTo(r.scheduled, 9);
  });

  it("пауза на півтижня: ціль стискається до доступних днів", () => {
    const habit = flex({
      pauseIntervals: [{ from: k(MON0 + 3), to: k(MON0 + 6) }],
    });
    const done = [k(MON0), k(MON0 + 1), k(MON0 + 2)];
    const today = k(MON0 + 13);
    const full = habitCompletionRate(habit, done, k(MON0), k(MON0 + 6), {
      pausedFrom: today,
    });
    expect(full.scheduled).toBeCloseTo(3, 9);
    expect(full.rate).toBeCloseTo(1, 9);
  });

  it("звичка створена в суботу: тиждень закривають 2 відмітки з 2", () => {
    const sat = k(MON0 + 5);
    const habit = flex({
      startDate: sat,
      weeklyTargetHistory: [{ from: sat, target: 3 }],
    });
    const done = [sat, k(MON0 + 6)];
    const today = k(MON0 + 6);
    const r = habitCompletionRate(habit, done, k(MON0), today, {
      pausedFrom: today,
    });
    expect(r.scheduled).toBeCloseTo(2, 9);
    expect(r.rate).toBeCloseTo(1, 9);
  });

  it("вікно рівно Пн-Нд = стара формула N/ціль", () => {
    const habit = flex();
    const done = [k(MON0 + 7), k(MON0 + 9)];
    const r = habitCompletionRate(habit, done, k(MON0 + 7), k(MON0 + 13), {
      pausedFrom: k(MON0 + 30),
    });
    expect(r.scheduled).toBe(3);
    expect(r.completed).toBe(2);
  });
});

describe("roundedCompletionCounts", () => {
  it("N = M тоді й тільки тоді, коли 100%", () => {
    expect(roundedCompletionCounts(4.9, 5)).toEqual({
      completed: 4,
      scheduled: 5,
    });
    expect(roundedCompletionCounts(5, 5)).toEqual({
      completed: 5,
      scheduled: 5,
    });
    expect(roundedCompletionCounts(0.2, 0.3)).toEqual({
      completed: 0,
      scheduled: 1,
    });
    expect(roundedCompletionCounts(0.3, 0.3)).toEqual({
      completed: 1,
      scheduled: 1,
    });
    expect(roundedCompletionCounts(0, 0)).toEqual({
      completed: 0,
      scheduled: 0,
    });
  });
});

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

describe("property: одна реалізація на всіх конвеєрах", () => {
  it("збіг completed/scheduled, rate ∈ [0,1], монотонність, повний тиждень", () => {
    const rnd = prng(2711);
    const int = (n: number) => Math.floor(rnd() * n);
    for (let iter = 0; iter < 120; iter++) {
      const startOffset = int(20);
      const startKey = k(MON0 + startOffset);
      const habit = flex({
        startDate: startKey,
        weeklyTargetHistory: [{ from: startKey, target: 1 + int(7) }],
        ...(rnd() < 0.3
          ? {
              pauseIntervals: [
                { from: k(MON0 + 30 + int(20)), to: k(MON0 + 52 + int(10)) },
              ],
            }
          : {}),
      });
      const today = k(MON0 + 40 + int(60));
      const todayN = dayNumberFromKey(today);
      const done: string[] = [];
      for (let d = MON0; d <= todayN; d++) if (rnd() < 0.35) done.push(k(d));
      const skips: Record<string, HabitSkip> = {};
      if (rnd() < 0.4) {
        for (let i = 0; i < 4; i++) {
          skips[k(todayN - int(40))] = {
            reason: "sick",
            at: "2025-01-01T00:00:00Z",
          };
        }
      }
      const len = 1 + int(60);
      const start = k(todayN - len + 1);
      const days = range(start, today);

      const a = completionRateForRange([habit], { f: done }, start, today, {
        pausedFrom: today,
        skips: { f: skips },
      });
      const b = habitCompletionRate(habit, done, start, today, {
        pausedFrom: today,
        skips,
      });
      const c = calcRoutinePeriodCompletion([habit], { f: done }, days, {
        pausedFrom: today,
        skips: { f: skips },
      });
      const [row] = buildHabitRangeRows(
        [habit],
        { f: done },
        new Date(
          Number(today.slice(0, 4)),
          Number(today.slice(5, 7)) - 1,
          Number(today.slice(8, 10)),
          12,
        ),
        len,
        { skips: { f: skips }, freezePausedPast: true },
      );
      expect(b.scheduled).toBeCloseTo(a.scheduled, 9);
      expect(b.completed).toBeCloseTo(a.completed, 9);
      expect(c.scheduled).toBeCloseTo(a.scheduled, 9);
      expect(c.completed).toBeCloseTo(a.completed, 9);
      if (row) {
        expect(row.scheduled).toBeCloseTo(a.scheduled, 9);
        expect(row.completed).toBeCloseTo(a.completed, 9);
      } else {
        expect(a.scheduled).toBeCloseTo(0, 9);
      }
      expect(a.rate).toBeGreaterThanOrEqual(0);
      expect(a.rate).toBeLessThanOrEqual(1 + 1e-9);

      // Місячні зрізи = та сама арифметика.
      for (const m of routineMonthCompletions(
        [habit],
        { f: done },
        { todayKey: today, skips: { f: skips } },
      )) {
        const mStart = `${m.monthKey}-01`;
        const mEndRaw = new Date(
          Date.UTC(
            Number(m.monthKey.slice(0, 4)),
            Number(m.monthKey.slice(5, 7)),
            0,
          ),
        ).getUTCDate();
        const mEnd = `${m.monthKey}-${String(mEndRaw).padStart(2, "0")}`;
        const direct = calcRoutinePeriodCompletion(
          [habit],
          { f: done },
          range(mStart, mEnd < today ? mEnd : today),
          { pausedFrom: today, todayKey: today, skips: { f: skips } },
        );
        expect(m.completed).toBeCloseTo(direct.completed, 9);
        expect(m.scheduled).toBeCloseTo(direct.scheduled, 9);
      }

      // Додана відмітка в доступний день без пропуску не зменшує відсоток.
      const noSkip = { f: {} as Record<string, HabitSkip> };
      const base = completionRateForRange([habit], { f: done }, start, today, {
        pausedFrom: today,
        skips: noSkip,
      });
      // «Звичайна» відмітка: сьогодні або день завершеного тижня (заднє число
      // в тижні, що триває, може зробити ціль досяжною й прибрати тиждень).
      const curMonday = k(mondayDayNumber(todayN));
      const free = days.filter(
        (d) => !done.includes(d) && (d === today || d < curMonday),
      );
      const extra = free[int(Math.max(1, free.length))];
      if (extra) {
        const more = completionRateForRange(
          [habit],
          { f: [...done, extra] },
          start,
          today,
          { pausedFrom: today, skips: noSkip },
        );
        if (base.scheduled > 0) {
          expect(more.rate).toBeGreaterThanOrEqual(base.rate - 1e-9);
        }
      }

      // Повний календарний тиждень (Пн-Нд) = стара формула min(done, ціль)/ціль.
      const wkMon = mondayDayNumber(MON0 + startOffset) + 7 + 7 * int(5);
      const wkDone = done.filter(
        (d) => dayNumberFromKey(d) >= wkMon && dayNumberFromKey(d) < wkMon + 7,
      );
      const noPause = { ...habit, pauseIntervals: [] };
      const target = noPause.weeklyTargetHistory?.[0]?.target ?? 3;
      const wk = flexibleCompletionForDays(
        noPause,
        new Set(done),
        range(k(wkMon), k(wkMon + 6)),
        { pausedFrom: k(wkMon + 100), todayKey: k(wkMon + 100) },
      );
      expect(wk.scheduled).toBeCloseTo(target, 9);
      expect(wk.completed).toBeCloseTo(Math.min(wkDone.length, target), 9);
    }
  });
});

describe("weekInProgress: «as-closed» для звітів про тиждень", () => {
  const weekKeys = range("2025-01-06", "2025-01-12");
  const wed = "2025-01-08";
  const opts = { pausedFrom: wed, todayKey: wed };

  it("за замовчуванням тиждень, що триває, не входить, поки ціль досяжна", () => {
    const r = flexibleCompletionForDays(
      flex(),
      new Set(["2025-01-06", "2025-01-07"]),
      weekKeys,
      opts,
    );
    expect(r.scheduled).toBe(0);
  });

  it("as-closed: 2 відмітки з 3 цілі дають 2/3, а не «не рахується»", () => {
    const r = flexibleCompletionForDays(
      flex(),
      new Set(["2025-01-06", "2025-01-07"]),
      weekKeys,
      { ...opts, weekInProgress: "as-closed" },
    );
    expect(r.scheduled).toBeCloseTo(3, 9);
    expect(r.completed).toBeCloseTo(2, 9);
  });

  it("as-closed: нуль відміток дає 0%, а не ідеальний темп", () => {
    const r = flexibleCompletionForDays(flex(), new Set(), weekKeys, {
      ...opts,
      weekInProgress: "as-closed",
    });
    expect(r.scheduled).toBeCloseTo(3, 9);
    expect(r.completed).toBe(0);
  });

  it("as-closed: завершений тиждень рахується як раніше", () => {
    const done = new Set(["2025-01-06", "2025-01-07", "2025-01-08"]);
    const sunday = "2025-01-13";
    const a = flexibleCompletionForDays(flex(), done, weekKeys, {
      pausedFrom: sunday,
      todayKey: sunday,
    });
    const b = flexibleCompletionForDays(flex(), done, weekKeys, {
      pausedFrom: sunday,
      todayKey: sunday,
      weekInProgress: "as-closed",
    });
    expect(b).toEqual(a);
  });

  it("calcRoutinePeriodCompletion: дайджестний знімок середи дає 67% на звичку і разом", () => {
    const r = calcRoutinePeriodCompletion(
      [flex()],
      { f: ["2025-01-06", "2025-01-07"] },
      weekKeys,
      { ...opts, weekInProgress: "as-closed" },
    );
    expect(r.pct).toBe(67);
    expect(r.perHabit[0]?.completionRate).toBe(67);
    expect(r.perHabit[0]?.scheduled).toBeCloseTo(3, 9);
  });

  it("відрізки хабу (Пн-Ср): ідеал Пт-Сб-Нд 0%, нуль 0%, 2 з 3 дає 67%", () => {
    const seg = (to: string) => range("2025-01-06", to);
    const pct = (marksList: string[], today: string) =>
      calcRoutinePeriodCompletion([flex()], { f: marksList }, seg(today), {
        pausedFrom: today,
        todayKey: today,
        weekInProgress: "as-closed",
      }).perHabit[0]?.completionRate;
    const ideal = ["2025-01-10", "2025-01-11", "2025-01-12"];
    expect(pct([], "2025-01-06")).toBe(0);
    expect(pct([], "2025-01-08")).toBe(0);
    expect(pct(ideal, "2025-01-06")).toBe(0);
    expect(pct(ideal, "2025-01-08")).toBe(0);
    expect(pct(ideal, "2025-01-11")).toBe(67);
    expect(pct(ideal, "2025-01-12")).toBe(100);
    const two = ["2025-01-06", "2025-01-07"];
    expect(pct(two, "2025-01-08")).toBe(67);
    expect(pct(two, "2025-01-11")).toBe(67);
  });
});

describe("відома немонотонність правила досяжності (ФІКСАЦІЯ, не гарантія)", () => {
  // AI-CONTEXT: знімок ПОТОЧНОЇ поведінки. Відмітка заднім числом у тижні, що
  // триває, може зробити ціль досяжною, і тиждень вийде зі знаменника: відсоток
  // може впасти. Після рішення 2026-11-30 (недосяжний тиждень = фактичний
  // результат, а не «найкращий можливий») падіння рідше й менше. Одноразовий
  // замір, власний PRNG (seed 4242), 20 000 спроб (19 417 з ненульовим
  // знаменником «до»), одна додана відмітка в довільний вільний день вікна:
  //   до зміни правила:  252 падіння (1,30%), максимум 66,7 в.п.;
  //   після:              44 падіння (0,23%), максимум 35,0 в.п.;
  //   обидва: ще 84 спроби (0,43%), де вікно стає «—» (тиждень вийшов, інших
  //   тижнів у вікні немає); усі падіння лише від відміток у тижні, що триває.
  // Тому property-тест вище лишається звуженим на «звичайні» відмітки.
  it("ціль 7, середа, відмічено Пн; відмітка Вт заднім числом: тиждень стає досяжним і виходить", () => {
    const wed = "2025-01-08";
    const habit = flex({ startDate: "2024-12-02" }, 7);
    const win = range("2025-01-02", wed);
    const run = (done: string[]) =>
      flexibleCompletionForDays(habit, new Set(done), win, {
        pausedFrom: wed,
        todayKey: wed,
      });
    const before = run(["2025-01-06"]);
    const after = run(["2025-01-06", "2025-01-07"]);
    // До: поточний тиждень недосяжний (1 + 5 < 7) і входить фактичним 1/7:
    // 4 дні минулого тижня (0) + 3 дні поточного × 1/7 = 3/7 з 7 (було 37%).
    expect(before.scheduled).toBeCloseTo(7, 9);
    expect(before.completed).toBeCloseTo(3 / 7, 9);
    // Після: 2 + 5 ≥ 7, ціль досяжна, тиждень виходить зі знаменника: 0 з 4.
    expect(after.scheduled).toBeCloseTo(4, 9);
    expect(after.completed).toBeCloseTo(0, 9);
    // Стрибок лишився, але величина інша: 6,1% → 0% (було 37% → 0%).
    expect(before.completed / before.scheduled).toBeCloseTo(3 / 49, 9);
    expect(after.completed / after.scheduled).toBe(0);
  });
});
