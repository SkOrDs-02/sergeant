/**
 * Надбавка до цілі білка в тренувальний день (канон nutrition.md §12
 * «Динамічні цілі КБЖВ»: тренувальний день → більше білка того дня).
 *
 * Чиста функція без React і без читання fizruk: сигнал «сьогодні було
 * завершене тренування» і вагу приносить викликач.
 *
 * Свідомо лише білок: калорійна ціль не змінюється, бо канон говорить
 * тільки про білок. Це денна надбавка поверх базової цілі, а не нова ціль,
 * тож append-only журнал цілей (`nutrition_goal_periods`) вона не чіпає.
 */

/** Надбавка, г білка на кг ваги тіла. */
export const TRAINING_DAY_PROTEIN_G_PER_KG = 0.3;
/** Крок округлення надбавки, г. */
export const TRAINING_DAY_PROTEIN_ROUND_G = 5;
/** Нижня межа надбавки, г. */
export const TRAINING_DAY_PROTEIN_MIN_BONUS_G = 10;
/** Верхня межа надбавки, г. */
export const TRAINING_DAY_PROTEIN_MAX_BONUS_G = 40;
/** Надбавка, коли вага невідома, г. */
export const TRAINING_DAY_PROTEIN_FALLBACK_BONUS_G = 20;

/** Надбавка в грамах: 0,3 г/кг, до 5 г, у межах 10..40; без ваги - 20. */
export function trainingDayProteinBonusG(
  weightKg: number | null | undefined,
): number {
  if (
    typeof weightKg !== "number" ||
    !Number.isFinite(weightKg) ||
    weightKg <= 0
  ) {
    return TRAINING_DAY_PROTEIN_FALLBACK_BONUS_G;
  }
  const rounded =
    Math.round(
      (weightKg * TRAINING_DAY_PROTEIN_G_PER_KG) / TRAINING_DAY_PROTEIN_ROUND_G,
    ) * TRAINING_DAY_PROTEIN_ROUND_G;
  return Math.min(
    TRAINING_DAY_PROTEIN_MAX_BONUS_G,
    Math.max(TRAINING_DAY_PROTEIN_MIN_BONUS_G, rounded),
  );
}

export interface TrainingDayProteinInput {
  /** Базова ціль білка, г; `null`/0 - цілі немає. */
  baseProteinG: number | null | undefined;
  /** Користувач увімкнув надбавку (`trainingDayProteinEnabled`). */
  enabled: boolean;
  /** Сьогодні є завершене тренування. */
  isTrainingDay: boolean;
  /** Остання відома вага, кг. */
  weightKg: number | null | undefined;
}

export interface TrainingDayProteinResult {
  /** Ефективна ціль білка; `null`, коли базової немає. */
  proteinG: number | null;
  /** Скільки додано, г (0, коли надбавка не діє). */
  bonusG: number;
}

export function resolveTrainingDayProtein(
  input: TrainingDayProteinInput,
): TrainingDayProteinResult {
  const base = input.baseProteinG;
  if (typeof base !== "number" || !Number.isFinite(base) || base <= 0) {
    return { proteinG: null, bonusG: 0 };
  }
  if (!input.enabled || !input.isTrainingDay) {
    return { proteinG: base, bonusG: 0 };
  }
  const bonusG = trainingDayProteinBonusG(input.weightKg);
  return { proteinG: base + bonusG, bonusG };
}
