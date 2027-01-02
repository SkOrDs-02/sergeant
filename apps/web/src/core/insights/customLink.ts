/**
 * Last validated: 2027-01-02
 * Status: Active
 *
 * Власне порівняння: дві величини, обрані людиною, за тим самим правилом, що
 * й куровані пари. Окрема звичка порівнюється групами днів
 * (`compareHabitDays`), бо її значення це лише «виконано» або ні.
 */
import { loadRoutineState } from "../../modules/routine/lib/routineStorage";
import {
  buildDailySeries,
  computePairwiseCorrelations,
  isNotable,
  MIN_N,
  pairHolds,
  type DailyMetric,
} from "../lib/chatActions/crossActions/dailySeries";
import {
  compareHabitDays,
  type HabitComparison,
} from "../lib/chatActions/crossActions/habitComparison";
import { messages } from "@shared/i18n/uk";
import type { CrossModuleLinkCardProps } from "./CrossModuleLinkCard";
import {
  isCrossModule,
  linkFromPair,
  pairwiseMeans,
} from "./crossModuleLinkData";
import { shiftDayKey, WINDOW_DAYS } from "./digestCorrelations";

/** Алкоголь і тютюн того ж дня вже є у власних парах; «обсяг» ясніший за «шт». */
export const COMPARE_METRICS = [
  "sleep",
  "energy",
  "wellbeing",
  "weight",
  "workout_volume",
  "spending",
  "income",
  "eating_out_spending",
  "alcohol_eve",
  "kcal",
  "protein",
  "water",
  "last_meal_eve",
  "habit_rate",
] as const satisfies readonly DailyMetric[];

const window60 = (today: string) => ({
  from: shiftDayKey(today, -(WINDOW_DAYS - 1)),
  to: today,
  today,
});

export type CustomResult =
  | { kind: "few"; n: number }
  | { kind: "flat" }
  | { kind: "none"; n: number }
  | { kind: "link"; link: CrossModuleLinkCardProps };

/** Величини одного модуля часто містять одна одну: калорії й білок. */
export const canCompare = isCrossModule;

export function compareMetrics(
  a: DailyMetric,
  b: DailyMetric,
  today: string,
): CustomResult {
  const series = buildDailySeries([a, b], window60(today));
  const n = pairwiseMeans(series, a, b)?.n ?? 0;
  const [c] = computePairwiseCorrelations(series);
  if (!c || n < MIN_N) return { kind: "few", n };
  if (c.constant.length > 0) return { kind: "flat" };
  const copy = messages.crossModuleLink;
  const link =
    isNotable(c) && pairHolds(c)
      ? linkFromPair(series, {
          a,
          b,
          n: c.n,
          r: c.r,
          // Одна перевірка на вимогу дає лише перший ступінь.
          weakest: { n: c.n, r: c.r },
          phrase: copy.lab.phrase
            .replace("{when}", copy.metricHigher[a])
            .replace(
              "{then}",
              (c.r > 0 ? copy.metricHigher : copy.metricLower)[b],
            ),
        })
      : null;
  return link ? { kind: "link", link } : { kind: "none", n: c.n };
}

export function compareHabit(
  habitId: string,
  metric: DailyMetric,
  today: string,
): HabitComparison | null {
  const { habits, completions, skips } = loadRoutineState();
  const habit = habits.find((h) => h.id === habitId);
  if (!habit) return null;
  return compareHabitDays(
    [habit],
    { completions: completions ?? {}, skips: skips ?? {} },
    metric,
    window60(today),
  );
}
