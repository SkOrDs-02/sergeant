import type { WeeklyStreakBreakdown } from "@sergeant/shared";

import {
  dayNumberFromKey,
  isDateKey,
  keyFromDayNumber,
  mondayDayNumber,
} from "./dayNumbers.js";
import { startFromCreatedAt } from "./schedule.js";
import type { Habit, HabitSkip } from "./types.js";
import {
  DEFAULT_WEEKLY_TARGET,
  normalizeWeeklyTargetHistory,
} from "./weeklyTarget.js";

export type WeeklyGoalStreakBreakdown = WeeklyStreakBreakdown;

/** Стеля глибини проходу в тижнях (як і раніше, ~10 років). */
const MAX_WEEKS_LOOKBACK = 520;

export interface WeeklyGoalStreakOptions {
  /**
   * Пропуски цієї звички: `dateKey → HabitSkip`. «Не зміг» виходить із
   * доступних днів тижня (канон §5), так само як у `rate`/`periodCompletion`.
   * Не передано — пропуски не впливають на ціль тижня.
   */
  skipsForHabit?: Record<string, HabitSkip> | undefined;
}

type WeekStatus = "met" | "unmet" | "neutral";

interface WeekInfo {
  /** Скільки днів тижня доступні (у межах звички, без паузи й «не зміг»). */
  avail: number;
  /** Скільки доступних днів відмічено. */
  done: number;
  /** Ефективна ціль: `min(ціль на кінець тижня, avail)`; при `avail = 0` — номінальна. */
  target: number;
  status: WeekStatus;
}

/**
 * Унікальні номери днів відміток. Дублікати ключів не рахуються двічі, а
 * сміття (не `YYYY-MM-DD`) відкидається. `maxKey` відсікає майбутні дні.
 */
export function collectDoneDays(
  completions: readonly string[] | undefined,
  maxKey?: string,
): Set<number> {
  const out = new Set<number>();
  for (const key of completions ?? []) {
    if (!isDateKey(key)) continue;
    if (maxKey !== undefined && key > maxKey) continue;
    out.add(dayNumberFromKey(key));
  }
  return out;
}

/**
 * Обчислювач тижня за новою семантикою (метрика v26): доступні дні тижня —
 * у `[startDate, endDate]`, поза `pauseIntervals`, без заявленого «не зміг».
 * Тиждень без доступних днів нейтральний. Для частково доступного тижня
 * ціль = `min(weeklyTarget на кінець тижня, доступні дні)`.
 *
 * Недатований булеан `habit.paused` тут свідомо ігнорується: він не знає,
 * з якого дня діє, а пауза не ретроактивна (ADR-0079 §2).
 */
function createWeekEvaluator(
  habit: Habit,
  doneDays: ReadonlySet<number>,
  skips: Record<string, HabitSkip> | undefined,
): (monday: number) => WeekInfo {
  const history = normalizeWeeklyTargetHistory(habit.weeklyTargetHistory);
  const targetAt = (key: string): number => {
    let target = DEFAULT_WEEKLY_TARGET;
    for (const row of history) {
      if (row.from > key) break;
      target = row.target;
    }
    return Math.max(1, Math.floor(target));
  };

  // Запасний початок: той самий день ПРИСТРОЮ, що й у розкладі (не UTC-зріз).
  const startRaw = habit.startDate || startFromCreatedAt(habit.createdAt, "");
  const startDay = isDateKey(startRaw) ? dayNumberFromKey(startRaw) : -Infinity;
  const endDay = isDateKey(habit.endDate)
    ? dayNumberFromKey(habit.endDate)
    : Infinity;

  const pauses: Array<{ from: number; to: number }> = [];
  for (const iv of Array.isArray(habit.pauseIntervals)
    ? habit.pauseIntervals
    : []) {
    if (!iv || !isDateKey(iv.from)) continue;
    pauses.push({
      from: dayNumberFromKey(iv.from),
      to: isDateKey(iv.to) ? dayNumberFromKey(iv.to) : Infinity,
    });
  }

  const skipDays = new Set<number>();
  for (const key of Object.keys(skips ?? {})) {
    if (isDateKey(key) && skips?.[key]) skipDays.add(dayNumberFromKey(key));
  }

  const cache = new Map<number, WeekInfo>();
  return (monday) => {
    const hit = cache.get(monday);
    if (hit) return hit;
    let avail = 0;
    let done = 0;
    for (let d = monday; d < monday + 7; d++) {
      if (d < startDay || d > endDay) continue;
      if (pauses.some((p) => d >= p.from && d <= p.to)) continue;
      const isDone = doneDays.has(d);
      if (skipDays.has(d) && !isDone) continue;
      avail += 1;
      if (isDone) done += 1;
    }
    const nominal = targetAt(keyFromDayNumber(monday + 6));
    const target = avail > 0 ? Math.min(nominal, avail) : nominal;
    const status: WeekStatus =
      avail === 0 ? "neutral" : done >= target ? "met" : "unmet";
    const info = { avail, done, target, status };
    cache.set(monday, info);
    return info;
  };
}

