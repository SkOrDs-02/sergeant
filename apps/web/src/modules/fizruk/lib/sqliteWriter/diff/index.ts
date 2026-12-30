/**
 * Pure-function diff between two Fizruk LS-state snapshots, producing
 * the list of operations the dual-write layer must mirror to local
 * SQLite.
 *
 * Stage 4 PR #028 of `https://github.com/Skords-01/Sergeant/blob/d068c73a2f21881d5c1305544fe99f3ea8be81f4/docs/90-work/planning/archive/storage-roadmap.md`. The
 * orchestrator in `./index.ts` calls this on every successful
 * localStorage write. Stage 8 PR #056f dropped the
 * `feature.fizruk.sqlite_v2.dual_write` gate — the SQLite mirror is
 * now unconditional whenever a dual-write context is registered.
 *
 * Seven entity classes are tracked:
 *
 *   1. **Workouts** — `Workout[]` persisted under
 *      `WORKOUTS_STORAGE_KEY`. Each workout contains nested
 *      `items: WorkoutItem[]` and each item contains nested
 *      `sets: WorkoutSet[]`. The diff flattens the tree into per-row
 *      ops for `fizruk_workouts`, `fizruk_workout_items`, and
 *      `fizruk_workout_sets`.
 *
 *   2. **Custom exercises** — `ExerciseDef[]` persisted under
 *      `CUSTOM_EXERCISES_KEY`. Stored as JSON blob per row in
 *      `fizruk_custom_exercises`.
 *
 *   3. **Measurements** — `MeasurementEntry[]` persisted under
 *      `MEASUREMENTS_STORAGE_KEY`. One row per measurement session in
 *      `fizruk_measurements`.
 *
 *   4. **Daily log** — `DailyLogEntry[]` persisted under
 *      `STORAGE_KEYS.FIZRUK_DAILY_LOG`. One row per entry in
 *      `fizruk_daily_log`. Stage 12 / PR #070f-dualwrite.
 *
 *   5. **Monthly plan** — singleton state persisted under
 *      `MONTHLY_PLAN_STORAGE_KEY`. The whole document is serialized
 *      to JSON (`data_json`). Stage 12 / PR #070f-dualwrite.
 *
 *   6. **Workout templates** — `WorkoutTemplate[]` persisted under
 *      `STORAGE_KEYS.FIZRUK_TEMPLATES`. One row per template in
 *      `fizruk_workout_templates`. Stage 12 / PR #070f-dualwrite.
 *
 *   7. **Injury marks** — the "не можна" model (ADR-0083). One row per
 *      mark in `fizruk_injuries`. Unlike the six above there is no
 *      localStorage origin: injuries were born SQLite-only, so this class
 *      has no LS key to mirror from.
 *
 *   8. **Programs** - singleton `fizruk_programs` row with the active
 *      program id (data-39). Раніше id жив лише у localStorage і не їхав у sync.
 */

import { diffCustomActivitiesOps } from "./customActivities";
import { diffCustomExercisesOps } from "./customExercises";
import { diffDailyLogOps } from "./dailyLog";
import { diffExerciseAliasesOps } from "./exerciseAliases";
import { diffExerciseNotesOps } from "./exerciseNotes";
import { diffExercisePrefsOps } from "./exercisePrefs";
import { diffInjuriesOps } from "./injuries";
import { diffMeasurementsOps } from "./measurements";
import { diffMonthlyPlanOps } from "./monthlyPlan";
import { diffProgramsOps } from "./programs";
import { diffWorkoutTemplatesOps } from "./workoutTemplates";
import { diffWorkoutsOps } from "./workouts";

