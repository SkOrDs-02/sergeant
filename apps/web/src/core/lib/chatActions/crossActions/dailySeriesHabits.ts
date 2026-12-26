/**
 * Last validated: 2026-12-26
 * Status: Active
 *
 * Читач ряду `habit_rate`: відсоток звичок лише за дні, на які щось було
 * заплановано (`zero-while-planned` у `dailySeries.ts`).
 */
import { deviceDayKey } from "@sergeant/shared";
import {
  habitScheduledOnDate,
  weekDoneCountExcludingDate,
  type Habit,
  type HabitSkip,
} from "@sergeant/routine-domain";
import { calcRoutinePeriodCompletion } from "@sergeant/routine-domain/period-completion";
import { loadRoutineState } from "../../../../modules/routine/lib/routineStorage";

/**
 * Чи чекали від звички відмітки цього дня: день у розкладі, не на паузі й без
 * «не зміг». Архів тут не «поза розкладом»: про архівну звичку питають
 * навмисно.
 */
export function habitExpectedOn(
  habit: Habit,
  day: string,
  skips: Record<string, Record<string, HabitSkip>> | undefined,
  completions: Readonly<Record<string, string[]>>,
): boolean {
  if (skips?.[habit.id]?.[day]) return false;
  return habitScheduledOnDate({ ...habit, archived: false }, day, {
    pausedFrom: deviceDayKey(),
    // Гнучка звичка: добрана ціль тижня знімає очікування з решти його днів.
    weekDoneCount: weekDoneCountExcludingDate(completions[habit.id], day),
  });
}

export function readHabitRate(
  days: readonly string[],
  habitId?: string,
): Map<string, number> {
  const out = new Map<string, number>();
  const state = loadRoutineState();
  const active = state.habits.filter((h) => !h.archived);
  const completions = state.completions ?? {};
  if (habitId) {
    const done = completions[habitId] ?? [];
    const first = [...done].sort()[0];
    if (first === undefined) return out;
    const habit = state.habits.find((h) => h.id === habitId);
    for (const day of days) {
      if (day < first) continue;
      if (!habit || habitExpectedOn(habit, day, state.skips, completions))
        out.set(day, 0);
    }
    for (const day of done) out.set(day, 100);
    return out;
  }
  if (active.length === 0) return out;
  // П-18 (А), 2026-11-18 (`METRICS_VERSION` 23): відсоток дня на тому самому
  // знаменнику, що модуль: звички, заплановані на цей день, без днів «не
  // зміг» (`calcRoutinePeriodCompletion.daily`). Раніше тут ділилось на всі
  // активні звички. Від першої відмітки й далі: запланований день без жодної
  // відмітки це 0%, а день без плану, на паузі чи з «не зміг» у ряд не
  // входить (рішення власника 2026-12-26).
  const first = active.flatMap((h) => completions[h.id] ?? []).sort()[0];
  if (first === undefined) return out;
  const { daily, dailyScheduled } = calcRoutinePeriodCompletion(
    active,
    completions,
    days.filter((day) => day >= first),
    { pausedFrom: deviceDayKey(), skips: state.skips },
  );
  for (const [day, pct] of Object.entries(daily)) {
    if ((dailyScheduled[day] ?? 0) > 0) out.set(day, pct);
  }
  return out;
}
