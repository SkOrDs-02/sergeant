/**
 * Status: Active
 * Навігація та діалог першої звички з Огляду або зовнішньої швидкої дії.
 */

import type { Dispatch, SetStateAction } from "react";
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
  onCloseQuickAddHabit: () => void;
}

export function RoutineActions({
  mainTab,
  setMainTab,
  routine,
  setRoutine,
  quickAddHabitOpen,
  quickAddFocusTick,
  onCloseQuickAddHabit,
}: RoutineActionsProps) {
  return (
    <>
      <RoutineBottomNav mainTab={mainTab} onSelectTab={setMainTab} />
      <HabitQuickCreateDialog
        open={quickAddHabitOpen}
        routine={routine}
        setRoutine={setRoutine}
        onClose={onCloseQuickAddHabit}
        focusTick={quickAddFocusTick}
      />
    </>
  );
}
