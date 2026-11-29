/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Злиття «запису в холодний кеш» із першим знімком диска.
 *
 * AI-CONTEXT: write-through (`routineStorage.writeThroughRoutineCaches`)
 * «гріє» кеш новим станом, навіть коли read-boot ще не прочитав диск. Тоді
 * «стан» складено поверх порожнього: у ньому лише нова звичка, порядок
 * `["new"]` і дефолтні prefs. Старий reader відкидав знімок диска (запис у
 * польоті) або затирав ним новий запис (boot встиг раніше), і людина втрачала
 * видимість наявних звичок на сесію, а dual-write записував порядок `["new"]`
 * і дефолтний блоб prefs поверх справжніх (знахідка ревʼю 2026-11-29, P3/P3b).
 *
 * Правило: до першого читання диска «мій» стан, це ЗМІНА щодо порожнього
 * (`defaultRoutineState`), бо людина не бачила нічого, а отже нічого не
 * видаляла й не переставляла. Тому злиття адитивне: сутності обʼєднуються за
 * id (моє перемагає), нотатки/пропуски/лічильники зливаються по ключах, порядок
 * = диск + мої нові id, prefs = диск + ключі, що відрізняються від дефолту.
 *
 * Whole-blob рядки (`routine_habit_order`, `routine_prefs`) dual-write уже міг
 * записати з порожньої бази; для них `computeColdRebaseCorrection` дає пару
 * `prev → next`, диф якої виправляє лише ці два рядки.
 */
import { defaultRoutineState, type Habit } from "@sergeant/routine-domain";
import type { SqliteRoutineStateCache } from "./sqliteReader.js";

type StateFields = Omit<SqliteRoutineStateCache, "refreshedAt">;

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

function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Ключі prefs, які людина змінила щодо дефолту (решту бере диск). */
function changedPrefs(mine: StateFields["prefs"]): StateFields["prefs"] {
  const defaults = defaultRoutineState().prefs as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(mine as Record<string, unknown>)) {
    if (!(key in defaults) || !sameJson(value, defaults[key])) {
      out[key] = value;
    }
  }
  return out as StateFields["prefs"];
}

export function mergeColdWriteOverDisk(
  disk: StateFields,
  mine: StateFields,
): StateFields {
  const diskOrder = disk.habitOrder;
  const seen = new Set(diskOrder);
  return {
    habits: mergeById<Habit>(disk.habits, mine.habits),
    tags: mergeById(disk.tags, mine.tags),
    categories: mergeById(disk.categories, mine.categories),
    prefs: { ...disk.prefs, ...changedPrefs(mine.prefs) },
    habitOrder: [
      ...diskOrder,
      ...mine.habitOrder.filter((id) => !seen.has(id)),
    ],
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
 * Пара станів, диф якої виправляє лише whole-blob рядки, які холодний запис міг
 * затерти. «Що вже лежить у SQLite» = моє значення, якщо воно відрізнялось від
 * порожнього стану (тоді dual-write його записав), інакше диск. Сутності в
 * `prev` беремо зі злитого стану: вони або вже на диску, або дійшли своїми
 * опами, тож їм корекція не потрібна.
 */
export function computeColdRebaseCorrection(
  merged: StateFields,
  mine: StateFields,
): ColdRebaseCorrection | null {
  const empty = defaultRoutineState();
  const orderWritten = !sameJson(mine.habitOrder, empty.habitOrder ?? []);
  const prefsWritten = !sameJson(mine.prefs, empty.prefs);
  const prev: StateFields = {
    ...merged,
    habitOrder: orderWritten ? mine.habitOrder : merged.habitOrder,
    prefs: prefsWritten ? mine.prefs : merged.prefs,
  };
  const orderDiffers = !sameJson(prev.habitOrder, merged.habitOrder);
  const prefsDiffers = !sameJson(prev.prefs, merged.prefs);
  return orderDiffers || prefsDiffers ? { prev, next: merged } : null;
}
