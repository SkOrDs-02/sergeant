/**
 * Last validated: 2026-12-29
 * Status: Active
 *
 * Нова сесія за минулим тренуванням («Повторити це тренування» і «Повторити
 * минуле» в аркуші старту). ОДНИМ обʼєктом, як `buildTemplateWorkout`: серія
 * createWorkout + addItem губила б суперсети.
 *
 * AI-CONTEXT: план кожної вправи береться саме з вибраного тренування, а не з
 * останнього виконання, як у шаблоні: стільки порожніх рядків, скільки було
 * робочих підходів, з тією самою вагою, без повторів і з `done: false`.
 * Вправа без робочих підходів стартує з одного порожнього рядка.
 *
 * AI-DANGER: режим повернення рахуємо за ОСТАННІМ виконанням вправи, а не за
 * датою вибраного тренування: інакше повтор давнього запису знижував би вагу
 * тому, хто тренувався вчора. Вправі, якої вже немає в каталозі, вагу не
 * сіємо: режим повернення для неї порахувати нічим.
 */
import type {
  InjuryMark,
  Workout,
  WorkoutGroup,
  WorkoutItem,
} from "@sergeant/fizruk-domain";
import {
  itemMeasure,
  itemUsesSetRows,
  lastExercisePlan,
  withMeasureMirror,
} from "@sergeant/fizruk-domain/domain";
import type { RawExerciseDef } from "@sergeant/fizruk-domain/data";
import { plannedRows } from "./buildTemplateWorkout";
import { returnModeSeedWeightKg } from "./returnModeSeedWeight";
import { groupSessionItems } from "./sessionItemOps";

export interface RepeatContext {
  exercises: readonly RawExerciseDef[];
  workouts: readonly Workout[];
  injuryMarks?: readonly InjuryMark[] | undefined;
}

function repeatRows(
  source: Workout,
  item: WorkoutItem,
  ctx: RepeatContext,
): WorkoutItem["sets"] {
  const empty = [{ weightKg: 0, reps: 0 }];
  const plan = lastExercisePlan(
    [{ ...source, items: [item] }],
    item.exerciseId,
  );
  if (!plan) return empty;
  const exercise = ctx.exercises.find((e) => e.id === item.exerciseId);
  const soft = exercise
    ? returnModeSeedWeightKg(
        exercise,
        ctx.workouts,
        ctx.injuryMarks ?? [],
        lastExercisePlan(ctx.workouts, item.exerciseId)?.sourceWorkoutId ??
          null,
      )
    : 0;
  return plannedRows(plan, itemMeasure(item), soft) ?? empty;
}

export function buildRepeatWorkout(
  source: Workout,
  ctx: RepeatContext,
): Workout {
  const newIdByOld = new Map<string, string>();
  const items = (source.items || []).map((item) => {
    const id = `i_${crypto.randomUUID()}`;
    newIdByOld.set(item.id, id);
    return withMeasureMirror({
      id,
      exerciseId: item.exerciseId,
      nameUk: item.nameUk,
      primaryGroup: item.primaryGroup,
      musclesPrimary: item.musclesPrimary,
      musclesSecondary: item.musclesSecondary,
      type: item.type,
      // Тип виміру копіюється з джерела (спека типу виміру).
      ...(item.measure ? { measure: item.measure } : {}),
      ...(itemUsesSetRows(item) ? { sets: repeatRows(source, item, ctx) } : {}),
      durationSec: 0,
      distanceM: 0,
    } as WorkoutItem);
  });
  const groups: WorkoutGroup[] = (source.groups || [])
    .map((g) => ({
      ...g,
      itemIds: (g.itemIds || [])
        .map((id) => newIdByOld.get(id))
        .filter((id): id is string => Boolean(id)),
    }))
    .filter((g) => g.itemIds.length >= 2);
  return {
    id: `w_${crypto.randomUUID()}`,
    // eslint-disable-next-line no-restricted-syntax -- UTC-anchored wall-clock instant для startedAt (не Kyiv-межа доби)
    startedAt: new Date().toISOString(),
    endedAt: null,
    ...groupSessionItems(items, groups),
    warmup: null,
    cooldown: null,
    note: "",
  };
}
