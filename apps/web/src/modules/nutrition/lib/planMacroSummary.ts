/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Підсумок Б/Ж/В денного плану проти цілей (D6). Відхилення — орієнтир, а не
 * вирок (канон §1): лише текст «нижче цілі» / «вище цілі», без кольору тривоги.
 */

/** Відхилення, з якого підсумок позначається текстом. */
export const MACRO_DEVIATION_THRESHOLD = 0.15;

export type MacroDeviation = "below" | "above" | null;

export interface MacroSummaryRow {
  key: "protein" | "fat" | "carbs";
  label: string;
  total: number;
  target: number;
  deviation: MacroDeviation;
}

interface PlanTotalsLike {
  totalProtein_g?: number | null;
  totalFat_g?: number | null;
  totalCarbs_g?: number | null;
}

interface TargetsLike {
  dailyTargetProtein_g?: number | null;
  dailyTargetFat_g?: number | null;
  dailyTargetCarbs_g?: number | null;
}

export function macroDeviation(total: number, target: number): MacroDeviation {
  if (!(target > 0)) return null;
  const ratio = (total - target) / target;
  if (ratio < -MACRO_DEVIATION_THRESHOLD) return "below";
  if (ratio > MACRO_DEVIATION_THRESHOLD) return "above";
  return null;
}

/**
 * Рядки підсумку; `null`, якщо хоч одна ціль макро чи сума плану не задані
 * (частковий підсумок вводив би в оману).
 */
export function buildMacroSummary(
  plan: object | null | undefined,
  targets: TargetsLike,
): MacroSummaryRow[] | null {
  if (!plan) return null;
  const totals = plan as PlanTotalsLike;
  const defs = [
    ["protein", "Білки", totals.totalProtein_g, targets.dailyTargetProtein_g],
    ["fat", "Жири", totals.totalFat_g, targets.dailyTargetFat_g],
    ["carbs", "Вуглеводи", totals.totalCarbs_g, targets.dailyTargetCarbs_g],
  ] as const;
  const rows: MacroSummaryRow[] = [];
  for (const [key, label, total, target] of defs) {
    if (total == null || target == null || !(target > 0)) return null;
    rows.push({
      key,
      label,
      total: Math.round(total),
      target: Math.round(target),
      deviation: macroDeviation(total, target),
    });
  }
  return rows;
}
