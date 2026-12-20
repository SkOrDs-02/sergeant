/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Чисті операції над списком вправ сесії: порядок і заміна. Групи
 * (`Workout.groups`) посилаються на вправи за `item.id`, тому обидві
 * операції лишають id рядка незмінним: група не ламається, порядок у
 * `groups[].itemIds` не залежить від порядку в `items`.
 */
import {
  type ExerciseMeasurePrefs,
  type Workout,
  type WorkoutGroup,
  type WorkoutItem,
} from "@sergeant/fizruk-domain";
import { exerciseItemSeed } from "./exerciseItemSeed";

const MAX_KEPT_ROWS = 20;

/** Мінімальний зріз вправи каталогу для побудови рядка сесії. */
export interface ReplacementExercise {
  id: string;
  name?: { uk?: string; en?: string } | undefined;
  primaryGroup?: string | undefined;
  muscles?:
    | { primary?: string[] | undefined; secondary?: string[] | undefined }
    | undefined;
  measure?: string | undefined;
}

export type MoveBlockedReason = "edge" | "group";

export type SessionOrder = { items: WorkoutItem[]; groups: WorkoutGroup[] };

export type WorkoutPatch =
  Partial<Workout> | ((current: Workout) => Partial<Workout> | null);

/** Відновлюємо тільки видалений рядок. За час показу тосту людина може
 * змінити порядок, додати вправу або об'єднати сусідів у нову групу. */
export function restoreRemovedItem(
  before: SessionOrder,
  current: SessionOrder,
  itemId: string,
): SessionOrder | null {
  const position = before.items.findIndex((item) => item.id === itemId);
  const removed = before.items[position];
  if (!removed || current.items.some((item) => item.id === itemId)) return null;

  const items = [...current.items];
  const groups = [...current.groups];
  let index = Math.min(position, items.length);
  const previousGroup = groupContaining(before.groups, itemId);
  if (previousGroup) {
    const existing = groups.find((group) => group.id === previousGroup.id);
    // Видалення з пари розпускає її. Повертаємо пару, тільки якщо
    // партнер досі тут і не увійшов до іншої групи.
    const partner = previousGroup.itemIds.find((id) => id !== itemId);
    const members =
      existing?.itemIds ??
      (previousGroup.itemIds.length === 2 &&
      partner &&
      !groupContaining(groups, partner)
        ? [partner]
        : []);
    if (members.length) {
      const start = items.findIndex((item) => members.includes(item.id));
      if (start >= 0) {
        const offset = Math.min(
          previousGroup.itemIds.indexOf(itemId),
          members.length,
        );
        items.splice(start + offset, 0, removed);
        if (existing) {
          groups[groups.indexOf(existing)] = {
            ...existing,
            itemIds: [...members, itemId],
          };
        } else {
          groups.push(previousGroup);
        }
        return { items, groups: sortGroupsByItems(items, groups) };
      }
    }
  }
  // Не розрізаємо новий суперсет старою позицією видаленої вправи.
  const right = items[index];
  const block = right && groupContaining(groups, right.id);
  if (block) index = items.findIndex((item) => block.itemIds.includes(item.id));
  items.splice(index, 0, removed);
  return { items, groups };
}

function groupContaining(
  groups: readonly WorkoutGroup[],
  itemId: string,
): WorkoutGroup | undefined {
  return groups.find((g) => g.itemIds.includes(itemId));
}

/** `itemIds` кожної групи в порядку `items`: A1/A2 і відпочинок рахуються за ним. */
function sortGroupsByItems(
  items: readonly WorkoutItem[],
  groups: readonly WorkoutGroup[],
): WorkoutGroup[] {
  const pos = new Map(items.map((x, i) => [x.id, i]));
  return groups.map((g) => ({
    ...g,
    itemIds: [...g.itemIds].sort(
      (a, b) =>
        (pos.get(a) ?? Number.MAX_SAFE_INTEGER) -
        (pos.get(b) ?? Number.MAX_SAFE_INTEGER),
    ),
  }));
}

