/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Підбір схожих вправ для заміни посеред сесії (тренажер зайнятий).
 * Чиста функція: каталог, вправа, що замінюється, і історія приходять
 * аргументами; нічого не читає зі сховища.
 */

import { MOBILITY_GROUP } from "../workouts/catalog.js";

/** Мінімум полів вправи каталогу, потрібних для підбору. */
export interface SubstituteExercise {
  id: string;
  name?: { uk?: string; en?: string } | undefined;
  primaryGroup?: string | undefined;
  muscles?:
    | { primary?: string[] | undefined; secondary?: string[] | undefined }
    | undefined;
}

/** Вправа, яку замінюємо (рядок сесії). */
export interface SubstituteTarget {
  exerciseId?: string | undefined;
  primaryGroup?: string | undefined;
  musclesPrimary?: readonly string[] | undefined;
  musclesSecondary?: readonly string[] | undefined;
}

export interface SubstituteOptions {
  /** `exerciseId` вправ, що вже є в сесії: другий раз їх не пропонуємо. */
  excludeIds?: Iterable<string> | undefined;
  /** `exerciseId` вправ, які людина вже виконувала (історія). */
  doneExerciseIds?: Iterable<string> | undefined;
  /**
   * Небажані зараз (біль у зоні, червоне відновлення): йдуть у кінець
   * списку, але лишаються в ньому, щоб людина бачила причину.
   */
  deprioritizeIds?: Iterable<string> | undefined;
  /** Скільки вправ повернути щонайбільше. За замовчуванням 12. */
  limit?: number | undefined;
}

export interface SubstituteMatch<T extends SubstituteExercise> {
  exercise: T;
  /** Скільки primary-мʼязів збігається з вправою, що замінюється. */
  sharedPrimary: number;
  /** Чи людина вже виконувала цю вправу. */
  doneBefore: boolean;
  /** Вага збігу мʼязів: вужчий збіг (рівно ті самі мʼязи) вищий. */
  score: number;
}

const DEFAULT_LIMIT = 12;

function nameKey(ex: SubstituteExercise): string {
  return (ex.name?.uk || ex.name?.en || ex.id).toLowerCase();
}

/**
 * Схожі вправи: ті самі primary-мʼязи. Якщо у вправи, що замінюється, мʼязів
 * не вказано, збіг шукаємо за `primaryGroup`. Порядок: збіг мʼязів (більше
 * спільних primary, потім менше «зайвих» і більше спільних secondary), далі
 * ті, що людина вже робила, далі за назвою. Саму вправу й `excludeIds`
 * не повертаємо.
 */
export function findSubstituteExercises<T extends SubstituteExercise>(
  target: SubstituteTarget,
  catalog: readonly T[],
  options: SubstituteOptions = {},
): SubstituteMatch<T>[] {
  const targetPrimary = new Set(target.musclesPrimary ?? []);
  const targetSecondary = new Set(target.musclesSecondary ?? []);
  const byGroup = targetPrimary.size === 0;
  const skip = new Set<string>(options.excludeIds ?? []);
  if (target.exerciseId) skip.add(target.exerciseId);
  const done = new Set<string>(options.doneExerciseIds ?? []);
  const unwanted = new Set<string>(options.deprioritizeIds ?? []);
  const limit = Math.max(0, options.limit ?? DEFAULT_LIMIT);

  const matches: SubstituteMatch<T>[] = [];
  for (const exercise of catalog) {
    if (!exercise?.id || skip.has(exercise.id)) continue;
    // Розтяжка не заміняє силову вправу і навпаки: мʼязи ті самі, робота ні.
    if (
      (exercise.primaryGroup === MOBILITY_GROUP) !==
      (target.primaryGroup === MOBILITY_GROUP)
    )
      continue;
    const primary = exercise.muscles?.primary ?? [];
    const secondary = exercise.muscles?.secondary ?? [];
    let shared = 0;
    let score = 0;
    if (byGroup) {
      if (!target.primaryGroup || exercise.primaryGroup !== target.primaryGroup)
        continue;
      score = 1;
    } else {
      shared = primary.filter((m) => targetPrimary.has(m)).length;
      if (shared === 0) continue;
      const extra = primary.length - shared;
      const sharedSecondary = secondary.filter((m) =>
        targetSecondary.has(m),
      ).length;
      score = shared * 100 - extra * 10 + sharedSecondary;
    }
    matches.push({
      exercise,
      sharedPrimary: shared,
      doneBefore: done.has(exercise.id),
      score,
    });
  }

  matches.sort(
    (a, b) =>
      Number(unwanted.has(a.exercise.id)) -
        Number(unwanted.has(b.exercise.id)) ||
      b.score - a.score ||
      Number(b.doneBefore) - Number(a.doneBefore) ||
      nameKey(a.exercise).localeCompare(nameKey(b.exercise), "uk"),
  );
  return matches.slice(0, limit);
}
