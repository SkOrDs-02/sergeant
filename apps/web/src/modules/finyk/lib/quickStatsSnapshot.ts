/**
 * Читання знімка quick-stats Фініка для хаба з перевіркою дня.
 *
 * Знімок пише `writeFinykQuickStatsSnapshot` з полем `dayKey` (київський
 * день, за який пораховано `todaySpent`). Знімок іншого дня, або старий без
 * `dayKey`, хаб не показує: інакше вчорашні витрати чи число, пораховане
 * старою версією коду, видно як «Витрати сьогодні» (фідбек власника
 * 2026-12-14: «на головній застаріле число»).
 *
 * Last validated: 2026-12-14
 * Status: Active
 */
import { STORAGE_KEYS } from "@sergeant/shared";
import { safeReadStringLS } from "@shared/lib/storage/storage";
import { getKyivDayKey } from "@shared/lib/time/kyivTime";

/** Сирий JSON знімка, якщо він пораховано за сьогоднішній київський день. */
export function readFreshFinykQuickStatsRaw(
  nowMs: number = Date.now(),
): string | null {
  const raw = safeReadStringLS(STORAGE_KEYS.FINYK_QUICK_STATS);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as { dayKey?: unknown } | null;
    if (!parsed || parsed.dayKey !== getKyivDayKey(nowMs)) return null;
    return raw;
  } catch {
    return null;
  }
}
