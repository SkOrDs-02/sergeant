/**
 * Відсоток виконання гнучкої звички («N разів на тиждень») у довільному вікні
 * днів — ПРОПОРЦІЙНО ДНЯМ (METRICS_VERSION 27 → 28, рішення власника 2026-11-29;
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
 *   weekDone      — відмітки ВСЬОГО тижня в доступних днях (≤ сьогодні);
 *   remaining     — доступні дні після сьогодні плюс сьогодні, якщо він
 *                   доступний і ще не відмічений;
 *   завершений тиждень (неділя < сьогодні): `completed = scheduled ×
 *                   min(1, weekDone / effTarget)`;
 *   тиждень, що триває (METRICS_VERSION 28, рішення 2026-11-29):
 *     weekDone ≥ effTarget               → completed = scheduled;
 *     weekDone + remaining ≥ effTarget   → тиждень НЕ входить (ціль ще
 *                                          досяжна: Пт-Сб-Нд у четвер не 43%);
 *     інакше (недосяжно)                 → completed = scheduled ×
 *                   weekDone / effTarget — ФАКТИЧНИЙ результат (рішення
 *                   власника 2026-11-30; раніше «найкращий можливий»
 *                   (weekDone + remaining) / effTarget давав 67% у суботу без
 *                   жодної відмітки й обвалював відсоток після дозаносу).
 *
 * Повний календарний тиждень дає `min(done, ціль)` / `ціль`, як і раніше.
 * Тиждень без доступних днів у знаменник не входить. Вікно лише з досяжного
 * поточного тижня дає `scheduled = 0` («—», не 0%).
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
  /**
   * Як оцінювати тиждень, що триває (METRICS_VERSION 28):
   *  - `by-attainability` (дефолт): правило «досяжності» для ковзних вікон
   *    Статистики і картки хабу (ціль добрано → виконаний; ще досяжна →
   *    тиждень не входить; недосяжна → входить з фактичним результатом
   *    `відмітки / ціль`);
   *  - `as-closed`: тиждень міряється як завершений станом на знімок,
   *    `min(відмітки, ціль) / ціль`, дні вікна після «сьогодні» лишаються в
   *    знаменнику. Для ЗВІТІВ про тиждень (дайджест, порівняння тижнів, Звіти
   *    хабу), де період береться цілком і «ще можна встигнути» нічого не
   *    міняє: інакше недільний знімок поточного тижня давав 0 замість 2/3.
   */
  weekInProgress?: "by-attainability" | "as-closed" | undefined;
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
  const asClosed = opts.weekInProgress === "as-closed";
  const todayBase = isDateKey(todayRaw) ? dayNumberFromKey(todayRaw) : lastDay;
  // as-closed: дні вікна після «сьогодні» теж у знаменнику (звітний період
  // береться цілком); відміток там немає, тож це лише ціль тижня.
  const today = asClosed ? Math.max(todayBase, lastDay) : todayBase;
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
    let availInWindow = 0;
    // Дні, що ще можуть дати відмітку: після сьогодні + сьогодні, якщо
    // він доступний і ще не відмічений.
    let remaining = 0;
    let weekDone = 0;
    for (let d = monday; d < monday + 7; d++) {
      const key = keyFromDayNumber(d);
      if (!habitScheduledOnDate(habit, key, scheduleOpts)) continue;
      const done = doneSet.has(key);
      // «Не зміг з причиною» виходить зі знаменника (канон §5).
      if (habitSkips?.[key] && !done) continue;
      availWeek += 1;
      if (d > today) {
        remaining += 1;
        continue;
      }
      if (d === today && !done) remaining += 1;
      if (done) weekDone += 1;
      if (inWindow.has(d)) availInWindow += 1;
    }
    if (availWeek === 0 || availInWindow === 0) continue;

    const effTarget = Math.min(
      weeklyTargetForDate(habit, keyFromDayNumber(monday + 6)),
      availWeek,
    );
    const share = availInWindow / availWeek;
    const weekScheduled = effTarget * share;
    if (asClosed || monday + 6 < today) {
      // Завершений (або звітний as-closed) тиждень: частка виконаної цілі.
      scheduled += weekScheduled;
      completed += weekScheduled * Math.min(1, weekDone / effTarget);
    } else if (weekDone >= effTarget) {
      // Тиждень, що триває: ціль добрано — входить як виконаний.
      scheduled += weekScheduled;
      completed += weekScheduled;
    } else if (weekDone + remaining >= effTarget) {
      // Ціль ще досяжна: тиждень у відсоток не входить.
      continue;
    } else {
      // Недосяжно: фактичний результат (рішення 2026-11-30), а не «найкращий
      // ще можливий»: порожня субота не 67%, нова відмітка не обвалює число.
      scheduled += weekScheduled;
      completed += (weekScheduled * weekDone) / effTarget;
    }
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
