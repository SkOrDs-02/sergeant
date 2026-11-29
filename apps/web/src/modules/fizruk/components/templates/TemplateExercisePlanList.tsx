/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Вправи збереженого шаблону з планом «підходи × повтори · вага» праворуч
 * (F5 аудиту Фізрука). План виводиться з останнього виконання, шаблон його не
 * зберігає, тож один підпис під списком каже, звідки числа. Для шаблону без
 * історії список не малюється: картка лишається як була.
 */
import type { TemplateExercisePlan } from "@sergeant/fizruk-domain/domain";
import { messages } from "@shared/i18n/uk";
import { formatTemplatePlan } from "../../lib/templatePlanFormat";

export interface TemplateExercisePlanListProps {
  exerciseIds: readonly string[];
  nameOf: (exerciseId: string) => string;
  plans: ReadonlyMap<string, TemplateExercisePlan | null>;
}

export function TemplateExercisePlanList({
  exerciseIds,
  nameOf,
  plans,
}: TemplateExercisePlanListProps) {
  const copy = messages.fizruk.templatePlan;
  const hasAnyPlan = exerciseIds.some((id) => plans.get(id));
  if (!hasAnyPlan) return null;
  return (
    <div className="mt-3">
      <ul
        aria-label={copy.listAria}
        className="divide-y divide-line border-y border-line"
      >
        {exerciseIds.map((id, idx) => {
          const plan = plans.get(id);
          return (
            <li
              key={`${id}_${idx}`}
              className="flex items-baseline justify-between gap-3 py-2 text-style-caption"
            >
              <span className="min-w-0 flex-1 break-words text-text">
                {nameOf(id)}
              </span>
              {plan ? (
                <span className="shrink-0 text-right tabular-nums text-subtle">
                  {formatTemplatePlan(plan)}
                </span>
              ) : null}
            </li>
          );
        })}
      </ul>
      <p className="mt-1.5 text-style-caption text-subtle">{copy.caption}</p>
    </div>
  );
}
