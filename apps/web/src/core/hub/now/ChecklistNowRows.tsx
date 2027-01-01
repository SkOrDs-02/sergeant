/**
 * Незроблені кроки онбордингу як рядки купи «Зараз» (redesign v3).
 *
 * Last validated: 2026-10-09
 * Status: Active
 */
import type {
  DashboardModuleId,
  ResolvedChecklistStep,
} from "@sergeant/shared";
import {
  openHubModuleWithAction,
  type HubModuleAction,
} from "@shared/lib/modules/hubNav";
import { useNavigate } from "react-router-dom";
import { NavRow } from "@shared/components/ui/NavRow";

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
                  if (moduleId === "finyk" && action === "view_analytics") {
                    // Без проміжного Огляду в історії. Назад веде на Головну.
                    void navigate("/finyk/analytics");
                    return;
                  }
                  openHubModuleWithAction(moduleId, action as HubModuleAction);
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
