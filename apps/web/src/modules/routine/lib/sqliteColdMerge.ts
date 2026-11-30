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
  /**
   * Явна перестановка: послідовність id (відомих на мить останнього
   * перетасування), у якій людина їх виставила. На диск накладається як
   * ВІДНОСНИЙ порядок відомих id; решта дискових лишається на своїх місцях.
   * Без неї перестановка до читання диска (`["y","x"]` замість `["x","y"]`)
   * не лишала сліду: диф бачив лише додані/прибрані id (ревʼю 2026-11-29, N5).
   */
  orderSeq?: string[];
}

export function emptyColdPatch(): ColdPatch {
  return { prefs: {}, orderAdded: [], orderRemoved: [] };
}

export function isColdPatchEmpty(patch: ColdPatch): boolean {
  return (
    Object.keys(patch.prefs).length === 0 &&
    patch.orderAdded.length === 0 &&
    patch.orderRemoved.length === 0 &&
    (patch.orderSeq?.length ?? 0) === 0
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
  // Відносний порядок спільних id змінився: це перестановка, а не додавання.
  const prevCommon = prevOrder.filter((id) => nextSet.has(id));
  const nextCommon = nextOrder.filter((id) => prevSet.has(id));
  const reordered = prevCommon.some((id, i) => id !== nextCommon[i]);
  return {
    prefs,
    orderAdded: nextOrder.filter((id) => !prevSet.has(id)),
    orderRemoved: prevOrder.filter((id) => !nextSet.has(id)),
    ...(reordered ? { orderSeq: [...nextOrder] } : {}),
  };
}

/**
 * Зливає дві перестановки (Д3): старіша не губиться, коли нова переставила
 * ІНШІ id. Відносний порядок id, яких нова не згадує, береться зі старішої
 * (вони йдуть першими); для спільних id виграє нова (їхній порядок задає
 * вона). Дублікати відкидаються.
 */
function mergeOrderSeq(
  older: readonly string[] | undefined,
  newer: readonly string[] | undefined,
): string[] | undefined {
  if (!newer || newer.length === 0) return older ? [...older] : undefined;
  if (!older || older.length === 0) return [...newer];
  const inNewer = new Set(newer);
  const out = [...new Set(older.filter((id) => !inNewer.has(id)))];
  for (const id of newer) if (!out.includes(id)) out.push(id);
  return out;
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
  const orderSeq = mergeOrderSeq(older.orderSeq, newer.orderSeq);
  return {
    prefs: { ...older.prefs, ...newer.prefs },
    orderAdded: added,
    orderRemoved: [...removed],
    ...(orderSeq ? { orderSeq } : {}),
  };
}

export function applyColdPatchToOrder(
  diskOrder: readonly string[],
  patch: ColdPatch,
): string[] {
  const removed = new Set(patch.orderRemoved);
  const kept = diskOrder.filter((id) => !removed.has(id));
  const seen = new Set(kept);
  const result = [...kept, ...patch.orderAdded.filter((id) => !seen.has(id))];
  return applyOrderSeq(result, patch.orderSeq);
}

/**
 * Відомі id (ті, що є і в результаті, і в `seq`) стають у відносному порядку
 * `seq` і займають ті самі «слоти», що мали; решта лишається на своїх місцях.
 */
function applyOrderSeq(
  result: string[],
  seq: readonly string[] | undefined,
): string[] {
  if (!seq || seq.length === 0) return result;
  const present = new Set(result);
  const known = seq.filter((id, i) => present.has(id) && seq.indexOf(id) === i);
  const knownSet = new Set(known);
  let next = 0;
  return result.map((id) =>
    knownSet.has(id) ? (known[next++] as string) : id,
  );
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
