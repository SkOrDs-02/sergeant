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
 * режимі повернення вага береться з підказки (не вище за минулу)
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
  type TemplateExercisePlan,
} from "@sergeant/fizruk-domain/domain";
import type { RawExerciseDef } from "@sergeant/fizruk-domain/data";
import { exerciseItemSeed } from "./exerciseItemSeed";
import { currentExerciseMeasurePrefs } from "./exerciseMeasurePrefsCache";
import { returnModeSeedWeightKg } from "./returnModeSeedWeight";
import { groupSessionItems } from "./sessionItemOps";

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
 *
 * Вага сіється по рядках: i-й рядок отримує вагу i-го робочого підходу
 * минулого разу (піраміда 60/70/80 лишається пірамідою). У режимі повернення
 * одна знижена вага, але не вища за вагу відповідного підходу
 * (`Math.min`, як `programStartWeightKg`). Час і повтори НЕ сіються: рядок на
 * час із секундами й `done: false` діалог завершення вважав би заповненим без
 * позначки, а «Позначити зробленими» зарахував би секунди, яких не було.
 */
function seedPlannedSets(
  ex: RawExerciseDef,
  measure: ExerciseMeasure,
  history: TemplateStartHistory,
): ReturnType<typeof buildPlannedSets> | null {
  const plan = lastExercisePlan(history.workouts, ex.id);
  if (!plan) return null;
  const soft =
    measureFields(measure).weight && measureCountsBy(measure) === "reps"
      ? returnModeSeedWeightKg(
          ex,
          history.workouts,
          history.injuryMarks ?? [],
          plan.sourceWorkoutId,
        )
      : null;
  return plannedRows(plan, measure, soft);
}

/**
 * Порожні рядки плану (`done: false`) з вагою відповідного підходу, не вищою
 * за `soft`. Спільне для шаблону й повтору тренування (`buildRepeatWorkout`).
 */
export function plannedRows(
  plan: TemplateExercisePlan,
  measure: ExerciseMeasure,
  soft: number | null,
): ReturnType<typeof buildPlannedSets> | null {
  if (measureCountsBy(measure) !== plan.kind) return null;
  const hasWeight = measureFields(measure).weight;
  return buildPlannedSets(plan.sets, 0, {}).map((row, i) => {
    if (!hasWeight) return row;
    const past = plan.weightsKg[i] ?? plan.weightKg;
    return { ...row, weightKg: soft === null ? past : Math.min(soft, past) };
  });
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
    ...groupSessionItems(items, groups),
    warmup: null,
    cooldown: null,
    note: "",
  };
}
