import { useSyncExternalStore } from "react";
import {
  isApplyingInjuries,
  subscribeInjuryPull,
} from "../../../../core/syncEngine/injuryPullState";
import { ConfirmDialog } from "@shared/components/ui/ConfirmDialog";
import { Modal } from "@shared/components/ui/Modal";
import { Button } from "@shared/components/ui/Button";
import { messages } from "@shared/i18n/uk";
import { PAIN_START_COPY } from "../../lib/painStartCopy";

export interface WorkoutsConfirmDialogsProps {
  /** Open flag for the "delete catalog exercise" confirm. */
  deleteExerciseConfirm: boolean;
  onDeleteExerciseConfirm: () => void;
  onDeleteExerciseCancel: () => void;

  riskyStartOpen: boolean;
  onRiskyStartConfirm: () => void;
  onRiskyStartCancel: () => void;
  activeWorkoutConflictOpen: boolean;
  onFinishActiveAndContinue: () => void;
  onDiscardActiveAndContinue: () => void;
  onCancelActiveConflict: () => void;
}

/**
 * Bottom-of-page confirmation dialogs for the Workouts page. The
 * "Delete active workout" `ConfirmDialog` was removed in favour of
 * the unified soft-delete flow (`onDeleteWorkout` in
 * `WorkoutJournalSection`) that calls `deleteWorkout` immediately
 * and surfaces a 5 s undo toast via `showUndoToast`. Per the
 * unified-undo policy, only non-reversible flows (e.g. exercise
 * removal that detaches the catalog entry) keep an explicit
 * confirmation step.
 */
export function WorkoutsConfirmDialogs({
  deleteExerciseConfirm,
  onDeleteExerciseConfirm,
  onDeleteExerciseCancel,
  riskyStartOpen,
  onRiskyStartConfirm,
  onRiskyStartCancel,
  activeWorkoutConflictOpen,
  onFinishActiveAndContinue,
  onDiscardActiveAndContinue,
  onCancelActiveConflict,
}: WorkoutsConfirmDialogsProps) {
  const applying = useSyncExternalStore(
    subscribeInjuryPull,
    isApplyingInjuries,
    isApplyingInjuries,
  );
  const conflictCopy = messages.fizruk.activeWorkoutConflict;
  return (
    <>
      <ConfirmDialog
        open={deleteExerciseConfirm}
        title="Видалити вправу?"
        description="Вправу буде видалено з каталогу. Записи в тренуваннях залишаться."
        confirmLabel="Видалити"
        onConfirm={onDeleteExerciseConfirm}
        onCancel={onDeleteExerciseCancel}
      />

      <ConfirmDialog
        open={riskyStartOpen}
        title={PAIN_START_COPY.title}
        description={PAIN_START_COPY.description}
        confirmLabel={PAIN_START_COPY.confirmLabel}
        cancelLabel={PAIN_START_COPY.cancelLabel}
        danger={false}
        onConfirm={onRiskyStartConfirm}
        onCancel={onRiskyStartCancel}
      />

      <Modal
        open={activeWorkoutConflictOpen}
        onClose={onCancelActiveConflict}
        title={conflictCopy.title}
        description={conflictCopy.description}
        size="sm"
        footer={
          <div className="flex flex-col gap-2">
            <Button
              variant="solid"
              tone="neutral"

              className="w-full h-12"
              disabled={applying}
              onClick={onFinishActiveAndContinue}
            >
              {conflictCopy.finish}
            </Button>
            <Button
              variant="solid"
              tone="danger"
              className="w-full h-12"
              disabled={applying}
              onClick={onDiscardActiveAndContinue}
            >
              {conflictCopy.discard}
            </Button>
            <Button
              variant="outline"
              className="w-full h-12"
              onClick={onCancelActiveConflict}
            >
              {messages.actions.cancel}
            </Button>
          </div>
        }
      />
    </>
  );
}
