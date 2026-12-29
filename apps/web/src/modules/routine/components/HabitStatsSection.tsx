/**
 * Last validated: 2026-12-23
 * Status: Active
 */
import { WeeklyGoalTicks } from "./WeeklyGoalTicks";
import { useMemo } from "react";
import { Card } from "@shared/components/ui/Card";
import { messages } from "@shared/i18n/uk";
import { pluralDays, pluralTimes, pluralWeeks } from "@sergeant/shared";
import type { HabitSkip } from "@sergeant/routine-domain";
import {
  isFlexibleHabit,
  weeklyGoalStreakBreakdown,
} from "@sergeant/routine-domain";
import { flexibleStreakBreakdown, longestStreakForHabit } from "../lib/streaks";
import { graceStockLine } from "../lib/graceStockCopy";
import type { Habit } from "../lib/types";

const T = messages.routine.habitHero;

/**
 * Герой картки звички: серія, найдовша, усього й запас заморозок. Відсотки
 * по звичці показує «Статистика» (`HabitRangeGrid`), тут їх не повторюємо.
 */
export interface HabitStatsSectionProps {
  habit: Habit;
  completions: string[];
  todayKey: string;
  /** `skips?.[habit.id]` — пропуски саме цієї звички. */
  skips?: Record<string, HabitSkip> | undefined;
  /**
   * Для `once` серій і відсотків не існує (канон §7 п.2, рішення
   * 2026-08-30): разова подія — не послідовність днів. Лишається лише
   * «Усього N разів».
   */
  isOnce: boolean;
}

export function HabitStatsSection({
  habit,
  completions,
  todayKey,
  skips,
  isOnce,
}: HabitStatsSectionProps) {
  const streak = useMemo(
    () =>
      flexibleStreakBreakdown(habit, completions, todayKey, {
        skipsForHabit: skips,
      }),
    [habit, completions, todayKey, skips],
  );
  // Гнучка звичка («N разів на тиждень») міряється тижнями, не днями.
  // `flexibleStreakBreakdown` вище — це ІНША гнучкість: поденна серія з
  // бюджетом прощень. Прогнати через неї звичку, яка й не планується щодня,
  // означає порахувати пропуском кожен день, у який людина нічого й не мала
  // робити. Назви збігаються, сутності різні.
  const weeklyStreak = useMemo(
    () =>
      isFlexibleHabit(habit)
        ? weeklyGoalStreakBreakdown(habit, completions, todayKey, {
            skipsForHabit: skips,
          })
        : null,
    [habit, completions, todayKey, skips],
  );
  const isFlex = weeklyStreak !== null;
  const currentStreak = isFlex ? weeklyStreak.weeks : streak.days;
  const bestStreak = useMemo(
    // Те саме правило, що й у поточної серії вище: гнучкий стрік для денних,
    // тижні для «N разів на тиждень». Жорсткий `maxStreakAllTime` тут давав
    // «Поточна 13 · Найдовша 10» (FULL-20261126-ROUTINE-1).
    () =>
      longestStreakForHabit(habit, completions, todayKey, {
        skipsForHabit: skips,
      }),
    [habit, completions, todayKey, skips],
  );
  const totalDone = completions.length;

  const unit = isFlex ? pluralWeeks(currentStreak) : pluralDays(currentStreak);
  const total = `${T.total} ${totalDone} ${pluralTimes(totalDone)}`;
  const grace = isFlex ? "" : graceStockLine(streak);

  return (
    <Card
      as="section"
      prominence="hero"
      tone="routine"
      className="mb-6"
      aria-label={T.label}
    >
      {isOnce ? (
        <p className="text-style-title text-text">{total}</p>
      ) : (
        <>
          {currentStreak > 0 ? (
            <p className="text-text">
              <span className="text-style-display tabular-nums">
                {currentStreak}
              </span>{" "}
              <span className="text-style-title">
                {unit} {T.inARow}
              </span>
            </p>
          ) : (
            <p className="text-style-title text-text">{T.notStarted}</p>
          )}
          <p className="mt-1 text-style-label text-muted tabular-nums">
            {T.longest} {bestStreak} · {total}
          </p>
          {isFlex && (
            <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-style-label text-muted tabular-nums">
              <span>
                {T.thisWeek} {weeklyStreak.currentWeekWorkouts} з{" "}
                {weeklyStreak.targetPerWeek}
              </span>
              <WeeklyGoalTicks
                done={weeklyStreak.currentWeekWorkouts}
                target={weeklyStreak.targetPerWeek}
              />
            </p>
          )}
          {grace && (
            <p className="mt-1 text-style-label text-muted tabular-nums">
              {grace}
            </p>
          )}
        </>
      )}
    </Card>
  );
}
