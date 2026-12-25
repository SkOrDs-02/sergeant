/**
 * Routine bottom actions: tab nav + the quick-add habit dialog.
 *
 * Split out of `RoutineApp.tsx` as part of the Phase 2 decomposition
 * (initiative 0001). The bottom nav and the bottom-sheet dialog form
 * a tight visual cluster — both anchor to the bottom of the viewport.
 * The «+» sits in the nav itself (`NavAction`) and opens the dialog.
 */

import type { Dispatch, SetStateAction } from "react";
import { NavActionLayout, NavAddButton } from "@shared/components/ui/NavAction";
import { HabitQuickCreateDialog } from "./components/HabitQuickCreateDialog";
import { RoutineBottomNav } from "./components/RoutineBottomNav";
import type { RoutineMainTab } from "./context/RoutineCalendarContext";
import type { RoutineState } from "./lib/types";

export interface RoutineActionsProps {
  mainTab: RoutineMainTab;
  setMainTab: Dispatch<SetStateAction<RoutineMainTab>>;
  routine: RoutineState;
  setRoutine: Dispatch<SetStateAction<RoutineState>>;
  quickAddHabitOpen: boolean;
  quickAddFocusTick: number;
  onOpenQuickAddHabit: () => void;
  onCloseQuickAddHabit: () => void;
}

export function RoutineActions({
  mainTab,
  setMainTab,
  routine,
  setRoutine,
  quickAddHabitOpen,
  quickAddFocusTick,
  onOpenQuickAddHabit,
  onCloseQuickAddHabit,
}: RoutineActionsProps) {
  return (
    <NavActionLayout>
      <RoutineBottomNav mainTab={mainTab} onSelectTab={setMainTab} />
      <NavAddButton onClick={onOpenQuickAddHabit} />
      <HabitQuickCreateDialog
        open={quickAddHabitOpen}
        routine={routine}
        setRoutine={setRoutine}
        onClose={onCloseQuickAddHabit}
        focusTick={quickAddFocusTick}
      />
    </NavActionLayout>
  );
}
