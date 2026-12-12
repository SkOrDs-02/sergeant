// Тренування заднім числом одним викликом (L15 аудиту 2026-12-03): дата +
// вправи з підходами. Підходи записуються як зроблені (`done: true`), як у
// `log_set`; тренування одразу завершене й НЕ стає активним. Майбутня дата
// відхиляється: для неї є `plan_workout`.
import {
  deviceDayKey,
  formatNumberUk,
  pluralExercises,
} from "@sergeant/shared";
import { MAX_WEIGHT_KG } from "@fizruk/lib/numericBounds";
import { currentExerciseMeasurePrefs } from "@fizruk/lib/exerciseMeasurePrefsCache";
import { formatDateShort } from "@shared/lib/time/formatDate";
import {
  resolveExerciseMeasure,
  withMeasureMirror,
  type ExerciseMeasure,
} from "@sergeant/fizruk-domain/domain";
import type { Workout, WorkoutItem } from "@sergeant/fizruk-domain";
import {
  buildWorkoutItemFromExercise,
  createChatExerciseResolver,
} from "./exerciseResolve";
import {
  buildChatSets,
  measureForChatSet,
  parseChatSetValues,
} from "./setMeasure";
import {
  deleteFizrukWorkout,
  persistFizrukCustomExercises,
  persistFizrukWorkouts,
  readFizrukWorkouts,
} from "./shared";
import { deviceWallClockTs, withMeasure } from "./workouts";
import type { ChatActionResult, LogWorkoutAction } from "../types";

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_EXERCISES = 30;

export function logWorkout(action: LogWorkoutAction): ChatActionResult {
  const { date, time, duration_min, note, exercises } = action.input ?? {};
  const today = deviceDayKey();
  const day =
    date && DAY_RE.test(String(date).trim()) ? String(date).trim() : today;
  if (day > today) {
    return "Це майбутня дата: записати можна лише те, що вже було. Для майбутнього є plan_workout.";
  }
  const timeStr =
    time && /^\d{1,2}:\d{2}$/.test(String(time).trim())
      ? String(time).trim().padStart(5, "0")
      : "12:00";
  const startTs = deviceWallClockTs(day, timeStr);
  if (!Number.isFinite(startTs)) return "Некоректна дата або час.";
  if (!Array.isArray(exercises) || exercises.length === 0) {
    return "Потрібен хоч один запис у exercises: name і reps (або duration_sec, distance_m).";
  }
  if (exercises.length > MAX_EXERCISES) {
    return `Забагато вправ за раз: не більше ${MAX_EXERCISES}.`;
  }
  const minutes = Number(duration_min);
  const durationMs =
    (Number.isFinite(minutes) && minutes > 0 ? Math.min(minutes, 600) : 60) *
    60_000;

  const resolver = createChatExerciseResolver();
  const prefs = currentExerciseMeasurePrefs();
  const byExercise = new Map<string, WorkoutItem>();
  const order: string[] = [];
  let totalSets = 0;
  for (const [i, ex] of exercises.entries()) {
    const name = String(ex?.name ?? "").trim();
    if (!name) return `Вправа №${i + 1} без назви.`;
    const weightN = Number(ex.weight_kg);
    const weightKg = Number.isFinite(weightN) && weightN >= 0 ? weightN : 0;
    if (weightKg > MAX_WEIGHT_KG) {
      return `«${name}»: вага занадто велика (максимум ${formatNumberUk(MAX_WEIGHT_KG)} кг).`;
    }
    const parsed = parseChatSetValues(ex, weightKg);
    if (!parsed.ok) return `«${name}»: ${parsed.error}`;
    const setsN = Math.max(1, Math.min(20, Number(ex.sets) || 1));
    const def = resolver.resolve(name);
    const existing = byExercise.get(def.id);
    let measure: ExerciseMeasure;
    if (existing) {
      measure = measureForChatSet(
        resolveExerciseMeasure(def, prefs),
        parsed.values,
      );
      const added = buildChatSets(measure, parsed.values, setsN);
      byExercise.set(
        def.id,
        withMeasureMirror({
          ...existing,
          sets: [...(existing.sets ?? []), ...added],
        }) as WorkoutItem,
      );
    } else {
      measure = measureForChatSet(
        resolveExerciseMeasure(def, prefs),
        parsed.values,
      );
      const sets = buildChatSets(measure, parsed.values, setsN);
      const item = withMeasureMirror(
        withMeasure(
          buildWorkoutItemFromExercise(
            def,
            `i_${Date.now().toString(36)}_${i}_${crypto.randomUUID()}`,
            sets,
          ),
          measure,
        ),
      );
      byExercise.set(def.id, item);
      order.push(def.id);
    }
    totalSets += setsN;
  }
  const items = order.flatMap((id) => {
    const item = byExercise.get(id);
    return item ? [item] : [];
  });
  const wid = `w_${Date.now().toString(36)}_${crypto.randomUUID()}`;
  const workout: Workout = {
    id: wid,
    startedAt: new Date(startTs).toISOString(),
    endedAt: new Date(startTs + durationMs).toISOString(),
    items,
    groups: [],
    warmup: null,
    cooldown: null,
    note: note ? String(note).trim() : "",
    planned: false,
  };
  // Custom-вправи — ДО тренування: outbox отримає їх раніше за items.
  persistFizrukCustomExercises(resolver.created);
  persistFizrukWorkouts([workout, ...readFizrukWorkouts()]);
  const when = formatDateShort(new Date(startTs));
  return {
    result: `Тренування за ${when} записано: ${items.length} ${pluralExercises(items.length)}, підходів ${totalSets} (id:${wid})`,
    undo: () => deleteFizrukWorkout(workout),
  };
}
