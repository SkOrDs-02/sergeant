/**
 * Per-habit range rows — «одна звичка = один рядок клітинок».
 *
 * Доповнює `domain/heatmap/grid.ts`, а не заміняє його. Хітмап агрегує ВСІ
 * звички в одну клітинку на день (частка виконаних із запланованих) — це
 * читабельно на 53 тижнях, але не відповідає на питання «яка саме звичка
 * провалилась». Ці рядки відповідають, але лише на коротких діапазонах:
 * 7–30 клітинок на рядок вміщаються в ширину екрана, 365 — ні.
 *
 * Як і решта `routine-domain`, модуль не торкається DOM, `Intl`, сторів чи
 * годинника — «сьогодні» приходить параметром, тож агрегація тестується
 * детерміновано.
 */

import {
  addDays,
  dateKeyFromDate,
  enumerateDateKeys,
  isoWeekdayFromDateKey,
} from "./dateKeys.js";
import { habitCountsTowardMetrics, habitScheduledOnDate } from "./schedule.js";
import { flexibleCompletionForDays } from "./flexibleWindowShare.js";
import type { Habit, HabitSkip } from "./types.js";
import {
  isFlexibleHabit,
  weekDoneCountExcludingDate,
  weekEndKeyForDateKey,
  weeklyTargetForDate,
} from "./weeklyTarget.js";

/**
 * Стан однієї клітинки рядка.
 *
 *   - `done` — день був запланований і відмічений;
 *   - `skipped` — день був запланований, не відмічений, але має позначку
 *     «не зміг» із причиною (канон §5 — це не провал);
 *   - `missed` — день був запланований і мовчки пропущений;
 *   - `unscheduled` — цього дня звичка не була в розкладі (день відпочинку,
 *     пауза, ще не створена / вже завершена звичка).
 */
export type HabitRangeCellState = "done" | "skipped" | "missed" | "unscheduled";

export interface HabitRangeCell {
  /** Локальний `YYYY-MM-DD`; водночас стабільний React-key у межах рядка. */
  dateKey: string;
  state: HabitRangeCellState;
  /** ISO-день тижня, Пн=0 … Нд=6 — для підписів осі на коротких зрізах. */
  weekday: number;
  /** `true` для останньої клітинки — дня, яким закінчується діапазон. */
  isToday: boolean;
}

export interface HabitRangeRow {
  habitId: string;
  /** Клітинки від найдавнішої до `today` включно; довжина === `days`. */
  cells: HabitRangeCell[];
  /** Скільку запланованих днів відмічено (гнучка: дробове, див. `roundedCompletionCounts`). */
  completed: number;
  /**
   * Скільки днів звичка була в розкладі.
   *
   * AI-CONTEXT: день «не зміг» (`opts.skips`) виходить зі знаменника, як у
   * `completionRateForRange` і в «Зведенні» сторінки (канон §5; OD-29,
   * Р-3 (а), відповідь власника П-18 (А) 2026-11-18). До цієї дати рядок
   * навмисно рахував пропуск провалом, щоб сходитись зі «Зведенням», яке теж
   * рахувало без `skips`; тепер обидва рахують однаково. Клітинка й далі
   * показує `skipped` окремим станом.
   */
  scheduled: number;
  /** Скільки запланованих днів позначено «не зміг». */
  skipped: number;
  /** `completed / scheduled`, або 0 коли `scheduled === 0`. */
  rate: number;
}

export interface BuildHabitRangeRowsOptions {
  /** Пропуски з причиною: `habitId → dateKey → HabitSkip`. */
  skips?: Record<string, Record<string, HabitSkip>> | undefined;
  /**
   * Заморозити минуле щодо недатованого `paused` — ADR-0079 §3. Той самий
   * прапорець, що й у `buildHeatmapGrid`; вмикати варто разом із ним, інакше
   * пауза, поставлена сьогодні, вимиває звичку з усього зрізу.
   */
  freezePausedPast?: boolean | undefined;
}

/**
 * Побудувати по одному рядку на кожну незархівовану звичку, що була в
 * розкладі хоч раз у вікні `[today - (days - 1) … today]`.
 *
 * Звички без жодного запланованого дня у вікні (місячна звичка в тижневому
 * зрізі, звичка на паузі, ще не створена на той момент) відкидаються — рядок
 * із самих `unscheduled`-клітинок не несе інформації, а лише шум.
 *
 * Порядок рядків збігається з порядком у `habits` — це порядок, у якому
 * користувач бачить свій список; «від найслабшої» сортує вже екран
 * (`HabitRangeGrid`).
 */
