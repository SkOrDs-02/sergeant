/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Злиття «запису в холодний кеш» із першим знімком диска.
 *
 * AI-CONTEXT: write-through (`routineStorage.writeThroughRoutineCaches`)
 * «гріє» кеш новим станом, навіть коли read-boot ще не прочитав диск. Тоді
 * «стан» складено поверх порожнього: у ньому лише нова звичка, порядок
 * `["new"]` і дефолтні prefs. Записати whole-blob рядки (`routine_habit_order`,
 * `routine_prefs`) з такого стану означає затерти справжні, а «виправляти» їх
 * потім не вийде надійно (LWW з однаковим мс, корекція лише в памʼяті, стан
 * виводиться з кінцевого значення, а не з історії; ревʼю 2026-11-29, D1-D4).
 *
 * Тому ці два рядки до першого читання диска НЕ пишуться взагалі (writer
 * відрізає їхні опи, див. `sqliteWriter/coldWriteGuard.ts`), а наміри людини
 * лишаються ПАТЧЕМ (`ColdPatch`): які ключі prefs вона явно виставила (і в що,
 * навіть у значення, рівне дефолту) та які id додала/прибрала з порядку.
 * Після першого успішного читання патч накладається на ДИСК, і порядок разом
 * із prefs пишеться одним звичайним журнальованим записом.
 *
 * Решта (звички, теги, відмітки) пишеться як і раніше: це додавання за id,
 * воно безпечне, а у стані злиття адитивне (моє перемагає за id).
 */
import { defaultRoutineState, type Habit } from "@sergeant/routine-domain";
import type { SqliteRoutineStateCache } from "./sqliteReader.js";

type StateFields = Omit<SqliteRoutineStateCache, "refreshedAt">;

/** Наміри людини щодо whole-blob рядків, зроблені до першого читання диска. */
export interface ColdPatch {
  /** Ключі prefs, виставлені явно, з ОСТАННІМ обраним значенням (навіть дефолтним). */
  prefs: Record<string, unknown>;
  /** id, додані до порядку (у порядку появи). */
  orderAdded: string[];
  /** id, прибрані з порядку. */
  orderRemoved: string[];
}

export function emptyColdPatch(): ColdPatch {
  return { prefs: {}, orderAdded: [], orderRemoved: [] };
}

export function isColdPatchEmpty(patch: ColdPatch): boolean {
  return (
    Object.keys(patch.prefs).length === 0 &&
    patch.orderAdded.length === 0 &&
    patch.orderRemoved.length === 0
  );
}

function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

interface BlobFields {
  readonly prefs: StateFields["prefs"];
  readonly habitOrder?: readonly string[] | undefined;
}

/**
 * Що змінив перехід `prev → next` у whole-blob полях. Prefs порівнюються
 * по ключах проти `дефолти + prev`, тож явний вибір, рівний дефолту, теж
 * потрапляє в патч (на відміну від виведення з кінцевого стану).
 */
export function diffColdPatch(prev: BlobFields, next: BlobFields): ColdPatch {
  const base = {
    ...(defaultRoutineState().prefs as Record<string, unknown>),
    ...(prev.prefs as Record<string, unknown>),
  };
  const prefs: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(
    next.prefs as Record<string, unknown>,
  )) {
    if (!sameJson(value, base[key])) prefs[key] = value;
  }
  const prevOrder = prev.habitOrder ?? [];
  const nextOrder = next.habitOrder ?? [];
  const prevSet = new Set(prevOrder);
  const nextSet = new Set(nextOrder);
  return {
    prefs,
    orderAdded: nextOrder.filter((id) => !prevSet.has(id)),
    orderRemoved: prevOrder.filter((id) => !nextSet.has(id)),
  };
}

/** Накладає новіший патч на старіший (останній вибір виграє). */
export function mergeColdPatch(older: ColdPatch, newer: ColdPatch): ColdPatch {
  const removed = new Set(older.orderRemoved);
  const added = older.orderAdded.filter(
    (id) => !newer.orderRemoved.includes(id),
  );
  for (const id of newer.orderRemoved) removed.add(id);
  for (const id of newer.orderAdded) {
    removed.delete(id);
    if (!added.includes(id)) added.push(id);
  }
  return {
    prefs: { ...older.prefs, ...newer.prefs },
    orderAdded: added,
    orderRemoved: [...removed],
  };
}

export function applyColdPatchToOrder(
  diskOrder: readonly string[],
  patch: ColdPatch,
): string[] {
  const removed = new Set(patch.orderRemoved);
  const kept = diskOrder.filter((id) => !removed.has(id));
  const seen = new Set(kept);
  return [...kept, ...patch.orderAdded.filter((id) => !seen.has(id))];
}

export function applyColdPatchToPrefs(
  diskPrefs: StateFields["prefs"],
  patch: ColdPatch,
): StateFields["prefs"] {
  return { ...diskPrefs, ...patch.prefs } as StateFields["prefs"];
}

function mergeById<T extends { id: string }>(disk: T[], mine: T[]): T[] {
  if (mine.length === 0) return disk;
  const mineIds = new Set(mine.map((item) => item.id));
  return [...disk.filter((item) => !mineIds.has(item.id)), ...mine];
}

function mergeNested<V>(
  disk: Record<string, Record<string, V>>,
  mine: Record<string, Record<string, V>>,
): Record<string, Record<string, V>> {
  const out: Record<string, Record<string, V>> = { ...disk };
  for (const [habitId, days] of Object.entries(mine)) {
    out[habitId] = { ...(disk[habitId] ?? {}), ...days };
  }
  return out;
}

export function mergeColdWriteOverDisk(
  disk: StateFields,
  mine: StateFields,
  patch: ColdPatch,
): StateFields {
  return {
    habits: mergeById<Habit>(disk.habits, mine.habits),
    tags: mergeById(disk.tags, mine.tags),
    categories: mergeById(disk.categories, mine.categories),
    prefs: applyColdPatchToPrefs(disk.prefs, patch),
    habitOrder: applyColdPatchToOrder(disk.habitOrder, patch),
    completionNotes: { ...disk.completionNotes, ...mine.completionNotes },
    skips: mergeNested(disk.skips, mine.skips),
    counts: mergeNested(disk.counts, mine.counts),
  };
}

/** Об'єднання історії відміток: диск + мої (скасувати щось у холодному кеші не можна). */
export function mergeColdCompletions(
  disk: Record<string, string[]>,
  mine: Record<string, string[]>,
): Record<string, string[]> {
  const out: Record<string, string[]> = { ...disk };
  for (const [habitId, keys] of Object.entries(mine)) {
    if (keys.length === 0) continue;
    out[habitId] = [...new Set([...(out[habitId] ?? []), ...keys])].sort();
  }
  return out;
}

export interface ColdRebaseCorrection {
  readonly prev: StateFields;
  readonly next: StateFields;
}

/**
 * Пара станів, диф якої дає ЛИШЕ whole-blob рядки: `prev` = злитий стан із
 * блобами ДИСКА, `next` = злитий стан. Сутності однакові за посиланням, тож
 * решти опів диф не дає. Якщо патч нічого не змінює щодо диска, пара рівна, і
 * опів не буде (writer усе одно знімає журнал патча).
 */
export function buildColdRebaseCorrection(
  merged: StateFields,
  disk: StateFields,
): ColdRebaseCorrection {
  return {
    prev: { ...merged, habitOrder: disk.habitOrder, prefs: disk.prefs },
    next: merged,
  };
}
