/**
 * Last validated: 2026-11-29
 * Status: Active
 */
import { useState } from "react";
import { MorphChevron } from "@shared/components/ui/MorphChevron";
import { Button } from "@shared/components/ui/Button";
import { Money } from "@shared/components/ui/Money";
import { messages } from "@shared/i18n";
import type { GoalBudget } from "@sergeant/finyk-domain/domain/types";

const t = messages.finyk.goalPlan;

export interface ArchivedGoalRow {
  goal: GoalBudget;
  /** Прогрес у гривнях (не нижче нуля). */
  saved: number;
}

interface GoalsArchiveListProps {
  rows: readonly ArchivedGoalRow[];
  showBalance: boolean;
  onRestore: (goal: GoalBudget) => void;
}

/**
 * Згорнутий рядок «Досягнуті цілі (N)» унизу секції. Архівні цілі не
 * рахуються в активних і не мають картки: назва, підсумок і «Повернути з
 * архіву».
 */
export function GoalsArchiveList({
  rows,
  showBalance,
  onRestore,
}: GoalsArchiveListProps) {
  const [open, setOpen] = useState(false);
  if (rows.length === 0) return null;
  return (
    <div className="border-t border-line">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="w-full flex items-center justify-between gap-3 py-3 text-left text-style-label text-muted min-h-[44px]"
      >
        <span>
          {t.archivedSection} ({rows.length})
        </span>
        <MorphChevron open={open} className="text-subtle" />
      </button>
      {open && (
        <ul className="pb-2">
          {rows.map(({ goal, saved }) => (
            <li
              key={goal.id}
              className="flex items-center justify-between gap-3 py-2"
            >
              <div className="min-w-0">
                <div className="text-style-label text-text truncate">
                  {goal.name}
                </div>
                <div className="text-style-caption text-subtle tabular-nums">
                  {showBalance ? (
                    <>
                      <Money amount={saved} /> /{" "}
                      <Money amount={goal.targetAmount} />
                    </>
                  ) : (
                    "••••"
                  )}
                </div>
              </div>
              <Button
                size="sm"
                variant="outline"
                className="shrink-0"
                onClick={() => onRestore(goal)}
              >
                {t.unarchive}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
