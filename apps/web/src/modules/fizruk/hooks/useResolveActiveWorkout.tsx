/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Спільний шлях «Завершити старе й почати нове» / «Викинути старе й почати
 * нове» (діалог «уже є активне тренування»). Раніше три копії
 * (`FizrukApp`, `Dashboard`, `useWorkoutsOrchestrator`) кликали голі
 * `endWorkout` / `deleteWorkout`: забуте вчорашнє тренування закривалось
 * «зараз» як 20-годинне (мимо data-37), а «Викинути» видаляло без undo.
 *
 * - «Завершити» проходить ту саму перевірку задовгої сесії, що й кнопка
 *   «Завершити» в сесії: довша за `MAX_PLAUSIBLE_SESSION_MS` -> `LongSessionDialog`
 *   (виправити кінець або свідомо лишити); продовження («почати нове») чекає
 *   рішення людини, «Закрити» в діалозі скасовує і старт теж.
 * - «Викинути» іде через `deleteWorkoutWithUndo` (знімок до видалення, undo-тост).
 */
import { useCallback, useState, type ReactElement } from "react";
import type { Workout } from "@sergeant/fizruk-domain";
import { useToast } from "@shared/hooks/useToast";
import { LongSessionDialog } from "../components/workouts/LongSessionDialog";
import { deleteWorkoutWithUndo } from "../lib/deleteWorkoutWithUndo";
import { restoreWorkoutDetached } from "../lib/restoreWorkoutDetached";
import {
  setPendingRetroEnd,
  peekPendingRetroEnd,
} from "../lib/pendingRetroEnd";
import { isImplausiblyLongSession } from "../lib/sessionDuration";

export type StaleWorkoutResolution = "finish" | "discard";

interface PendingLongFinish {
  workout: Workout;
  plannedEnd: string;
  onResolved: () => void;
}

export interface UseResolveActiveWorkoutOptions {
  endWorkout: (id: string) => unknown;
  deleteWorkout: (id: string) => void;
}

export interface UseResolveActiveWorkoutResult {
  /**
   * Закриває `workout` (завершує або викидає) і після цього кличе
   * `onResolved`. Для задовгої сесії `onResolved` чекає на рішення в діалозі.
   */
  resolve: (
    workout: Workout,
    resolution: StaleWorkoutResolution,
    onResolved: () => void,
  ) => void;
  /** Діалог задовгої сесії; рендерити поруч із діалогом конфлікту. */
  longSessionDialog: ReactElement | null;
}

export function useResolveActiveWorkout({
  endWorkout,
  deleteWorkout,
}: UseResolveActiveWorkoutOptions): UseResolveActiveWorkoutResult {
  const toast = useToast();
  const [pending, setPending] = useState<PendingLongFinish | null>(null);

  const resolve = useCallback(
    (
      workout: Workout,
      resolution: StaleWorkoutResolution,
      onResolved: () => void,
    ) => {
      if (resolution === "discard") {
        deleteWorkoutWithUndo({
          toast,
          workout,
          deleteWorkout,
          restoreWorkout: restoreWorkoutDetached,
        });
        onResolved();
        return;
      }
      const plannedEnd =
        peekPendingRetroEnd(workout.id) ??
        // eslint-disable-next-line no-restricted-syntax -- UTC-anchored wall-clock instant для endedAt (не Kyiv-межа доби)
        new Date().toISOString();
      if (isImplausiblyLongSession(workout.startedAt, plannedEnd)) {
        setPending({ workout, plannedEnd, onResolved });
        return;
      }
      endWorkout(workout.id);
      onResolved();
    },
    [deleteWorkout, endWorkout, toast],
  );

  const longSessionDialog = pending ? (
    <LongSessionDialog
      open
      startedAt={pending.workout.startedAt}
      plannedEndedAt={pending.plannedEnd}
      onConfirm={(endIso) => {
        const { workout, onResolved } = pending;
        // `endWorkout` бере відкладений кінець замість «зараз».
        setPendingRetroEnd(workout.id, endIso);
        setPending(null);
        endWorkout(workout.id);
        onResolved();
      }}
      onKeepAsIs={() => {
        const { workout, onResolved } = pending;
        setPending(null);
        endWorkout(workout.id);
        onResolved();
      }}
      onClose={() => setPending(null)}
    />
  ) : null;

  return { resolve, longSessionDialog };
}
