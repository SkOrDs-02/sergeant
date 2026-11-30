/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Підпис плану вправи шаблону з історії (F5): «3 × 8 · 80 кг», «3 × 8–10»,
 * «3 × 45 с». Числа йдуть через `fmtLoose` (кома, без хвостових нулів), як на
 * решті модуля.
 */
import type { TemplateExercisePlan } from "@sergeant/fizruk-domain/domain";
import { messages } from "@shared/i18n/uk";
import { fmtLoose } from "./numberFmt";

function range(min: number, max: number): string {
  return min === max
    ? fmtLoose(min, 0)
    : `${fmtLoose(min, 0)}–${fmtLoose(max, 0)}`;
}

export function formatTemplatePlan(plan: TemplateExercisePlan): string {
  const t = messages.fizruk.measureSummary;
  const core =
    plan.kind === "time"
      ? `${plan.sets} × ${range(plan.secMin, plan.secMax)} ${t.sec}`
      : `${plan.sets} × ${range(plan.repsMin, plan.repsMax)}`;
  if (plan.weightKg <= 0) return core;
  const weight =
    plan.weightMinKg > 0 && plan.weightMinKg !== plan.weightKg
      ? `${fmtLoose(plan.weightMinKg)}–${fmtLoose(plan.weightKg)}`
      : fmtLoose(plan.weightKg);
  return `${core} · ${weight} ${t.kg}`;
}
