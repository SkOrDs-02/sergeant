/**
 * Status: Active
 *
 * Свіжа вправа тієї ж групи замість втомленої в сесії програми.
 * Спека: `docs/work/specs/fizruk-tired-exercise-swap.md`.
 */
import { MOBILITY_GROUP } from "../constants.js";
import type { RawExerciseDef } from "../data/index.js";
import type { WorkoutItem } from "../domain/types.js";
import {
  itemMeasure,
  resolveExerciseMeasure,
  type ExerciseMeasurePrefs,
} from "../domain/workouts/measure.js";
import {
  recoveryConflictsForExercise,
  recoveryConflictsForWorkoutItem,
} from "./recoveryConflict.js";

type ConflictArgs = Parameters<typeof recoveryConflictsForExercise>;

export interface FreshReplacementOptions {
  readonly by: ConflictArgs[1];
  readonly injurySites: ConflictArgs[2];
  /** Чи можна ще замінити рядок (без зарахованих підходів). */
  readonly canReplace: (item: WorkoutItem) => boolean;
  /** `exerciseId` з історії людини: за рівності виграє знайома вправа. */
  readonly doneExerciseIds?: Iterable<string> | undefined;
  /** Памʼять типів виміру: з нею ж вправа ляже в рядок після заміни. */
  readonly measurePrefs?: ExerciseMeasurePrefs | null | undefined;
  /** Обладнання програми; `null` означає зал, тобто будь-яке. */
  readonly allowedEquipment?: readonly string[] | null | undefined;
}

const overlap = (
  a: readonly string[] | undefined,
  b: readonly string[] | undefined,
): number => (a ?? []).filter((x) => b?.includes(x)).length;

/**
 * `item.id` → заміна. Рядка немає в мапі, коли його основні мʼязи не
 * «червоні» або в групі немає вправи без «червоних» мʼязів і позначок болю.
 * Одна вправа пропонується лише для одного рядка.
 */
export function pickFreshReplacements(
  items: readonly WorkoutItem[],
  catalog: readonly RawExerciseDef[],
  options: FreshReplacementOptions,
): Map<string, RawExerciseDef> {
  const { by, injurySites, allowedEquipment, measurePrefs } = options;
  const done = new Set(options.doneExerciseIds ?? []);
  const taken = new Set(items.map((it) => it.exerciseId));
  const result = new Map<string, RawExerciseDef>();

  for (const item of items) {
    if (!item.primaryGroup || item.primaryGroup === MOBILITY_GROUP) continue;
    if (!options.canReplace(item)) continue;
    const tired = recoveryConflictsForWorkoutItem(item, by).red.some(
      (m) => m.role === "primary",
    );
    if (!tired) continue;

    const original = catalog.find((ex) => ex.id === item.exerciseId);
    if (!original) continue;
    const measure = itemMeasure(item);

    const ranked = catalog
      .filter(
        (ex) =>
          ex.primaryGroup === item.primaryGroup &&
          !taken.has(ex.id) &&
          // Без мʼязів свіжість не перевірити (власна вправа людини).
          (ex.muscles?.primary?.length ?? 0) > 0 &&
          resolveExerciseMeasure(ex, measurePrefs) === measure &&
          (!allowedEquipment || overlap(ex.equipment, allowedEquipment) > 0) &&
          !recoveryConflictsForExercise(ex, by, injurySites).hasHardBlock,
      )
      .map((ex) => ({
        ex,
        // Основний мʼяз оригіналу важить більше за допоміжний: замість
        // присідань розгинання ніг, а не зведення.
        shared:
          2 * overlap(ex.muscles?.primary, item.musclesPrimary) +
          overlap(ex.muscles?.primary, item.musclesSecondary),
        sameEquipment: overlap(ex.equipment, original.equipment) > 0,
        yellow: recoveryConflictsForExercise(ex, by).yellow.length,
        done: done.has(ex.id),
      }))
      .sort(
        (a, b) =>
          b.shared - a.shared ||
          Number(b.sameEquipment) - Number(a.sameEquipment) ||
          a.yellow - b.yellow ||
          Number(b.done) - Number(a.done) ||
          (a.ex.name?.uk ?? a.ex.id).localeCompare(
            b.ex.name?.uk ?? b.ex.id,
            "uk",
          ),
      );
    const best = ranked[0]?.ex;
    if (!best) continue;
    taken.add(best.id);
    result.set(item.id, best);
  }
  return result;
}
