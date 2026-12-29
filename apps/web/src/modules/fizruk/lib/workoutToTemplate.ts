/**
 * Last validated: 2026-12-29
 * Status: Active
 *
 * Набір вправ шаблону з тренування: порядок і суперсети зберігаються, підходи
 * й вага ні (шаблон їх не несе, план виводиться з історії). Шаблон знає лише
 * вправи каталогу й кожну тримає раз, тож решта повертається в `skipped`.
 */
import type { Workout } from "@sergeant/fizruk-domain";

export interface WorkoutTemplateDraft {
  exerciseIds: string[];
  groups: {
    id: string;
    type: "circuit" | "superset";
    exerciseIds: string[];
    restSec: number;
  }[];
  /** Назви вправ, яких немає в каталозі: у шаблон вони не потраплять. */
  skipped: string[];
}

export function workoutToTemplate(
  workout: Workout,
  isCatalogExercise: (id: string) => boolean,
): WorkoutTemplateDraft {
  const items = workout.items || [];
  const exerciseIds: string[] = [];
  const skipped: string[] = [];
  for (const item of items) {
    if (isCatalogExercise(item.exerciseId)) {
      if (!exerciseIds.includes(item.exerciseId))
        exerciseIds.push(item.exerciseId);
    } else if (!skipped.includes(item.nameUk)) skipped.push(item.nameUk);
  }
  const exerciseIdByItem = new Map(items.map((i) => [i.id, i.exerciseId]));
  const grouped = new Set<string>();
  const groups: WorkoutTemplateDraft["groups"] = [];
  for (const g of workout.groups || []) {
    const ids = [
      ...new Set((g.itemIds || []).map((id) => exerciseIdByItem.get(id))),
    ].filter(
      (id): id is string =>
        id !== undefined && exerciseIds.includes(id) && !grouped.has(id),
    );
    if (ids.length < 2) continue;
    for (const id of ids) grouped.add(id);
    groups.push({
      id: `g_${crypto.randomUUID()}`,
      type: g.type ?? "superset",
      exerciseIds: ids,
      restSec: g.restSec ?? 60,
    });
  }
  return { exerciseIds, groups, skipped };
}
