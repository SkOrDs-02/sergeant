/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Збирає тренування зі шаблону ОДНИМ обʼєктом (вправи + групи/суперсети), щоб
 * його можна було записати одним `restoreWorkout` (як `submitPastWorkout`).
 * Серія `createWorkout` + `addItem`×N + `updateWorkout(groups)` були кількома
 * dual-write-циклами в одному тіку: LWW-гард міг відкинути пізніший upsert із
 * `groups`, і суперсети шаблону локально губились (аудит Фізрука D1).
 *
 * AI-CONTEXT (F5 аудиту 2026-11-29): шаблон не несе плану, тож із `history`
 * вправа отримує стільки порожніх рядків, скільки було робочих підходів
 * минулого разу (`lastExercisePlan`), з вагою минулого разу, повторами 0 і
 * `done: false`, як це робить старт програми (`buildPlannedSets`). Так
 * лічильник одразу «0 з N», а ✓ зараховує рядок лише після виконання. У
 * режимі повернення вага береться з підказки, не з історії
 * (`returnModeSeedWeightKg`). Без історії вправа стартує з одним порожнім
 * рядком, як і раніше.
 */
import type {
  InjuryMark,
  Workout,
  WorkoutGroup,
  WorkoutItem,
} from "@sergeant/fizruk-domain";
import {
  buildPlannedSets,
  lastExercisePlan,
  measureCountsBy,
  measureFields,
  withMeasureMirror,
  type ExerciseMeasure,
} from "@sergeant/fizruk-domain/domain";
import type { RawExerciseDef } from "@sergeant/fizruk-domain/data";
import { exerciseItemSeed } from "./exerciseItemSeed";
import { currentExerciseMeasurePrefs } from "./exerciseMeasurePrefsCache";
import { returnModeSeedWeightKg } from "./returnModeSeedWeight";

export interface TemplateGroupInput {
  id: string;
  exerciseIds?: string[];
  type?: "circuit" | "superset";
  restSec?: number;
}

export interface TemplateInput {
  groups?: readonly unknown[] | undefined;
}

/** Історія для сіву плану; без неї шаблон стартує порожнім, як раніше. */
export interface TemplateStartHistory {
  workouts: readonly Workout[];
  injuryMarks?: readonly InjuryMark[] | undefined;
}

/**
 * Порожні рядки за планом останнього виконання або `null`, коли плану немає
 * чи тип виміру вправи змінився (план повторів не сіється в утримання).
 */
function seedPlannedSets(
  ex: RawExerciseDef,
  measure: ExerciseMeasure,
  history: TemplateStartHistory,
): ReturnType<typeof buildPlannedSets> | null {
  const plan = lastExercisePlan(history.workouts, ex.id);
  if (!plan) return null;
  const dim = measureCountsBy(measure);
  if (dim === "reps" && plan.kind === "reps") {
    const returnWeight = measureFields(measure).weight
      ? returnModeSeedWeightKg(
          ex,
          history.workouts,
          history.injuryMarks ?? [],
          plan.sourceWorkoutId,
        )
      : null;
    const weight = measureFields(measure).weight
      ? (returnWeight ?? plan.weightKg)
      : 0;
    return buildPlannedSets(plan.sets, weight, {});
  }
  if (dim === "time" && plan.kind === "time") {
    return buildPlannedSets(
      plan.sets,
      measureFields(measure).weight ? plan.weightKg : 0,
      { durationSec: plan.secMin },
    );
  }
  return null;
}

export function buildTemplateWorkout(
  tpl: TemplateInput | null | undefined,
  picks: readonly RawExerciseDef[],
  history?: TemplateStartHistory,
): Workout {
  const exIdToItemId: Record<string, string> = {};
  const items: WorkoutItem[] = picks.map((ex) => {
    const id = `i_${crypto.randomUUID()}`;
    exIdToItemId[ex.id] = id;
    const seed = exerciseItemSeed(ex, currentExerciseMeasurePrefs());
    const planned = history ? seedPlannedSets(ex, seed.measure, history) : null;
    return withMeasureMirror({
      id,
      exerciseId: ex.id,
      nameUk: ex?.name?.uk || ex?.name?.en || ex.id,
      primaryGroup: ex.primaryGroup,
      musclesPrimary: ex?.muscles?.primary || [],
      musclesSecondary: ex?.muscles?.secondary || [],
      ...seed,
      ...(planned ? { sets: planned } : {}),
    } as WorkoutItem);
  });
  const groups: WorkoutGroup[] = ((tpl?.groups || []) as TemplateGroupInput[])
    .map((g) => ({
      id: g.id,
      type: g.type,
      restSec: g.restSec,
      itemIds: (g.exerciseIds || [])
        .map((exId) => exIdToItemId[exId])
        .filter((id): id is string => Boolean(id)),
    }))
    .filter((g) => g.itemIds.length >= 2) as WorkoutGroup[];
  return {
    id: `w_${crypto.randomUUID()}`,
    // eslint-disable-next-line no-restricted-syntax -- UTC-anchored wall-clock instant для startedAt (не Kyiv-межа доби)
    startedAt: new Date().toISOString(),
    endedAt: null,
    items,
    groups,
    warmup: null,
    cooldown: null,
    note: "",
  };
}
