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
 * - «Завершити» робить усе, що й звичайний фініш, крім інтерактивного кроку
 *   самопочуття/болю: подія `fizruk_workout_finished`, момент (ADR-0096),
 *   автовідмітка Рутини, скидання таймера відпочинку старої сесії.
 * - «Викинути» іде через `deleteWorkoutWithUndo` (знімок до видалення, undo-тост)
 *   і шле `trackFizrukWorkoutDiscarded`. Якщо до «Повернути» вже стартувало
 *   нове тренування, старе вертається ЗАВЕРШЕНИМ (інваріант «одне активне»,
 *   канон §3), вказівник сесії не чіпається.
 * - Повторний виклик для того самого id (подвійний тап) ігнорується.
 */
import {
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactElement,
} from "react";
import {
  summarizeWorkoutForFinish,
  type Workout,
} from "@sergeant/fizruk-domain";
import { computeWorkoutSetCount } from "@sergeant/fizruk-domain/domain";
import { checkWorkoutClock } from "../lib/workoutClock";
import { useToast } from "@shared/hooks/useToast";
import { messages } from "@shared/i18n/uk";
import {
  ANALYTICS_EVENTS,
  trackEvent,
} from "../../../core/observability/analytics";
import { readSignalContext } from "../../../core/observability/valueSignalAttribution";
import { LongSessionDialog } from "../components/workouts/LongSessionDialog";
import { RestTimerContext } from "../context/RestTimerContext";
import { deleteWorkoutWithUndo } from "../lib/deleteWorkoutWithUndo";
import { restoreWorkoutDetached } from "../lib/restoreWorkoutDetached";
import {
  setPendingRetroEnd,
  peekPendingRetroEnd,
} from "../lib/pendingRetroEnd";
import { signalFinishedWorkoutForRoutine } from "../lib/routineAutoMarkSignal";
import {
  MAX_PLAUSIBLE_SESSION_MS,
  isImplausiblyLongSession,
} from "../lib/sessionDuration";
import { trackFizrukWorkoutDiscarded } from "../lib/workoutTelemetry";
import { recordWorkoutMoment } from "../lib/workoutMoments";

export type StaleWorkoutResolution = "finish" | "discard";

/** Вікно, у якому повторний виклик для того самого id вважається дублем тапу. */
const DUPLICATE_WINDOW_MS = 1500;

interface PendingLongFinish {
  workout: Workout;
  plannedEnd: string;
  onResolved: () => void;
}

