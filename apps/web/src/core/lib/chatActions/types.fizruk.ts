/**
 * Fizruk-доменні chat-action payload-и + Workout/WorkoutItem/WorkoutSet.
 * Виокремлено з `types.ts` (initiative 0001 Phase 2). Імпортуються
 * через barrel `./types` без зміни шляхів у consumer-ах.
 */

// ─── Action payload-и ──────────────────────────────────────────────────────

export interface PlanWorkoutAction {
  name: "plan_workout";
  input: {
    date?: string;
    time?: string;
    note?: string;
    exercises?: Array<{
      name: string;
      sets?: number | string;
      reps?: number | string;
      weight?: number | string;
      /** Секунд у підході плану: ставить тип «на час», у рядки не пишеться. */
      seconds?: number | string;
    }>;
  };
}

export interface LogSetAction {
  name: "log_set";
  input: {
    exercise_name: string;
    weight_kg?: number | string;
    /** Хоч одне з `reps` / `duration_sec` / `distance_m` (перевіряє виконавець). */
    reps?: number | string;
    /** Секунди одного підходу (утримання, переноска). */
    duration_sec?: number | string;
    /** Метри одного підходу (біг, сани). */
    distance_m?: number | string;
    sets?: number | string;
  };
}

export interface StartWorkoutAction {
  name: "start_workout";
  input: {
    note?: string;
    date?: string;
    time?: string;
    /** Шаблон з `list_fizruk_items`: тоді тренування стартує зараз із його вправ. */
    template_id?: string;
    /** `true`: стартувати день активної програми (курсор програми). */
    program_day?: boolean;
  };
}

export interface LogWorkoutAction {
  name: "log_workout";
  input: {
    date?: string;
    time?: string;
    duration_min?: number | string;
    note?: string;
    exercises?: Array<{
      name: string;
      sets?: number | string;
      reps?: number | string;
      weight_kg?: number | string;
      duration_sec?: number | string;
      distance_m?: number | string;
    }>;
  };
}

export interface EditSetAction {
  name: "edit_set";
  input: {
    workout_id: string;
    /** Назва вправи або `item:` id з `query_workouts` із `workout_id`. */
    exercise: string;
    /** Номер підходу з 1. */
    set_number: number | string;
    weight_kg?: number | string;
    reps?: number | string;
    duration_sec?: number | string;
    distance_m?: number | string;
    remove?: boolean;
  };
}

export interface SaveWorkoutTemplateAction {
  name: "save_workout_template";
  input: { workout_id: string; name: string };
}

export interface MarkInjuryAction {
  name: "mark_injury";
  input: {
    /** `mark` (default) або `clear`. */
    action?: "mark" | "clear" | string;
    site?: string;
    injury_id?: string;
    note?: string;
  };
}

export interface SetActiveProgramAction {
  name: "set_active_program";
  /** Порожнє або відсутнє знімає активну програму. */
  input: { program_id?: string | null | undefined };
}

export interface ListFizrukItemsAction {
  name: "list_fizruk_items";
  input: { kind?: string };
}

export interface FinishWorkoutAction {
  name: "finish_workout";
  input: { workout_id?: string };
}

export interface DeleteWorkoutAction {
  name: "delete_workout";
  input: { workout_id: string };
}

export interface LogMeasurementAction {
  name: "log_measurement";
  input: Record<string, number | string | undefined>;
}

export interface LogWellbeingAction {
  name: "log_wellbeing";
  input: {
    weight_kg?: number | string;
    sleep_hours?: number | string;
    energy_level?: number | string;
    mood_score?: number | string;
    note?: string;
  };
}

export interface LogWeightAction {
  name: "log_weight";
  input: { weight_kg: number | string; note?: string };
}

export interface SuggestWorkoutAction {
  name: "suggest_workout";
  input: { focus?: string };
}

export interface CopyWorkoutAction {
  name: "copy_workout";
  input: { source_workout_id?: string; date?: string };
}

export interface CompareProgressAction {
  name: "compare_progress";
  input: {
    exercise_name?: string;
    muscle_group?: string;
    period_days?: number | string;
  };
}

export interface Calculate1rmAction {
  name: "calculate_1rm";
  input: {
    weight_kg: number | string;
    reps: number | string;
    exercise_name?: string;
  };
}

// ─── Domain entities (зберігаються в localStorage / cloudSync) ──────────────

export interface WorkoutSet {
  weightKg: number;
  reps: number;
}

export interface WorkoutItem {
  id: string;
  nameUk: string;
  type: "strength";
  musclesPrimary: string[];
  musclesSecondary: string[];
  sets: WorkoutSet[];
  durationSec: number;
  distanceM: number;
}

export interface Workout {
  id: string;
  startedAt: string;
  endedAt: string | null;
  items: WorkoutItem[];
  groups: unknown[];
  warmup: unknown | null;
  cooldown: unknown | null;
  note: string;
  planned: boolean;
}