import type {
  CustomActivityDeleteOp,
  CustomActivityUpsertOp,
  FizrukCustomActivitySnapshot,
} from "./customActivities";
import type {
  CustomExerciseDeleteOp,
  CustomExerciseUpsertOp,
  FizrukCustomExerciseSnapshot,
} from "./customExercises";
import type {
  DailyLogDeleteOp,
  DailyLogUpsertOp,
  FizrukDailyLogSnapshot,
} from "./dailyLog";
import type {
  ExerciseAliasDeleteOp,
  ExerciseAliasUpsertOp,
  FizrukExerciseAliasSnapshot,
} from "./exerciseAliases";
import type {
  ExerciseNoteDeleteOp,
  ExerciseNoteUpsertOp,
  FizrukExerciseNoteSnapshot,
} from "./exerciseNotes";
import type {
  ExercisePrefDeleteOp,
  ExercisePrefUpsertOp,
  FizrukExercisePrefSnapshot,
} from "./exercisePrefs";
import type {
  FizrukInjurySnapshot,
  InjuryDeleteOp,
  InjuryUpsertOp,
} from "./injuries";
import type {
  FizrukMeasurementSnapshot,
  MeasurementDeleteOp,
  MeasurementUpsertOp,
} from "./measurements";
import type {
  FizrukMonthlyPlanSnapshot,
  MonthlyPlanSetOp,
} from "./monthlyPlan";
import type { FizrukProgramsSnapshot, ProgramsSetOp } from "./programs";
import type {
  FizrukWorkoutTemplateSnapshot,
  WorkoutTemplateDeleteOp,
  WorkoutTemplateUpsertOp,
} from "./workoutTemplates";
import type {
  FizrukItemSnapshot,
  FizrukSetSnapshot,
  FizrukWorkoutSnapshot,
  WorkoutDeleteOp,
  WorkoutUpsertOp,
} from "./workouts";

// Public re-exports ------------------------------------------------------
// Preserves the historical surface of `from "./sqliteWriter/diff"`.

export type {
  CustomActivityDeleteOp,
  CustomActivityUpsertOp,
  CustomExerciseDeleteOp,
  CustomExerciseUpsertOp,
  DailyLogDeleteOp,
  DailyLogUpsertOp,
  ExerciseAliasDeleteOp,
  ExerciseAliasUpsertOp,
  ExerciseNoteDeleteOp,
  ExerciseNoteUpsertOp,
  ExercisePrefDeleteOp,
  ExercisePrefUpsertOp,
  FizrukCustomActivitySnapshot,
  FizrukExerciseAliasSnapshot,
  FizrukExerciseNoteSnapshot,
  FizrukExercisePrefSnapshot,
  FizrukCustomExerciseSnapshot,
  FizrukDailyLogSnapshot,
  FizrukInjurySnapshot,
  FizrukItemSnapshot,
  FizrukMeasurementSnapshot,
  FizrukMonthlyPlanSnapshot,
  FizrukProgramsSnapshot,
  FizrukSetSnapshot,
  FizrukWorkoutSnapshot,
  FizrukWorkoutTemplateSnapshot,
  InjuryDeleteOp,
  InjuryUpsertOp,
  MeasurementDeleteOp,
  MeasurementUpsertOp,
  MonthlyPlanSetOp,
  ProgramsSetOp,
  WorkoutDeleteOp,
  WorkoutTemplateDeleteOp,
  WorkoutTemplateUpsertOp,
  WorkoutUpsertOp,
};

export type FizrukDualWriteOp =
  | WorkoutUpsertOp
  | WorkoutDeleteOp
  | CustomExerciseUpsertOp
  | CustomExerciseDeleteOp
  | CustomActivityUpsertOp
  | CustomActivityDeleteOp
  | MeasurementUpsertOp
  | MeasurementDeleteOp
  | DailyLogUpsertOp
  | DailyLogDeleteOp
  | MonthlyPlanSetOp
  | ProgramsSetOp
  | WorkoutTemplateUpsertOp
  | WorkoutTemplateDeleteOp
  | InjuryUpsertOp
  | InjuryDeleteOp
  | ExercisePrefUpsertOp
  | ExercisePrefDeleteOp
  | ExerciseAliasUpsertOp
  | ExerciseAliasDeleteOp
  | ExerciseNoteUpsertOp
  | ExerciseNoteDeleteOp;

// -----------------------------------------------------------------------
// State shape
// -----------------------------------------------------------------------