export function weeklyGoalStreakBreakdown(
  habit: Habit,
  completionsForHabit: readonly string[] | undefined,
  todayKey: string,
  opts: WeeklyGoalStreakOptions = {},
): WeeklyGoalStreakBreakdown {
  // Майбутні відмітки (> сьогодні) не рахуємо, як і в «найдовшій»
  // (`longestStreakForHabit`): інакше поточна серія обганяла б найдовшу.
  const doneDays = collectDoneDays(completionsForHabit, todayKey);
  const weekInfo = createWeekEvaluator(habit, doneDays, opts.skipsForHabit);
  const currentMonday = mondayDayNumber(dayNumberFromKey(todayKey));
  const cur = weekInfo(currentMonday);

  if (doneDays.size === 0) {
    return {
      weeks: 0,
      targetPerWeek: cur.target,
      currentWeekWorkouts: cur.done,
      currentWeekPending: false,
      brokenOnWeekStart: null,
    };
  }

  let earliest = Infinity;
  for (const d of doneDays) if (d < earliest) earliest = d;
  const earliestMonday = mondayDayNumber(earliest);

  let weeks = 0;
  let brokenOnWeekStart: string | null = null;
  // Поточний тиждень, який ще не добрано (або нейтральний), серію не рве й
  // не подовжує: рахуємо від попереднього.
  let cursor = cur.status === "met" ? currentMonday : currentMonday - 7;
  for (let i = 0; i < MAX_WEEKS_LOOKBACK; i++) {
    if (cursor < earliestMonday) break;
    const info = weekInfo(cursor);
    if (info.status === "unmet") {
      brokenOnWeekStart = keyFromDayNumber(cursor);
      break;
    }
    if (info.status === "met") weeks += 1;
    cursor -= 7;
  }

  return {
    weeks,
    targetPerWeek: cur.target,
    currentWeekWorkouts: cur.done,
    currentWeekPending: cur.status === "unmet",
    brokenOnWeekStart,
  };
}

export function weeklyGoalStreakWeeks(
  habit: Habit,
  completionsForHabit: readonly string[] | undefined,
  todayKey: string,
  opts: WeeklyGoalStreakOptions = {},
): number {
  return weeklyGoalStreakBreakdown(habit, completionsForHabit, todayKey, opts)
    .weeks;
}

/**
 * Найдовша тижнева серія за всю історію — один прохід по тижнях.
 *
 * Еквівалент «якір на кожній відмітці»: для якоря в тижні W серія = довжина
 * пробігу добраних тижнів, що закінчується на W (якщо W добрано) або на W-1
 * (якщо W ще «в очікуванні»). Статус тижня від якоря не залежить, тож усе
 * зводиться до одного лічильника пробігу вздовж осі тижнів: добраний +1,
 * недобраний обнуляє, нейтральний (без доступних днів) лишає як є.
 */
export function weeklyGoalMaxStreakWeeks(
  habit: Habit,
  completionsForHabit: readonly string[] | undefined,
  opts: WeeklyGoalStreakOptions = {},
): number {
  const doneDays = collectDoneDays(completionsForHabit);
  if (doneDays.size === 0) return 0;
  const weekInfo = createWeekEvaluator(habit, doneDays, opts.skipsForHabit);

  let first = Infinity;
  let last = -Infinity;
  const anchorWeeks = new Set<number>();
  for (const d of doneDays) {
    if (d < first) first = d;
    if (d > last) last = d;
    anchorWeeks.add(mondayDayNumber(d));
  }

  let run = 0;
  let best = 0;
  const lastMonday = mondayDayNumber(last);
  for (let m = mondayDayNumber(first); m <= lastMonday; m += 7) {
    const { status } = weekInfo(m);
    const before = run;
    if (status === "met") run = before + 1;
    else if (status === "unmet") run = 0;
    if (anchorWeeks.has(m)) {
      const anchored = status === "met" ? run : before;
      if (anchored > best) best = anchored;
    }
  }
  return Math.min(best, MAX_WEEKS_LOOKBACK);
}
