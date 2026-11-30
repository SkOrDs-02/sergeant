/**
 * Найдовша ДЕННА серія гнучкого стріку за один прохід по історії — pure.
 *
 * AI-CONTEXT: еталон — `flexibleStreakBreakdown` із якорем на кожному
 * виконаному дні (так було в `flexibleMaxStreakAllTime`: O(n²) із `Date` на
 * кожен крок, 5 років ≈ 2 с на звичку). Тут та сама семантика, але тип дня
 * рахується ОДИН раз (він від якоря не залежить), а на кожен якір лишається
 * O(log n):
 *
 * 1. Прохід назад від якоря `t` рве серію на ДРУГОМУ мовчазному пропуску
 *    поспіль (`MAX_CONSECUTIVE_GRACE = 1`; `pause` / `off` лічильник не
 *    скидають, `done` / `skip` скидають). Тож межа для `t` — молодший із
 *    пари «зв'язаних» пропусків, чий старший ≤ t; вона монотонна вздовж осі,
 *    тому тримається одним проходом зліва направо.
 * 2. Бюджет заморозок залежить від кількості виконаних днів у вікні, а вікно
 *    — від бюджету: той самий фіксований крок «відрізати найдавніший
 *    недоступний пропуск», але через префіксні суми й бінарний пошук.
 *
 * Тотожність зі старою реалізацією закрита рандомізованим тестом
 * (`flexStreakPerf.test.ts`). Відомий нюанс: стара реалізація мала
 * safety-cap 20 років проходу назад; тут його немає (для історій < 20 років
 * результат той самий).
 */

import {
  dayNumberFromKey,
  isDateKey,
  keyFromDayNumber,
  mondayDayNumber,
} from "./dayNumbers.js";
import { dateKeyInPauseInterval, habitScheduledOnDate } from "./schedule.js";
import type { Habit, HabitSkip } from "./types.js";
import { isFlexibleHabit } from "./weeklyTarget.js";

const PAUSE = 0;
const OFF = 1;
const DONE = 2;
const SKIP = 3;
const MISS = 4;

/** Перший індекс `arr[i] >= x` (arr зростаючий). */
function lowerBound(arr: readonly number[], x: number): number {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((arr[mid] as number) < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export function flexibleMaxStreakDays(
  habit: Habit,
  completionsForHabit: readonly string[] | undefined,
  skips: Record<string, HabitSkip>,
  budgetFor: (doneDays: number) => number,
): number {
  const doneDays = new Set<number>();
  let earliestKey: string | null = null;
  for (const key of completionsForHabit ?? []) {
    if (!isDateKey(key)) continue;
    doneDays.add(dayNumberFromKey(key));
    if (earliestKey === null || key < earliestKey) earliestKey = key;
  }
  if (doneDays.size === 0 || earliestKey === null) return 0;
  for (const key of Object.keys(skips)) {
    if (isDateKey(key) && key < earliestKey) earliestKey = key;
  }

  // Нижня межа проходу — як у `flexibleStreakBreakdown`.
  const startKey = habit.startDate || earliestKey;
  const minKey = earliestKey < startKey ? earliestKey : startKey;
  const minDay = isDateKey(minKey)
    ? dayNumberFromKey(minKey)
    : dayNumberFromKey(earliestKey);

  let maxDay = -Infinity;
  for (const d of doneDays) if (d > maxDay) maxDay = d;
  const size = maxDay - minDay + 1;
  if (size <= 0) return 0;

  const flexible = isFlexibleHabit(habit);
  const weekCounts = new Map<number, number>();
  if (flexible) {
    for (const d of doneDays) {
      const w = mondayDayNumber(d);
      weekCounts.set(w, (weekCounts.get(w) ?? 0) + 1);
    }
  }

  // Тип кожного дня + префіксні суми виконаних + позиції мовчазних пропусків.
  const prefixDone = new Int32Array(size + 1);
  const missIdx: number[] = [];
  const kinds = new Uint8Array(size);
  for (let i = 0; i < size; i++) {
    const day = minDay + i;
    const key = keyFromDayNumber(day);
    let kind: number;
    if (dateKeyInPauseInterval(habit.pauseIntervals, key)) {
      kind = PAUSE;
    } else {
      const weekDone = flexible
        ? (weekCounts.get(mondayDayNumber(day)) ?? 0) -
          (doneDays.has(day) ? 1 : 0)
        : undefined;
      if (!habitScheduledOnDate(habit, key, { weekDoneCount: weekDone })) {
        kind = OFF;
      } else if (doneDays.has(day)) {
        kind = DONE;
      } else if (skips[key]) {
        kind = SKIP;
      } else {
        kind = MISS;
        missIdx.push(i);
      }
    }
    kinds[i] = kind;
    prefixDone[i + 1] = (prefixDone[i] as number) + (kind === DONE ? 1 : 0);
  }

  let best = 0;
  // Молодший пропуск останньої «зв'язаної» пари (рве серію для якорів правіше).
  let boundary = -1;
  // Останній мовчазний пропуск без `done`/`skip` після нього.
  let lastMissInRun = -1;
  for (let i = 0; i < size; i++) {
    const kind = kinds[i];
    if (kind === DONE || kind === SKIP) {
      lastMissInRun = -1;
    } else if (kind === MISS) {
      if (lastMissInRun >= 0) boundary = lastMissInRun;
      lastMissInRun = i;
    }
    if (!doneDays.has(minDay + i)) continue;

    // Якір — відмічений день `i` (навіть якщо він у паузі: тоді його `kind`
    // не DONE, як і в еталоні).
    let from = boundary + 1;
    const hi = lowerBound(missIdx, i + 1);
    for (;;) {
      const inside =
        (prefixDone[i + 1] as number) - (prefixDone[from] as number);
      const affordable = budgetFor(inside);
      const lo = lowerBound(missIdx, from);
      if (hi - lo <= affordable) {
        if (inside > best) best = inside;
        break;
      }
      // Найдавніший пропуск, який уже не по кишені, обриває серію на собі.
      const cut = missIdx[hi - 1 - affordable];
      if (cut === undefined) break;
      from = cut + 1;
    }
  }
  return best;
}
