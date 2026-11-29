/**
 * Відсоток виконання гнучкої звички («N разів на тиждень») у довільному вікні
 * днів — ПРОПОРЦІЙНО ДНЯМ (METRICS_VERSION 27, рішення власника 2026-11-29;
 * замінює рішення №5 спеки `routine-flexible-weekly-frequency.md`).
 *
 * AI-CONTEXT: стара формула брала для частини тижня у вікні знаменник
 * `min(дні тижня у вікні, ціль)`. Два шматки одного тижня (вікно «7 днів»
 * ріже тиждень навпіл) давали `3 + 3 = 6` при трьох можливих відмітках, тож
 * людина, що ідеально виконує «3 на тиждень», бачила 50% щосереди. Тепер
 * кожен календарний тиждень (Пн-Нд), що перетинає вікно, вкладає у знаменник
 * ціль, помножену на ЧАСТКУ тижня у вікні:
 *
 *   availWeek     — доступні дні тижня (межі звички, поза паузою, без
 *                   заявленого «не зміг»; той самий предикат, що в тижневій
 *                   серії `weeklyGoalStreak.ts`);
 *   effTarget     — `min(ціль тижня, availWeek)`;
 *   share         — доступні дні тижня у вікні (≤ сьогодні) / availWeek;
 *   scheduled     — `effTarget × share` (дробове);
 *   ratio         — `min(1, weekDone / expected)`, де `weekDone` — відмітки
 *                   ВСЬОГО тижня в доступних днях (≤ сьогодні), а `expected` —
 *                   `effTarget` для завершеного тижня і
 *                   `effTarget × (доступні дні до сьогодні / availWeek)` для
 *                   поточного: людина «в графіку» не карається за дні, що ще
 *                   не настали (рішення 2026-10-19);
 *   completed     — `scheduled × ratio`.
 *
 * Повний календарний тиждень дає `min(done, ціль)` / `ціль`, як і раніше.
 * Тиждень без доступних днів у знаменник не входить.
 *
 * Результат дробовий. Відсоток рахуй із точних значень; для лічильників
 * «N/M» на екрані — `roundedCompletionCounts`.
 */

import {
  dayNumberFromKey,
  isDateKey,
  keyFromDayNumber,
  mondayDayNumber,
} from "./dayNumbers.js";
import { habitScheduledOnDate } from "./schedule.js";
import type { Habit, HabitSkip } from "./types.js";
import { weeklyTargetForDate } from "./weeklyTarget.js";

export interface FlexibleShareOptions {
  /** Пауза не ретроактивна: діє від цього дня (як у решти rate-функцій). */
  pausedFrom?: string | undefined;
  /**
   * «Сьогодні» (`YYYY-MM-DD`): дні після нього не рахуються ні в знаменник,
   * ні відмітками. Не передано → `pausedFrom` (виклики передають його як
   * «сьогодні»), інакше останній день вікна.
   */
  todayKey?: string | undefined;
}

export interface FlexibleShareResult {
  completed: number;
  scheduled: number;
}

const EPS = 1e-9;

export function flexibleCompletionForDays(
  habit: Habit,
  doneSet: ReadonlySet<string>,
  days: readonly string[],
  opts: FlexibleShareOptions,
  habitSkips?: Record<string, HabitSkip> | undefined,
): FlexibleShareResult {
  const validDays: number[] = [];
  for (const dk of days)
    if (isDateKey(dk)) validDays.push(dayNumberFromKey(dk));
  if (validDays.length === 0) return { completed: 0, scheduled: 0 };

  const lastDay = validDays.reduce((a, b) => (a > b ? a : b));
  const todayRaw = opts.todayKey ?? opts.pausedFrom;
  const today = isDateKey(todayRaw) ? dayNumberFromKey(todayRaw) : lastDay;
  const scheduleOpts = {
    ...(opts.pausedFrom === undefined ? {} : { pausedFrom: opts.pausedFrom }),
    weekDoneCount: 0,
  };

  const inWindow = new Set(validDays);
  const mondays = new Set<number>();
  for (const d of validDays) mondays.add(mondayDayNumber(d));

  let completed = 0;
  let scheduled = 0;
  for (const monday of [...mondays].sort((a, b) => a - b)) {
    let availWeek = 0;
    let availToToday = 0;
    let availInWindow = 0;
    let weekDone = 0;
    for (let d = monday; d < monday + 7; d++) {
      const key = keyFromDayNumber(d);
      if (!habitScheduledOnDate(habit, key, scheduleOpts)) continue;
      const done = doneSet.has(key);
      // «Не зміг з причиною» виходить зі знаменника (канон §5).
      if (habitSkips?.[key] && !done) continue;
      availWeek += 1;
      if (d > today) continue;
      availToToday += 1;
      if (done) weekDone += 1;
      if (inWindow.has(d)) availInWindow += 1;
    }
    if (availWeek === 0 || availInWindow === 0) continue;

    const effTarget = Math.min(
      weeklyTargetForDate(habit, keyFromDayNumber(monday + 6)),
      availWeek,
    );
    const share = availInWindow / availWeek;
    const expected =
      monday + 6 <= today ? effTarget : (effTarget * availToToday) / availWeek;
    const ratio = expected > 0 ? Math.min(1, weekDone / expected) : 1;
    const weekScheduled = effTarget * share;
    scheduled += weekScheduled;
    completed += weekScheduled * ratio;
  }
  return { completed, scheduled };
}

/**
 * Цілі лічильники «N/M» для екрана з дробових `completed`/`scheduled`.
 *
 * `M` — округлене `scheduled` (мінімум 1, коли `scheduled > 0`); `N` —
 * округлене `completed`, затиснуте в `[0, M]`, і `N === M` тоді й тільки
 * тоді, коли виконання 100%: «5/5» поруч із 96% читалось би як помилка.
 */
export function roundedCompletionCounts(
  completed: number,
  scheduled: number,
): { completed: number; scheduled: number } {
  if (!(scheduled > EPS)) return { completed: 0, scheduled: 0 };
  const total = Math.max(1, Math.round(scheduled));
  const full = completed >= scheduled - EPS;
  if (full) return { completed: total, scheduled: total };
  let done = Math.min(total, Math.max(0, Math.round(completed)));
  if (done >= total) done = total - 1;
  return { completed: done, scheduled: total };
}