export interface FizrukDualWriteState {
  readonly workouts: readonly FizrukWorkoutSnapshot[];
  readonly customExercises: readonly FizrukCustomExerciseSnapshot[];
  readonly measurements: readonly FizrukMeasurementSnapshot[];
  /**
   * Daily-log entries keyed by `id`. Stage 12 / PR #070f-dualwrite.
   */
  readonly dailyLog: readonly FizrukDailyLogSnapshot[];
  /**
   * Monthly-plan singleton. `null` means «no row in
   * `fizruk_monthly_plan` yet». Stage 12 / PR #070f-dualwrite.
   */
  readonly monthlyPlan: FizrukMonthlyPlanSnapshot | null;
  /**
   * Workout-template entries keyed by `id`. Stage 12 / PR #070f-dualwrite.
   */
  readonly workoutTemplates: readonly FizrukWorkoutTemplateSnapshot[];
  /**
   * Injury marks — the "не можна" model (ADR-0083). One row per mark in
   * `fizruk_injuries`; `clearedAt === null` means the zone is still blocked.
   */
  readonly injuries: readonly FizrukInjurySnapshot[];
  /**
   * Свої заняття для короткого запису. Опційне: стани, зібрані вручну в
   * старих тестах, поля не несуть - трактується як порожній список (той
   * самий контракт, що `pantryEvents` у nutrition-диффі).
   */
  readonly customActivities?: readonly FizrukCustomActivitySnapshot[];
  /**
   * Singleton `fizruk_programs` - id активної тренувальної програми. Опційне
   * з тієї ж причини, що й `customActivities`: вручну зібрані стани у старих
   * тестах поля не несуть; `null`/відсутнє = «рядка ще немає».
   */
  readonly programs?: FizrukProgramsSnapshot | null;
  /**
   * Памʼять типу виміру вправи (`fizruk_exercise_prefs`, міграція 173):
   * рядок на вправу. Опційне з тієї ж причини, що й `customActivities`.
   */
  readonly exercisePrefs?: readonly FizrukExercisePrefSnapshot[];
  /**
   * Памʼять зіставлень назв вправ (`fizruk_exercise_aliases`, міграція 185):
   * рядок на нормалізовану назву. Опційне з тієї ж причини.
   */
  readonly exerciseAliases?: readonly FizrukExerciseAliasSnapshot[];
  /** Нотатки до вправ (`fizruk_exercise_notes`, міграція 192). */
  readonly exerciseNotes?: readonly FizrukExerciseNoteSnapshot[];
}

// -----------------------------------------------------------------------
// Orchestrator
// -----------------------------------------------------------------------

/**
 * Compute the dual-write operation list for the transition `prev → next`.
 *
 * Stable iteration order:
 *   1. workout-upsert / workout-delete (by id asc)
 *   2. custom-exercise-upsert / custom-exercise-delete (by id asc)
 *   3. measurement-upsert / measurement-delete (by id asc)
 *   4. daily-log-upsert / daily-log-delete (by id asc)
 *   5. monthly-plan-set (at most one)
 *   6. workout-template-upsert / workout-template-delete (by id asc)
 *   7. injury-upsert / injury-delete (by id asc)
 *   8. programs-set (at most one)
 */
export function diffFizrukDualWriteOps(
  prev: FizrukDualWriteState,
  next: FizrukDualWriteState,
): FizrukDualWriteOp[] {
  return [
    ...diffWorkoutsOps(prev.workouts, next.workouts),
    ...diffCustomExercisesOps(prev.customExercises, next.customExercises),
    ...diffCustomActivitiesOps(prev.customActivities, next.customActivities),
    ...diffMeasurementsOps(prev.measurements, next.measurements),
    ...diffDailyLogOps(prev.dailyLog, next.dailyLog),
    ...diffMonthlyPlanOps(prev.monthlyPlan, next.monthlyPlan),
    ...diffWorkoutTemplatesOps(prev.workoutTemplates, next.workoutTemplates),
    ...diffInjuriesOps(prev.injuries, next.injuries),
    ...diffProgramsOps(prev.programs, next.programs),
    ...diffExercisePrefsOps(prev.exercisePrefs, next.exercisePrefs),
    ...diffExerciseAliasesOps(prev.exerciseAliases, next.exerciseAliases),
    ...diffExerciseNotesOps(prev.exerciseNotes, next.exerciseNotes),
  ];
}
