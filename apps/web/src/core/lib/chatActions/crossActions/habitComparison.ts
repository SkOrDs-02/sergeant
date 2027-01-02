/**
 * Last validated: 2027-01-02
 * Status: Active
 *
 * Дні зі звичкою проти днів без неї: один розрахунок для чату
 * (`habit_correlation`) і решти поверхонь. Правило те саме, що в «Звʼязках»:
 * `calendarFreeSpearman`, поріг за кількістю днів, сьогодні поза порівнянням.
 */
import type { Habit, HabitSkip } from "@sergeant/routine-domain";
import {
  buildDailySeries,
  isClosedDay,
  isNotable,
  MIN_N,
  type DailyMetric,
} from "./dailySeries";
import { habitExpectedOn } from "./dailySeriesHabits";
import {
  isConstant,
  isSparse,
  MIN_GROUP_DAYS,
  calendarFreeSpearman,
} from "./dailySeriesStats";

export interface HabitComparison {
  /** Завершені дні зі звичкою і без неї, навіть коли метрики того дня немає. */
  doneDays: number;
  missedDays: number;
  /** Значення метрики в ті з них, де вона відома. */
  done: number[];
  missed: number[];
  /** Дні без плану, на паузі чи з «не зміг». */
  excluded: number;
  /** У вікні немає жодного ненульового значення метрики. */
  empty: boolean;
  /**
   * `early`: менше `MIN_N` днів або одна з груп менша за `MIN_GROUP_DAYS`,
   * тож числа груп ще нічого не означають.
   */
  verdict: "early" | "none" | "higher" | "lower";
}

export function compareHabitDays(
  habits: readonly Habit[],
  routine: {
    completions: Record<string, string[]>;
    skips: Record<string, Record<string, HabitSkip>>;
  },
  metric: DailyMetric,
  range: { from: string; to: string; today?: string },
): HabitComparison {
  const { completions, skips } = routine;
  const series = buildDailySeries([metric], range);
  const col = series.raw[metric] ?? [];
  const first = habits.flatMap((h) => completions[h.id] ?? []).sort()[0];
  const done: number[] = [];
  const missed: number[] = [];
  const xs: number[] = [];
  const ys: number[] = [];
  const at: string[] = [];
  let excluded = 0;
  let doneDays = 0;
  let missedDays = 0;
  series.days.forEach((day, i) => {
    // До першої відмітки звички ще не було, тож це не дні без неї.
    if (!isClosedDay(series, i) || first === undefined || day < first) return;
    const isDone = habits.some((h) => completions[h.id]?.includes(day));
    if (
      !isDone &&
      !habits.some((h) => habitExpectedOn(h, day, skips, completions))
    ) {
      excluded += 1;
      return;
    }
    if (isDone) doneDays += 1;
    else missedDays += 1;
    const value = col[i];
    if (value === undefined) return;
    (isDone ? done : missed).push(value);
    xs.push(isDone ? 1 : 0);
    ys.push(value);
    at.push(day);
  });
  const early =
    xs.length < MIN_N || Math.min(done.length, missed.length) < MIN_GROUP_DAYS;
  const r =
    isConstant(ys) || isSparse(ys) ? 0 : calendarFreeSpearman(xs, ys, at);
  return {
    doneDays,
    missedDays,
    done,
    missed,
    excluded,
    empty: !col.some((v) => v !== undefined && v !== 0),
    verdict: early
      ? "early"
      : !isNotable({ n: xs.length, r })
        ? "none"
        : r > 0
          ? "higher"
          : "lower",
  };
}
