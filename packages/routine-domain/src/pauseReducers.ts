/**
 * Редьюсери планової паузи (канон §4). Винесено з `reducers.ts` (ліміт 600
 * рядків); `reducers.ts` реекспортує їх, публічні імпорти не змінюються.
 */

import { dateKeyFromDate, parseDateKey } from "./dateKeys.js";
import { normalizePauseIntervals } from "./storage.js";
import type { Habit, PauseInterval, RoutineState } from "./types.js";

/**
 * Заявити плановану паузу датованим інтервалом (канон §4).
 *
 * `to === null` — пауза без дати кінця. Інтервали нормалізуються й
 * зливаються, тож повторний виклик на той самий діапазон ідемпотентний.
 * Легасі-прапор `paused` при цьому НЕ вмикається: він недатований і, на
 * відміну від інтервалу, ретроактивний — саме та вада, яку рядок
 * закриває.
 */
export function applyPauseHabitBetween(
  state: RoutineState,
  habitId: string,
  fromKey: string,
  toKey: string | null,
): RoutineState {
  const habit = state.habits.find((h) => h.id === habitId);
  if (!habit) return state;
  if (toKey !== null && toKey < fromKey) return state;
  const intervals = normalizePauseIntervals([
    ...(habit.pauseIntervals || []),
    { from: fromKey, to: toKey },
  ]);
  // Ідентичність, а не лише рівність значень: повторний виклик на той самий
  // діапазон має віддати ТОЙ САМИЙ `state`. Інакше кожен повтор народжував
  // би `habit-upsert` у дуал-райті (`habitChanged` порівнює масиви за
  // посиланням) і чат-тул рапортував би «поставлено» замість «уже на паузі».
  const prevIntervals = habit.pauseIntervals || [];
  if (
    prevIntervals.length === intervals.length &&
    prevIntervals.every(
      (iv, i) => iv.from === intervals[i]?.from && iv.to === intervals[i]?.to,
    )
  ) {
    return state;
  }
  const updated: Habit = { ...habit, pauseIntervals: intervals };
  return {
    ...state,
    habits: state.habits.map((h) => (h.id === habitId ? updated : h)),
  };
}

/**
 * Достроково завершити паузу, що накриває `dateKey`.
 *
 * Інтервал не видаляється — він **закривається** днем перед `dateKey`,
 * бо дні, що вже минули на паузі, минули на паузі. Стирання інтервалу
 * заднім числом перетворило б відпустку на серію пропусків, тобто
 * повторило б рівно баг недатованого `paused`.
 */
export function applyResumeHabitFrom(
  state: RoutineState,
  habitId: string,
  dateKey: string,
): RoutineState {
  const habit = state.habits.find((h) => h.id === habitId);
  if (!habit) return state;
  const intervals = habit.pauseIntervals || [];
  if (intervals.length === 0 && !habit.paused) return state;

  const dayBefore = (() => {
    const d = parseDateKey(dateKey);
    d.setHours(12, 0, 0, 0);
    d.setDate(d.getDate() - 1);
    return dateKeyFromDate(d);
  })();

  const next: PauseInterval[] = [];
  for (const iv of intervals) {
    const covers = dateKey >= iv.from && (iv.to === null || dateKey <= iv.to);
    if (!covers) {
      next.push(iv);
      continue;
    }
    // Пауза починалась сьогодні чи пізніше — вона ще не діяла, прибираємо.
    if (dayBefore < iv.from) continue;
    next.push({ from: iv.from, to: dayBefore });
  }
  const updated: Habit = {
    ...habit,
    pauseIntervals: normalizePauseIntervals(next),
    paused: false,
  };
  return {
    ...state,
    habits: state.habits.map((h) => (h.id === habitId ? updated : h)),
  };
}

/**
 * Скасувати паузу, що ще не почалась. На відміну від `applyResumeHabitFrom`
 * не чіпає `paused`: звичка може бути на паузі вже зараз, і скасування
 * майбутньої дати не повинно її відновити.
 */
export function applyCancelPlannedPause(
  state: RoutineState,
  habitId: string,
  fromKey: string,
): RoutineState {
  const habit = state.habits.find((h) => h.id === habitId);
  const intervals = habit?.pauseIntervals || [];
  const next = intervals.filter((iv) => iv.from !== fromKey);
  if (!habit || next.length === intervals.length) return state;
  const updated: Habit = { ...habit, pauseIntervals: next };
  return {
    ...state,
    habits: state.habits.map((h) => (h.id === habitId ? updated : h)),
  };
}
