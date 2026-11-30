/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * База й запис кроків швидкої зміни (`SetSteppers`).
 */
import type { WorkoutSet } from "@sergeant/fizruk-domain";

export interface StepValues {
  weightKg: number;
  reps: number;
}

/**
 * Від чого рахується крок. Порожнє поле бере підказку наступного підходу
 * (`suggestNextSet`, у режимі повернення вона знижена, і «+2,5» від сирого
 * піка їй суперечив би), а без підказки «було» з минулого разу.
 */
export function stepBase(
  set: Pick<WorkoutSet, "weightKg" | "reps">,
  hint: StepValues | null | undefined,
  ghost: Pick<WorkoutSet, "weightKg" | "reps"> | null | undefined,
): StepValues {
  return {
    weightKg: set.weightKg || hint?.weightKg || ghost?.weightKg || 0,
    reps: set.reps || hint?.reps || ghost?.reps || 0,
  };
}

/**
 * Патч для тапу кроку на НЕзарахованому рядку: обидві величини разом і
 * `done: false`. Зараховує підхід лише ✓. Без цього рядок без прапорця
 * (щойно доданої вправи) ставав зарахованим за одними повтореннями, а вага
 * лишалась 0.
 */
export function stepPatch(
  field: "weightKg" | "reps",
  value: number,
  base: StepValues,
  hasWeight: boolean,
): { weightKg?: number; reps?: number; done: false } {
  const next = { ...base, [field]: value };
  return hasWeight
    ? { weightKg: next.weightKg, reps: next.reps, done: false }
    : { reps: next.reps, done: false };
}
