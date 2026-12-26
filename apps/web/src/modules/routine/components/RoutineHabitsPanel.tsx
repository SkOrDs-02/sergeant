/**
 * Last validated: 2026-08-03
 * Status: Active
 *
 * Вкладка «Звички» модуля Рутина — керування списком звичок.
 *
 * AI-CONTEXT: до 2026-08-03 цей екран жив у Налаштуваннях
 * (`core/settings/RoutineSection` → підгрупа «Звички») і дублював модуль:
 * ті самі редагувати / деталі / видалити, лише через інший вхід. Але дві
 * речі існували ТІЛЬКИ там — порядок звичок (= порядок у календарі) і
 * архів (архівувати / відновити / видалити назавжди), — тож видалити блок
 * без переносу означало б тихо втратити функціонал.
 *
 * Тому блок переїхав сюди: керування звичками тепер має один дім, усередині
 * модуля, поруч із календарем і статистикою. У Налаштуваннях лишились суто
 * налаштування — календарні тумблери, теги й категорії.
 */
import { useState, type Dispatch, type SetStateAction } from "react";
import { ConfirmDialog } from "@shared/components/ui/ConfirmDialog";
import { messages } from "@shared/i18n/uk";
import { habitActionWarning } from "../lib/habitActionWarning";
import { fillName } from "../lib/fillName";
import { useToast } from "@shared/hooks/useToast";
import { showUndoToast } from "@shared/lib/ui/undoToast";
import {
  deleteHabit,
  loadRoutineState,
  restoreHabit,
  snapshotHabit,
} from "../lib/routineStorage";
import type { PendingHabitDeletion, RoutineState } from "../lib/types";
import { ActiveHabitsSection } from "./habits/ActiveHabitsSection";
import { HABITS_FOCUS_FALLBACK } from "./habits/focusFallback";
import { focusFallbackTarget } from "@shared/lib/ui/focusFallback";
import { ArchivedHabitsSection } from "./habits/ArchivedHabitsSection";
import { HabitDetailSheet } from "./HabitDetailSheet";
import { HabitQuickCreateDialog } from "./HabitQuickCreateDialog";
import { FORM_DRAFT_IDS, peekFormDraft } from "@shared/lib/storage/formDrafts";

const COPY = messages.routine.habitsTab;

export interface RoutineHabitsPanelProps {
  routine: RoutineState;
  setRoutine: Dispatch<SetStateAction<RoutineState>>;
  hidden?: boolean;
}

const habitsFocusFallback = focusFallbackTarget(HABITS_FOCUS_FALLBACK);

export function RoutineHabitsPanel({
  routine,
  setRoutine,
  hidden,
}: RoutineHabitsPanelProps) {
  const toast = useToast();
  // Недописана нова звичка переживає замок застосунку (sec-13): діалог
  // відкривається з чернеткою, яку лишив `HabitQuickCreateDialog`.
  const [creatingHabit, setCreatingHabit] = useState(
    () => peekFormDraft(FORM_DRAFT_IDS.routineHabit) !== null,
  );
  const [createFocusTick, setCreateFocusTick] = useState(0);
  const [detailHabitId, setDetailHabitId] = useState<string | null>(null);
  const [deleteHabitPending, setDeleteHabitPending] =
    useState<PendingHabitDeletion | null>(null);

  return (
    <div
      role="tabpanel"
      id="routine-panel-habits"
      aria-labelledby="routine-tab-habits"
      hidden={hidden}
      className="space-y-7"
    >
      <ActiveHabitsSection
        routine={routine}
        setRoutine={setRoutine}
        onOpenDetails={(id) => setDetailHabitId(id)}
        onCreateHabit={() => {
          setCreatingHabit(true);
          setCreateFocusTick((t) => t + 1);
        }}
      />

      <ArchivedHabitsSection
        routine={routine}
        setRoutine={setRoutine}
        onRequestDelete={(pending) => setDeleteHabitPending(pending)}
      />

      <HabitQuickCreateDialog
        open={creatingHabit}
        routine={routine}
        setRoutine={setRoutine}
        onClose={() => setCreatingHabit(false)}
        focusTick={createFocusTick}
        returnFocusFallback={habitsFocusFallback}
      />

      <ConfirmDialog
        open={!!deleteHabitPending}
        title={fillName(
          COPY.deleteArchivedTitle,
          deleteHabitPending?.name ?? "",
        )}
        description={COPY.deleteArchivedDescription}
        confirmLabel={messages.actions.delete}
        onConfirm={() => {
          if (deleteHabitPending) {
            const pending = deleteHabitPending;
            // Знімок і видалення беремо з живого сховища в обробнику, а не
            // всередині updater-а `setRoutine`: updater React може відкласти
            // (подія `ROUTINE_EVENT` під час діалогу), і `snapshot` читався б
            // порожнім — тост «Повернути» не зʼявлявся (ревʼю 2026-11-29, P7).
            // Updater також не має писати в сховище (побічний ефект у render).
            const base = loadRoutineState();
            const warning = habitActionWarning(base, pending);
            if (warning) {
              setDeleteHabitPending(null);
              toast.warning(warning);
              return;
            }
            const snapshot = snapshotHabit(base, pending.id);
            setRoutine(deleteHabit(base, pending.id));
            if (snapshot) {
              showUndoToast(toast, {
                msg: fillName(COPY.deleted, pending.name),
                onUndo: () =>
                  setRoutine(restoreHabit(loadRoutineState(), snapshot)),
              });
            }
          }
          setDeleteHabitPending(null);
        }}
        onCancel={() => setDeleteHabitPending(null)}
        returnFocusFallback={habitsFocusFallback}
      />

      {detailHabitId && (
        <HabitDetailSheet
          habitId={detailHabitId}
          routine={routine}
          setRoutine={setRoutine}
          onClose={() => setDetailHabitId(null)}
          returnFocusFallback={habitsFocusFallback}
        />
      )}
    </div>
  );
}