/** Збираємо блок на місці першого учасника, зберігаючи порядок решти вправ. */
export function groupSessionItems(
  items: WorkoutItem[],
  groups: WorkoutGroup[],
): SessionOrder {
  if (!groups.length) return { items, groups };
  const sorted = sortGroupsByItems(items, groups);
  const blocks = new Map<string, WorkoutItem[]>();
  for (const group of sorted) {
    const block: WorkoutItem[] = [];
    for (const id of group.itemIds) blocks.set(id, block);
  }
  const ordered: WorkoutItem[][] = [];
  for (const item of items) {
    const block = blocks.get(item.id) ?? [];
    if (!block.length) ordered.push(block);
    block.push(item);
  }
  return { items: ordered.flat(), groups: sorted };
}

/**
 * Чому вправу не можна пересунути: `edge` — краї списку; `group` — вправа
 * в групі впирається в край свого блоку (члени групи завжди суміжні, тож
 * вийти з блоку можна лише розпустивши групу).
 */
export function moveBlockedReason(
  items: readonly WorkoutItem[],
  groups: readonly WorkoutGroup[],
  itemId: string,
  direction: -1 | 1,
): MoveBlockedReason | null {
  const from = items.findIndex((x) => x.id === itemId);
  const neighbour = items[from + direction];
  if (from < 0 || !neighbour) return "edge";
  const g = groupContaining(groups, itemId);
  if (g && !g.itemIds.includes(neighbour.id)) return "group";
  return null;
}

/**
 * Пересуває вправу на одну позицію. Вправа в групі рухається лише в межах
 * свого блоку; вправа поза групою, йдучи повз групу, перестрибує блок
 * цілком. Після руху `groups[].itemIds` пересортовано за порядком `items`.
 * На краю повертає вхід без змін.
 */
export function moveSessionItem(
  items: readonly WorkoutItem[],
  groups: readonly WorkoutGroup[],
  itemId: string,
  direction: -1 | 1,
): SessionOrder {
  if (moveBlockedReason(items, groups, itemId, direction)) {
    return { items: [...items], groups: [...groups] };
  }
  const from = items.findIndex((x) => x.id === itemId);
  const moved = items[from] as WorkoutItem;
  const neighbour = items[from + direction] as WorkoutItem;
  const next = items.filter((x) => x.id !== itemId);
  const neighbourGroup = groupContaining(groups, neighbour.id);
  let at: number;
  if (neighbourGroup && !neighbourGroup.itemIds.includes(itemId)) {
    const idxs = next
      .map((x, i) => (neighbourGroup.itemIds.includes(x.id) ? i : -1))
      .filter((i) => i >= 0);
    at = direction < 0 ? Math.min(...idxs) : Math.max(...idxs) + 1;
  } else {
    at = next.findIndex((x) => x.id === neighbour.id) + (direction > 0 ? 1 : 0);
  }
  next.splice(at, 0, moved);
  return { items: next, groups: sortGroupsByItems(next, groups) };
}

/** У вправи є хоч один зарахований підхід: замінювати її не можна. */
export function hasCountedProgress(
  item: WorkoutItem,
  isDone: (set: NonNullable<WorkoutItem["sets"]>[number]) => boolean,
  usesSetRows: boolean,
): boolean {
  if (usesSetRows) return (item.sets ?? []).some(isDone);
  return Boolean(item.durationSec || item.distanceM);
}

/**
 * Замінює вправу на місці: id і позиція ті самі (членство в суперсеті
 * зберігається), решта полів засівається так само, як при додаванні.
 */
export function replaceSessionItem(
  items: readonly WorkoutItem[],
  itemId: string,
  exercise: ReplacementExercise,
  prefs?: ExerciseMeasurePrefs | null,
): WorkoutItem[] {
  const seed = exerciseItemSeed(exercise, prefs);
  return items.map((it) => {
    if (it.id !== itemId) return it;
    // Кількість рядків плану (3×8 → 3 порожні) зберігається, значення ні:
    // вправа інша. Усі рядки незараховані (`done: false`).
    const rows = Math.min(Math.max(it.sets?.length ?? 0, 1), MAX_KEPT_ROWS);
    return {
      id: it.id,
      exerciseId: exercise.id,
      nameUk: exercise.name?.uk || exercise.name?.en || exercise.id,
      primaryGroup: exercise.primaryGroup ?? "",
      musclesPrimary: exercise.muscles?.primary ?? [],
      musclesSecondary: exercise.muscles?.secondary ?? [],
      ...seed,
      sets: Array.from({ length: rows }, () => ({
        weightKg: 0,
        reps: 0,
        done: false,
      })),
    } as WorkoutItem;
  });
}
