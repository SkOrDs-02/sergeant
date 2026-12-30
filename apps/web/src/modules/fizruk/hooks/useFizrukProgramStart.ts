import { useCallback, useLayoutEffect, useRef } from "react";
import { currentExerciseMeasurePrefs } from "../lib/exerciseMeasurePrefsCache";
import {
  ACTIVE_WORKOUT_KEY,
  buildPlannedSets,
  lighterWeekSets,
  normalizeWorkoutProgramRef,
  programExercisePlan,
  measureToItemType,
  resolveExerciseMeasure,
  recoveryConflictsForExercise,
  type InjuryMark,
  type ProgramSessionPlan,
  type WorkoutProgramRef,
} from "@sergeant/fizruk-domain";
import type { Workout, WorkoutItem } from "@sergeant/fizruk-domain/domain";
import {
  findExerciseById,
  type InjurySiteId,
} from "@sergeant/fizruk-domain/data";
import { safeWriteLS } from "@shared/lib/storage/storage";
import { programStartWeightKg } from "../lib/programStartWeight";
import { trackFizrukWorkoutStarted } from "../lib/workoutTelemetry";
import { buildFizrukPath } from "../lib/fizrukRouter";

interface Exercise {
  id: string;
  name?: { uk?: string; en?: string };
  primaryGroup?: string;
  muscles?: { primary?: string[]; secondary?: string[] };
}

interface Session {
  exerciseIds?: readonly string[];
  progressionKg?: number;
  plan?: ProgramSessionPlan;
}

type RecoveryBy = Parameters<typeof recoveryConflictsForExercise>[1];

interface WorkoutsApi {
  workouts: readonly Workout[];
  createWorkout: (init?: { programRef?: WorkoutProgramRef }) => {
    id: string;
  };
  addItem: (workoutId: string, item: Partial<WorkoutItem>) => string;
}

/**
 * Factory hook for the "start today's program workout" button. Encodes
 * the progression + last-weight logic previously inlined in FizrukApp so
 * the main orchestrator doesn't need to know about `primaryGroup`,
 * `progressionKg`, or the `ACTIVE_WORKOUT_KEY` session handoff.
 *
 * AI-DANGER: старт програми проходить ту саму перевірку, що й старт
 * шаблону (`useWorkoutsOrchestrator.startWorkoutFromTemplate`): активна
 * позначка травми (ADR-0083) спершу питає підтвердження через `onRecoveryConflict`, і лише
 * потім іде конфлікт з активним тренуванням. `recoveryBy` / `injurySites`
 * обовʼязкові: без них домен мовчки вважає, що застережень немає.
 */
