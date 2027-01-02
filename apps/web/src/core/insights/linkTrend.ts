/**
 * Last validated: 2027-01-02
 * Status: Active
 *
 * Історія звʼязку: той самий розрахунок, що на картці, ніби її відкрили в
 * кожен з останніх тижнів. Рахується із записів, а не зі сховища перевірок:
 * те знає лише тижні, коли людина заходила.
 */
import {
  buildDailySeries,
  computePairwiseCorrelations,
  isNotable,
  pairHolds,
  type DailyMetric,
} from "../lib/chatActions/crossActions/dailySeries";
import { shiftDayKey, WINDOW_DAYS } from "./digestCorrelations";

export const TREND_WEEKS = 8;
/** Менша різниця сили між тижнями нічого не каже. */
const STRENGTH_STEP = 0.1;

export interface TrendWeek {
  /** Останній день 60-денного вікна. */
  end: string;
  /** `null`, коли спільних днів замало або величина не змінювалась. */
  r: number | null;
  notable: boolean;
}

/** Від давнього тижня до теперішнього. */
export function linkTrend(
  a: DailyMetric,
  b: DailyMetric,
  today: string,
): TrendWeek[] {
  return Array.from({ length: TREND_WEEKS }, (_, i) => {
    const end = shiftDayKey(today, -7 * (TREND_WEEKS - 1 - i));
    const [c] = computePairwiseCorrelations(
      buildDailySeries([a, b], {
        from: shiftDayKey(end, -(WINDOW_DAYS - 1)),
        to: end,
        today,
      }),
    );
    return {
      end,
      r: c && Number.isFinite(c.r) ? c.r : null,
      notable: c !== undefined && isNotable(c) && pairHolds(c),
    };
  });
}

export interface TrendSummary {
  /** Тиждень, з якого звʼязок помітний без перерви; `null` означає весь час. */
  since: string | null;
  change: "stronger" | "weaker" | null;
}

/** `null`, коли зараз звʼязок непомітний: про нього каже `quietLinks`. */
export function summariseTrend(
  weeks: readonly TrendWeek[],
): TrendSummary | null {
  const last = weeks.at(-1);
  if (!last?.notable || last.r === null) return null;
  // Інший знак це вже інше речення, тож серія на ньому обривається.
  const sign = Math.sign(last.r);
  let broken = weeks.length - 1;
  while (broken >= 0 && weeks[broken]?.notable) {
    if (Math.sign(weeks[broken]?.r ?? 0) !== sign) break;
    broken -= 1;
  }
  const first = weeks[broken + 1] ?? last;
  const diff = Math.abs(last.r) - Math.abs(first.r ?? last.r);
  return {
    since: broken === -1 ? null : first.end,
    change:
      Math.abs(diff) < STRENGTH_STEP ? null : diff > 0 ? "stronger" : "weaker",
  };
}
