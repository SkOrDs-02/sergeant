/**
 * Автовідмітка звички з події іншого модуля: правила без джерел.
 *
 * AI-CONTEXT: OD-29, Р-1 (в). Рішення власника 2026-11-18:
 *
 * - П-14 (А): автовідмітка лише за СЬОГОДНІ (день пристрою, ADR-0078).
 *   Подія з учорашнім ключем нічого не ставить, тож серії минулих днів
 *   ретроактивно не змінюються.
 * - П-13 (А): автовідмітку можна зняти, і того дня вона сама не
 *   повертається. Правило «зняв сьогодні → до кінця доби автовідмітки
 *   немає» не потребує памʼяті про те, ХТО поставив відмітку: людина, що
 *   сьогодні зняла відмітку звички, сказала «сьогодні ні», і подія іншого
 *   модуля цього не перекриває.
 *
 * Явний стан людини перекриває подію ще в одному місці: заявлений сьогодні
 * «не зміг» (канон §5) автовідмітка не знімає (інженерний дефолт за духом
 * П-13; винесено у спеку як відкрите питання).
 *
 * Джерела й привʼязка (відповіді founder-а 2026-11-18, § 11.9): три
 * фіксовані події (`AutoMarkSource`), звичку привʼязує поле
 * `Habit.autoMarkSource` у формі, «знято сьогодні» памʼятає пристрій
 * (викликач передає множину заглушених звичок). `applyAutoMarkSignal` —
 * вхід для однієї події: відмічає всі привʼязані до неї звички.
 */

import { habitScheduledOnDate } from "./schedule.js";
import { isFlexibleHabit, weekDoneCountExcludingDate } from "./weeklyTarget.js";
import {
  applyToggleHabitCompletion,
  type CompletionDayBounds,
} from "./reducers.js";
import type { AutoMarkSource, RoutineState } from "./types.js";

export interface AutoMarkContext extends CompletionDayBounds {
  /**
   * Чи людина сьогодні вже знімала відмітку цієї звички
   * (`shouldSuppressAutoMark` повернув `true` для цього дня).
   */
  suppressedToday: boolean;
}

/**
 * Поставити автовідмітку звичці за день події. Повертає той самий `state`,
 * коли правила не дозволяють: день події не сьогодні, автовідмітку сьогодні
 * знято, день уже відмічено, заявлено «не зміг», або звичка сьогодні не
 * запланована (останнє вирішує `applyToggleHabitCompletion`, як для тапу).
 */
export function applyAutoMarkHabit(
  state: RoutineState,
  habitId: string,
  eventDateKey: string,
  ctx: AutoMarkContext,
): RoutineState {
  if (eventDateKey !== ctx.todayKey) return state;
  if (ctx.suppressedToday) return state;
  if ((state.completions[habitId] ?? []).includes(eventDateKey)) return state;
  if (state.skips?.[habitId]?.[eventDateKey]) return state;
  // Гнучка звичка з добраною тижневою ціллю: автовідмітка не ставить
  // «зайву». Ручний тап людини цього гейта не має.
  const habit = state.habits.find((h) => h.id === habitId);
  if (habit && isFlexibleHabit(habit)) {
    const weekDoneCount = weekDoneCountExcludingDate(
      state.completions[habitId],
      eventDateKey,
    );
    if (!habitScheduledOnDate(habit, eventDateKey, { weekDoneCount })) {
      return state;
    }
  }
  return applyToggleHabitCompletion(state, habitId, eventDateKey, {
    todayKey: ctx.todayKey,
  });
}

/**
 * Чи дія людини має заглушити автовідмітку цієї звички до кінця доби:
 * відмітку за сьогодні знято (була, стала відсутня).
 */
export function shouldSuppressAutoMark(
  prev: RoutineState,
  next: RoutineState,
  habitId: string,
  dateKey: string,
  todayKey: string,
): boolean {
  if (dateKey !== todayKey) return false;
  const wasDone = (prev.completions[habitId] ?? []).includes(dateKey);
  const isDone = (next.completions[habitId] ?? []).includes(dateKey);
  return wasDone && !isDone;
}

export interface AutoMarkSignalContext extends CompletionDayBounds {
  /** Звички, відмітку яких людина сьогодні вже знімала (памʼять пристрою). */
  suppressedHabitIds: ReadonlySet<string>;
}

export interface AutoMarkSignalResult {
  state: RoutineState;
  /** Звички, яким ця подія справді поставила відмітку. */
  markedHabitIds: string[];
}

/**
 * Подія `source` за день `eventDateKey`: відмітити всі незархівовані звички,
 * привʼязані до цього джерела, за правилами `applyAutoMarkHabit`.
 */
export function applyAutoMarkSignal(
  state: RoutineState,
  source: AutoMarkSource,
  eventDateKey: string,
  ctx: AutoMarkSignalContext,
): AutoMarkSignalResult {
  let next = state;
  const markedHabitIds: string[] = [];
  for (const h of state.habits) {
    if (h.archived || h.autoMarkSource !== source) continue;
    const after = applyAutoMarkHabit(next, h.id, eventDateKey, {
      todayKey: ctx.todayKey,
      suppressedToday: ctx.suppressedHabitIds.has(h.id),
    });
    if (after !== next) {
      markedHabitIds.push(h.id);
      next = after;
    }
  }
  return { state: next, markedHabitIds };
}
