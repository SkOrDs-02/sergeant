/**
 * Last validated: 2026-11-30
 * Status: Active
 *
 * Повернення Фініка в денних рядах чату: знятість рахується на рівні МІСЯЦЯ й
 * категорії (рішення власника 2026-11-29), а по днях місяця розкладається
 * детерміновано, щоб ряд сумувався у те саме нетто, що й Огляд.
 */
import type { RefundCredit } from "@sergeant/finyk-domain/lib/refundCredits";
import { distributeRefundAcrossDays } from "@sergeant/finyk-domain/lib/refundNetSpend";
import { getKyivDayKey } from "@shared/lib/time/kyivTime";

export const dayMonth = (ms: number): string => getKyivDayKey(ms).slice(0, 7);

/**
 * Знімає з денного ряду знятість повернень по місяцях: `appliedFor` дає, скільки
 * реально знято за місяць (копійки); розкладка по днях детермінована.
 */
export function netMonthlyRefunds(
  daily: Map<string, number>,
  credits: readonly RefundCredit[],
  appliedFor: (monthKey: string, monthCredits: RefundCredit[]) => number,
): void {
  const months = new Set(credits.map((c) => dayMonth(c.timeMs)));
  for (const month of months) {
    const monthCredits = credits.filter((c) => dayMonth(c.timeMs) === month);
    const monthDays: Record<string, number> = {};
    for (const [day, v] of daily) {
      if (day.startsWith(month)) monthDays[day] = v;
    }
    const creditByDay: Record<string, number> = {};
    for (const c of monthCredits) {
      const day = getKyivDayKey(c.timeMs);
      creditByDay[day] = (creditByDay[day] ?? 0) + c.amountMinor;
    }
    const spread = distributeRefundAcrossDays(
      monthDays,
      creditByDay,
      appliedFor(month, monthCredits),
    );
    for (const [day, v] of Object.entries(spread)) {
      if (v > 0) daily.set(day, v);
      else daily.delete(day);
    }
  }
}
