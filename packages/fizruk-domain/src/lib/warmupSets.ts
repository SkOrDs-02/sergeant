/**
 * Розминкові підходи до робочої ваги (спека
 * `docs/work/specs/fizruk-warmup-notes-program-weeks.md`): гриф × 10,
 * 40% × 5, 60% × 3, 80% × 2.
 */
import { DEFAULT_BAR_KG, PLATE_SIZES_KG, plateLoad } from "./plateLoad.js";

export const WARMUP_STEPS = [
  { id: "bar", share: 0, reps: 10 },
  { id: "p40", share: 0.4, reps: 5 },
  { id: "p60", share: 0.6, reps: 3 },
  { id: "p80", share: 0.8, reps: 2 },
] as const;

export type WarmupStepId = (typeof WARMUP_STEPS)[number]["id"];

export interface WarmupStep {
  id: WarmupStepId;
  weightKg: number;
  reps: number;
}

const ROUND_TO_KG = 5;

/**
 * Кроки розминки до `workingKg`. Вага округлена до 5 кг, а якщо наявними
 * дисками її не зібрати, то найближча менша. Крок, не важчий за попередній
 * або не легший за робочу вагу, випадає.
 */
export function buildWarmupSteps(
  workingKg: number,
  barKg: number = DEFAULT_BAR_KG,
  plates: readonly number[] = PLATE_SIZES_KG,
): WarmupStep[] {
  if (!Number.isFinite(workingKg)) return [];
  const out: WarmupStep[] = [];
  let prevKg = 0;
  for (const { id, share, reps } of WARMUP_STEPS) {
    const rounded = Math.round((workingKg * share) / ROUND_TO_KG) * ROUND_TO_KG;
    const wanted = Math.max(barKg, rounded);
    const load = plateLoad(wanted, barKg, plates);
    const weightKg = load.kind === "nearest" ? load.lowerKg : wanted;
    if (weightKg <= prevKg || weightKg >= workingKg) continue;
    out.push({ id, weightKg, reps });
    prevKg = weightKg;
  }
  return out;
}
