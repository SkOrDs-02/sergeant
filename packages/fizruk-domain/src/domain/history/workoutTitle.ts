/**
 * Назва тренування для рядка історії (F3 аудиту Фізрука, 2026-11-29).
 *
 * AI-CONTEXT: у `Workout` немає ні назви, ні id шаблону, а схему й синк
 * не чіпаємо, тож назва ВИВОДИТЬСЯ: програма й сесія з каталогу (`programRef`),
 * заняття з «Заняття й час» (`exerciseId: "activity:…"`), інакше перші вправи,
 * що справді зроблені. Шаблонної гілки немає: поле шаблону в запису не
 * зберігається (`executeTemplateStart` лише відмічає шаблон використаним).
 * «Швидкий запис» розпізнає веб (id і тривалість будує `quickLogWorkout`),
 * тому тут його немає.
 */

import { isWorkingSet } from "../workouts/setCompletion.js";
import { findProgramById } from "../programs/selectors.js";
import { ACTIVITY_EXERCISE_ID_PREFIX } from "../../lib/kcalBurned.js";

export type WorkoutTitleSource = "program" | "activity" | "exercises";

export interface DerivedWorkoutTitle {
  readonly source: WorkoutTitleSource;
  readonly title: string;
}

export interface TitleSetLike {
  readonly weightKg?: unknown;
  readonly reps?: unknown;
  readonly durationSec?: unknown;
  readonly distanceM?: unknown;
  readonly done?: unknown;
  readonly setType?: unknown;
}

export interface TitleItemLike {
  readonly exerciseId?: string | null | undefined;
  readonly nameUk?: string | null | undefined;
  readonly type?: string | null | undefined;
  readonly measure?: unknown;
  readonly durationSec?: unknown;
  readonly sets?:
    ReadonlyArray<TitleSetLike | null | undefined> | null | undefined;
}

export interface TitleWorkoutLike {
  readonly programRef?: unknown;
  readonly items?:
    ReadonlyArray<TitleItemLike | null | undefined> | null | undefined;
}

function programTitle(ref: unknown): string | null {
  if (!ref || typeof ref !== "object") return null;
  const { programId, slot } = ref as { programId?: unknown; slot?: unknown };
  if (typeof programId !== "string" || typeof slot !== "number") return null;
  const program = findProgramById(programId);
  if (!program) return null;
  const entry = program.schedule[slot];
  return entry ? `${program.name} · ${entry.name}` : program.name;
}

function cleanName(item: TitleItemLike | null | undefined): string {
  return typeof item?.nameUk === "string" ? item.nameUk.trim() : "";
}

/**
 * Назва за правилами вище, або `null`, коли нічого називати (порожнє
 * тренування): тоді підпис дає викликач.
 */
export function deriveWorkoutTitle(
  w: TitleWorkoutLike | null | undefined,
): DerivedWorkoutTitle | null {
  if (!w) return null;
  const fromProgram = programTitle(w.programRef);
  if (fromProgram) return { source: "program", title: fromProgram };

  const items = (w.items ?? []).filter((it): it is TitleItemLike =>
    Boolean(it),
  );
  const onlyItem = items.length === 1 ? items[0] : undefined;
  if (
    onlyItem?.exerciseId?.startsWith(ACTIVITY_EXERCISE_ID_PREFIX) &&
    cleanName(onlyItem)
  ) {
    return { source: "activity", title: cleanName(onlyItem) };
  }

  // Назва за тим, що зроблено; без жодного робочого підходу (план не
  // виконано) називаємо за запланованим, інакше рядок лишився б безіменним.
  const done = items.filter((it) =>
    (it.sets ?? []).some((s) => isWorkingSet(s, it)),
  );
  const named = done.length > 0 ? done : items;
  const names: string[] = [];
  for (const it of named) {
    const n = cleanName(it);
    if (n && !names.includes(n)) names.push(n);
  }
  if (names.length === 0) return null;
  const head = names.slice(0, 2).join(", ");
  // «+N» від числа вправ, а не унікальних назв: «3 вправи» не стає «A, B».
  // Одна повторена назва нічого не додає, тож без «+N».
  const rest =
    names.length < 2 ? 0 : named.filter((it) => cleanName(it)).length - 2;
  return {
    source: "exercises",
    title: rest > 0 ? `${head} +${rest}` : head,
  };
}
