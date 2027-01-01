/**
 * Last validated: 2026-05-14
 * Status: Active
 */
import type { Dispatch, SetStateAction } from "react";
import { messages } from "@shared/i18n/uk";
import { useToast } from "@shared/hooks/useToast";
import { showUndoToast } from "@shared/lib/ui/undoToast";
import {
  focusFallbackTarget,
  focusNeighborRow,
  focusRowProps,
  focusRowTargetProps,
} from "@shared/lib/ui/focusFallback";
import { SectionHeading } from "@shared/components/ui/SectionHeading";
import { Button } from "@shared/components/ui/Button";
import { Card } from "@shared/components/ui/Card";
import { loadRoutineState, setHabitArchived } from "../../lib/routineStorage";
import { fillName } from "../../lib/fillName";
import { habitActionWarning } from "../../lib/habitActionWarning";
import type {
  Habit,
  PendingHabitDeletion,
  RoutineState,
} from "../../lib/types";
import { HABITS_FOCUS_FALLBACK } from "./focusFallback";

const COPY = messages.routine.habitsTab;

export interface ArchivedHabitsSectionProps {
  routine: RoutineState;
  setRoutine: Dispatch<SetStateAction<RoutineState>>;
  onRequestDelete: (pending: PendingHabitDeletion) => void;
}

export function ArchivedHabitsSection({
  routine,
  setRoutine,
  onRequestDelete,
}: ArchivedHabitsSectionProps) {
  const toast = useToast();
  const archived = routine.habits.filter((h) => h.archived);
  if (archived.length === 0) return null;

  const restore = (habit: Habit, button: HTMLElement) => {
    const base = loadRoutineState();
    const warning = habitActionWarning(base, habit);
    if (warning) {
      toast.warning(warning);
      return;
    }
    // До зміни стану: рядок зникне разом із кнопкою, на якій стоїть фокус.
    if (archived.length > 1) focusNeighborRow(button);
    else
      focusFallbackTarget(HABITS_FOCUS_FALLBACK)()?.focus({
        preventScroll: true,
      });
    setRoutine(setHabitArchived(base, habit.id, false));
    showUndoToast(toast, {
      msg: fillName(COPY.restored, habit.name),
      onUndo: () =>
        setRoutine(setHabitArchived(loadRoutineState(), habit.id, true)),
    });
  };

  return (
    <Card as="section" padding="md" className="space-y-2">
      <SectionHeading as="h2" size="lg">
        Архів
      </SectionHeading>
      <p className="text-style-body text-subtle">
        Не показуються в календарі; відмітки збережені.
      </p>
      <ul className="space-y-2">
        {archived.map((h) => (
          <li
            key={h.id}
            {...focusRowProps}
            className="flex flex-col gap-2 border-b border-line/40 pb-3 last:border-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
          >
            <span className="flex items-center gap-1.5 text-style-label-lg font-semibold text-text">
              <span className="min-w-0 [overflow-wrap:anywhere]">{h.name}</span>
            </span>
            <div className="flex flex-wrap gap-1.5">
              <Button
                tone="neutral"
                type="button"
                variant="outline"
                size="sm"
                className="h-9! px-3! text-style-label"
                aria-label={`${COPY.restoreAction}: ${h.name}`}
                {...focusRowTargetProps}
                onClick={(e) => restore(h, e.currentTarget)}
              >
                {COPY.restoreAction}
              </Button>
              <Button
                type="button"
                variant="soft"
                tone="danger"
                size="sm"
                className="h-9! px-3! text-style-label"
                aria-label={`${messages.actions.delete}: ${h.name}`}
                onClick={() =>
                  onRequestDelete({ id: h.id, name: h.name, archived: true })
                }
              >
                {messages.actions.delete}
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}
