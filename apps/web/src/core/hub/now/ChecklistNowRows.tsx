/**
 * Незроблені кроки онбордингу як рядки купи «Зараз» (redesign v3).
 *
 * Last validated: 2026-10-09
 * Status: Active
 */
import type {
  ChecklistAction,
  DashboardModuleId,
  ResolvedChecklistStep,
} from "@sergeant/shared";
import {
  openHubModuleWithAction,
  type HubModuleAction,
} from "@shared/lib/modules/hubNav";
import { useNavigate } from "react-router-dom";
import { NavRow } from "@shared/components/ui/NavRow";

// Сторінку відкриваємо напряму, а форму — чинною швидкою дією модуля.
// Повна таблиця не дає передати намір, якого не розуміє обробник PWA.
const targets: Record<
  ChecklistAction,
  { path: string } | { command: HubModuleAction }
> = {
  add_expense: { command: "add_expense" },
  set_budget: { path: "/finyk/budgets" },
  connect_bank: { command: "connect_bank" },
  view_analytics: { path: "/finyk/analytics" },
  start_workout: { command: "start_workout" },
  set_program: { path: "/fizruk/programs" },
  check_progress: { path: "/fizruk/progress" },
  create_habit: { command: "add_habit" },
  log_meal: { command: "add_meal" },
  photo_analysis: { command: "add_meal_photo" },
  daily_plan: { path: "/nutrition/menu" },
};

export interface ChecklistNowProps {
  moduleId: DashboardModuleId;
  steps: readonly ResolvedChecklistStep[];
}

/** Рядок веде до дії. Позначку про виконання дає лише цільовий екран. */
export function ChecklistNowRows({
  moduleId,
  steps,
  onNavigate,
}: ChecklistNowProps & { onNavigate?: (id: string) => void }) {
  const navigate = useNavigate();
  return (
    <>
      {steps.map((step) => {
        const action = step.action;
        return (
          <li
            key={step.id}
            data-testid="checklist-now-row"
            data-step-id={step.id}
          >
            {action ? (
              <NavRow
                title={step.label}
                onClick={() => {
                  onNavigate?.(step.id);
                  const target = targets[action];
                  if ("path" in target) void navigate(target.path);
                  else openHubModuleWithAction(moduleId, target.command);
                }}
              />
            ) : (
              <span className="block py-3 text-style-body text-text wrap-break-word">
                {step.label}
              </span>
            )}
          </li>
        );
      })}
    </>
  );
}