export interface UseResolveActiveWorkoutOptions {
  endWorkout: (id: string) => Workout | null | undefined | unknown;
  deleteWorkout: (id: string) => void;
  /** Актуальний список: undo «Викинути» дивиться, чи вже є нове активне. */
  workouts: readonly Workout[];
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
  workouts,
}: UseResolveActiveWorkoutOptions): UseResolveActiveWorkoutResult {
  const toast = useToast();
  // Поза провайдером (юніт-тести) таймера просто немає.
  const restTimerCtx = useContext(RestTimerContext);
  const setRestTimer = restTimerCtx?.setRestTimer;
  const [pending, setPending] = useState<PendingLongFinish | null>(null);
  const workoutsRef = useRef(workouts);
  useEffect(() => {
    workoutsRef.current = workouts;
  });
  const lastResolved = useRef<{
    id: string;
    startedAt: string;
    at: number;
  } | null>(null);

  /** Усе, що робить звичайний фініш, крім кроку самопочуття/болю. */
  const finish = useCallback(
    (workout: Workout, onResolved: () => void, endIso?: string) => {
      if (!checkWorkoutClock(workout.id, toast, "finish")) {
        lastResolved.current = null;
        return;
      }
      if (endIso) setPendingRetroEnd(workout.id, endIso);
      const sum = summarizeWorkoutForFinish({
        ...workout,
        endedAt: peekPendingRetroEnd(workout.id),
      });
      const setCount = computeWorkoutSetCount(workout);
      trackEvent(ANALYTICS_EVENTS.FIZRUK_WORKOUT_FINISHED, {
        items: sum?.items ?? (workout.items || []).length,
        sets: setCount,
        has_sets: setCount > 0,
        duration_min: sum === null ? null : Math.round(sum.durationSec / 60),
        ...readSignalContext("fizruk"),
      });
      // До `endWorkout`: кеш ще тримає стан «до» (ADR-0096, момент).
      recordWorkoutMoment(workout.id, workout.startedAt);
      const ended = endWorkout(workout.id) as Workout | null | undefined;
      const endedIso =
        ended?.endedAt ??
        peekPendingRetroEnd(workout.id) ??
        // eslint-disable-next-line no-restricted-syntax -- UTC-anchored wall-clock instant для endedAt (не Kyiv-межа доби)
        new Date().toISOString();
      signalFinishedWorkoutForRoutine(ended ?? workout, endedIso);
      // Таймер відпочинку старої сесії не має цокати в новій.
      setRestTimer?.(null);
      onResolved();
    },
    [endWorkout, setRestTimer, toast],
  );

  const resolve = useCallback(
    (
      workout: Workout,
      resolution: StaleWorkoutResolution,
      onResolved: () => void,
    ) => {
      const now = Date.now();
      const last = lastResolved.current;
      if (
        last &&
        last.id === workout.id &&
        last.startedAt === workout.startedAt &&
        now - last.at < DUPLICATE_WINDOW_MS
      )
        return;
      lastResolved.current = {
        id: workout.id,
        startedAt: workout.startedAt,
        at: now,
      };
      if (resolution === "discard") {
        const discardedAt = new Date(now).toISOString();
        const deleted = deleteWorkoutWithUndo({
          toast,
          workout,
          deleteWorkout,
          restoreWorkout: (w) => {
            const otherActive = workoutsRef.current.some(
              (x) => x.id !== w.id && !x.endedAt,
            );
            if (!otherActive) {
              restoreWorkoutDetached(w, {
                discardedAt: now,
                onFinished: () =>
                  toast.info(
                    messages.fizruk.activeWorkoutConflict.restoredFinished,
                  ),
              });
              return;
            }
            // Нове вже активне: старе вертається завершеним (момент
            // викидання, не довше стелі правдоподібності).
            const cap = Date.parse(w.startedAt) + MAX_PLAUSIBLE_SESSION_MS;
            const endedAt = new Date(
              Math.min(Date.parse(discardedAt), cap),
            ).toISOString();
            restoreWorkoutDetached({ ...w, endedAt });
            toast.info(messages.fizruk.activeWorkoutConflict.restoredFinished);
          },
        });
        if (!deleted) {
          lastResolved.current = null;
          return;
        }
        trackFizrukWorkoutDiscarded();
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
      finish(workout, onResolved);
    },
    [deleteWorkout, finish, toast],
  );

  const cancelPending = () => {
    // Скасування діалогу дозволяє одразу повторити спробу.
    lastResolved.current = null;
    setPending(null);
  };

  // Поки людина уточнює тривалість, інший пристрій може змінити сесію.
  const active =
    pending &&
    workouts.find(
      (w) =>
        w.id === pending.workout.id &&
        !w.endedAt &&
        w.startedAt === pending.workout.startedAt,
    );
  if (pending && !active) setPending(null);
  const longSessionDialog =
    pending && active ? (
      <LongSessionDialog
        open
        startedAt={pending.workout.startedAt}
        plannedEndedAt={pending.plannedEnd}
        onConfirm={(endIso) => {
          const { onResolved } = pending;
          // `endWorkout` бере відкладений кінець замість «зараз».
          setPending(null);
          finish(active, onResolved, endIso);
        }}
        onKeepAsIs={() => {
          const { onResolved } = pending;
          setPending(null);
          finish(active, onResolved);
        }}
        onClose={cancelPending}
      />
    ) : null;

  return { resolve, longSessionDialog };
}