export function buildHabitRangeRows(
  habits: readonly Habit[] | null | undefined,
  completions: Record<string, readonly string[]> | null | undefined,
  today: Date,
  days: number,
  opts: BuildHabitRangeRowsOptions = {},
): HabitRangeRow[] {
  const windowDays = Math.max(1, Math.floor(days));
  if (!habits || habits.length === 0) return [];

  const todayAtNoon = new Date(today);
  todayAtNoon.setHours(12, 0, 0, 0);
  const todayKey = dateKeyFromDate(todayAtNoon);
  const scheduleOpts = opts.freezePausedPast ? { pausedFrom: todayKey } : {};

  // Ключі вікна від найдавнішого до `today` включно. Рахуємо один раз на всі
  // звички: `addDays` знімає години на полудень, тож переходи DST не зсувають
  // день.
  const dateKeys: string[] = [];
  for (let i = windowDays - 1; i >= 0; i--) {
    dateKeys.push(dateKeyFromDate(addDays(todayAtNoon, -i)));
  }

  const rows: HabitRangeRow[] = [];
  for (const habit of habits) {
    if (habit.archived) continue;
    // `once` не отримує рядка: його `rate` — метрика, якої канон §7 п.2
    // для разових подій не визнає (рішення 2026-08-30).
    if (!habitCountsTowardMetrics(habit)) continue;

    const done = new Set(completions?.[habit.id] ?? []);
    const habitSkips = opts.skips?.[habit.id];

    const cells: HabitRangeCell[] = [];
    let completed = 0;
    let scheduled = 0;
    let skipped = 0;

    const flexible = isFlexibleHabit(habit);

    for (const dateKey of dateKeys) {
      let state: HabitRangeCellState = "unscheduled";
      if (flexible) {
        // Гнучка звичка («N разів на тиждень») — клас Б спеки
        // `routine-flexible-weekly-frequency.md`: денного «заплановано /ні»
        // для неї не існує, тож предикат з `weekDoneCount` тут не питаємо.
        // Клітинка лише ілюструє: виконано / «не зміг» / «не виконано» —
        // останнє тільки там, де тижнева ціль уже провалена або недосяжна.
        // Числа рядка (`completed`/`scheduled`) беремо з цільової арифметики
        // тижня нижче, не з підрахунку клітинок (logic-11).
        const candidate = habitScheduledOnDate(habit, dateKey, {
          ...scheduleOpts,
          weekDoneCount: 0,
        });
        if (candidate) {
          if (done.has(dateKey)) {
            state = "done";
          } else if (habitSkips?.[dateKey]) {
            state = "skipped";
            skipped += 1;
          } else if (
            flexibleDayMissed(habit, completions?.[habit.id], dateKey, todayKey)
          ) {
            state = "missed";
          }
        }
      } else if (habitScheduledOnDate(habit, dateKey, scheduleOpts)) {
        if (done.has(dateKey)) {
          state = "done";
          completed += 1;
          scheduled += 1;
        } else if (habitSkips?.[dateKey]) {
          // Поза знаменником (канон §5), але клітинка лишається видимою.
          state = "skipped";
          skipped += 1;
        } else {
          state = "missed";
          scheduled += 1;
        }
      }
      cells.push({
        dateKey,
        state,
        weekday: isoWeekdayFromDateKey(dateKey),
        isToday: dateKey === todayKey,
      });
    }

    if (flexible) {
      // З `skips`, як «Зведення» (AI-CONTEXT у `scheduled` вище).
      const agg = flexibleCompletionForDays(
        habit,
        done,
        dateKeys,
        { ...scheduleOpts, todayKey },
        habitSkips,
      );
      completed = agg.completed;
      scheduled = agg.scheduled;
    }

    // Рядок, де всі заплановані дні заявлені «не зміг», лишається: клітинки
    // несуть інформацію, а `rate` 0 при `scheduled === 0` читається як «немає
    // з чого рахувати», не як провал.
    if (scheduled === 0 && skipped === 0) continue;

    rows.push({
      habitId: habit.id,
      cells,
      completed,
      scheduled,
      skipped,
      rate: scheduled > 0 ? completed / scheduled : 0,
    });
  }

  return rows;
}

/**
 * Чи малювати невідмічений день гнучкої звички як «не виконано».
 *
 * Закритий тиждень (його неділя вже минула) без добраної цілі — так. Тиждень,
 * що триває, — лише коли ціль уже недосяжна: не вистачає днів, які ще
 * лишились (сьогодні, якщо не відмічено, і всі після нього). Поки ціль
 * досяжна, день не пропуск — інакше людина, що йде за планом, бачила б
 * червоні клітинки у вівторок (клас Б спеки, аудит logic-11).
 */
function flexibleDayMissed(
  habit: Habit,
  doneList: readonly string[] | undefined,
  dateKey: string,
  todayKey: string,
): boolean {
  const weekEnd = weekEndKeyForDateKey(dateKey);
  const target = weeklyTargetForDate(habit, weekEnd);
  // `dateKey` сам невідмічений, тож лічильник «без цього дня» = усе за тиждень.
  const weekDone = weekDoneCountExcludingDate(doneList, dateKey);
  if (weekDone >= target) return false;
  if (weekEnd < todayKey) return true;
  const daysAfterToday = enumerateDateKeys(todayKey, weekEnd).length - 1;
  const todayOpen = doneList?.includes(todayKey) ? 0 : 1;
  return weekDone + daysAfterToday + todayOpen < target;
}
