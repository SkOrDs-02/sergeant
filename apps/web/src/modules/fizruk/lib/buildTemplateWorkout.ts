/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Збирає тренування зі шаблону ОДНИМ обʼєктом (вправи + групи/суперсети), щоб
 * його можна було записати одним `restoreWorkout` (як `submitPastWorkout`).
 * Серія `createWorkout` + `addItem`×N + `updateWorkout(groups)` були кількома
 * dual-write-циклами в одному тіку: LWW-гард міг відкинути пізніший upsert із
 * `groups`, і суперсети шаблону локально губились (аудит Фізрука D1).
 */
import type {
  Workout,
  WorkoutGroup,
  WorkoutItem,
} from "@sergeant/fizruk-domain";
import { withMeasureMirror } from "@sergeant/fizruk-domain/domain";
import type { RawExerciseDef } from "@sergeant/fizruk-domain/data";
import { exerciseItemSeed } from "./exerciseItemSeed";
import { currentExerciseMeasurePrefs } from "./exerciseMeasurePrefsCache";

export interface TemplateGroupInput {
  id: string;
  exerciseIds?: string[];
  type?: "circuit" | "superset";
  restSec?: number;
}

export interface TemplateInput {
  groups?: readonly unknown[] | undefined;
}

export function buildTemplateWorkout(
  tpl: TemplateInput | null | undefined,
  picks: readonly RawExerciseDef[],
): Workout {
  const exIdToItemId: Record<string, string> = {};
  const items: WorkoutItem[] = picks.map((ex) => {
    const id = `i_${crypto.randomUUID()}`;
    exIdToItemId[ex.id] = id;
    return withMeasureMirror({
      id,
      exerciseId: ex.id,
      nameUk: ex?.name?.uk || ex?.name?.en || ex.id,
      primaryGroup: ex.primaryGroup,
      musclesPrimary: ex?.muscles?.primary || [],
      musclesSecondary: ex?.muscles?.secondary || [],
      ...exerciseItemSeed(ex, currentExerciseMeasurePrefs()),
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