export function useFizrukProgramStart({
  workouts,
  createWorkout,
  addItem,
  exercises,
  navigate,
  onConflict,
  recoveryBy,
  injurySites,
  injuryMarks,
  onRecoveryConflict,
}: WorkoutsApi & {
  exercises: readonly Exercise[];
  navigate: (next: string) => void;
  onConflict?: ((start: () => void, id: string) => void) | undefined;
  /** `useRecovery().by` — карта втоми мʼязів. */
  recoveryBy: RecoveryBy;
  /** `useRecovery().injurySites` — активні позначки травми. */
  injurySites: ReadonlySet<InjurySiteId>;
  /** `useInjuries().all` — усі позначки, для режиму повернення після травми. */
  injuryMarks: readonly InjuryMark[];
  /** Показати підтвердження позначки болю; `start` — продовжити. */
  onRecoveryConflict: (start: () => void) => void;
}) {
  // Діалоги можуть пережити синхронізацію іншого пристрою.
  const latest = useRef({ workouts, recoveryBy, injurySites, injuryMarks });
  useLayoutEffect(() => {
    latest.current = { workouts, recoveryBy, injurySites, injuryMarks };
  }, [workouts, recoveryBy, injurySites, injuryMarks]);
  return useCallback(
    (
      session: Session | undefined | null,
      programRef?: WorkoutProgramRef | null,
      lighterWeek = false,
    ) => {
      if (!session) return;
      const exIds = session.exerciseIds || [];
      const picks = exIds
        .map((id) => exercises.find((e) => e.id === id))
        .filter((e): e is Exercise => Boolean(e));
      if (picks.length === 0) return;
      const start = () => {
        const progressionKg = session.progressionKg ?? 0;
        // Слот програми — у тренування (П-10): курсор рухає лише повноцінне
        // тренування з цією привʼязкою.
        // Невалідна пара (слот <0) не пишеться: сервер відхилив би рядок
        // тренування цілком (`invalid_program_ref`).
        const ref = programRef
          ? normalizeWorkoutProgramRef(programRef.programId, programRef.slot)
          : null;
        const w =
          ref && ref !== "invalid"
            ? createWorkout({ programRef: ref })
            : createWorkout();
        for (const ex of picks) {
          const catalogEx = findExerciseById(ex.id) ?? ex;
          // Тип виміру (спека fizruk-exercise-measure-type): памʼять людини →
          // дефолт каталогу (утримання й переноски на час, кардіо
          // дистанцією). План програми підлаштовується під тип, а не
          // навпаки: памʼять сильніша за план (Р-2).
          const measure = resolveExerciseMeasure(
            catalogEx,
            currentExerciseMeasurePrefs(),
          );
          const type = measureToItemType(measure);
          const isStrength = type === "strength";
          const plan = programExercisePlan(session, catalogEx, measure);
          const planSets = lighterWeek ? lighterWeekSets(plan.sets) : plan.sets;
          const suggestedWeight = isStrength
            ? programStartWeightKg(
                ex,
                latest.current.workouts,
                progressionKg,
                latest.current.injuryMarks,
                lighterWeek,
              )
            : 0;
          addItem(w.id, {
            exerciseId: ex.id,
            nameUk: ex?.name?.uk || ex?.name?.en || ex.id,
            primaryGroup: ex.primaryGroup || "",
            musclesPrimary: ex?.muscles?.primary || [],
            musclesSecondary: ex?.muscles?.secondary || [],
            measure,
            type,
            // План сесії (П-9, OD-32): лічильник одразу «0 з N». Утримання —
            // N рядків секунд, кардіо — один рядок (спека типу виміру,
            // зріз 4).
            // Рядки несуть значення плану з `done: false` (дефолт П-Фз3-5
            // (А) від 2026-11-19, спека fizruk-set-done-flag-and-set-type):
            // «0 з N» лишається, ✓ зараховує рядок як є. Кардіо — один
            // порожній рядок, як і раніше.
            sets: buildPlannedSets(
              isStrength || plan.kind === "time" ? planSets : 1,
              suggestedWeight,
              plan.kind === "time"
                ? { durationSec: plan.secMin }
                : isStrength
                  ? { reps: plan.repsMin }
                  : undefined,
            ),
            durationSec: 0,
            ...(type === "distance" ? { distanceM: 0 } : {}),
          });
        }
        safeWriteLS(ACTIVE_WORKOUT_KEY, w.id);
        trackFizrukWorkoutStarted(w.id, "template");
        navigate(buildFizrukPath("workout", w.id));
      };
      const proceed = (
        confirmed: ReadonlySet<InjurySiteId>,
        resolvedId: string | null,
      ): void => {
        const current = latest.current;
        const blocked = new Set<InjurySiteId>();
        for (const ex of picks) {
          const { injury } = recoveryConflictsForExercise(
            ex,
            current.recoveryBy,
            current.injurySites,
          );
          for (const site of [...injury.viaMuscles, ...injury.viaZones])
            blocked.add(site);
        }
        if ([...blocked].some((site) => !confirmed.has(site))) {
          onRecoveryConflict(() => proceed(blocked, resolvedId));
          return;
        }
        // Після завершення попередньої сесії React може ще показувати її.
        // Виняток діє лише для цього id, а не для іншого активного запису.
        const active = current.workouts.find(
          (w) => !w.endedAt && w.id !== resolvedId,
        );
        if (active && onConflict) {
          onConflict(() => proceed(blocked, active.id), active.id);
          return;
        }
        start();
      };
      proceed(new Set(), null);
    },
    [
      createWorkout,
      addItem,
      exercises,
      navigate,
      onConflict,
      onRecoveryConflict,
    ],
  );
}
