/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Що людина змінила ПІСЛЯ першого читання диска (ревʼю 2026-11-29, N3).
 *
 * AI-CONTEXT: патч із журналу минулого запуску (`seedRoutineColdPatch`) може
 * дістатись реплею вже після читання диска. Він старший за будь-який вибір
 * цієї сесії, тож не має перекривати ключі prefs і id порядку, які людина
 * змінила після читання: старий намір інакше відкочував би новіший. Тут лише
 * множини торкнутих ключів, без значень (значення живуть у кеші).
 */
import type { ColdPatch } from "./sqliteColdMerge.js";

const prefKeys = new Set<string>();
const orderIds = new Set<string>();
let orderSeqTouched = false;

/** Запамʼятати, що саме змінив перехід (після читання диска). */
export function noteTouchedAfterLoad(change: ColdPatch): void {
  for (const key of Object.keys(change.prefs)) prefKeys.add(key);
  for (const id of change.orderAdded) orderIds.add(id);
  for (const id of change.orderRemoved) orderIds.add(id);
  if (change.orderSeq && change.orderSeq.length > 0) orderSeqTouched = true;
}

/** Явний вибір pref, навіть рівний тому, що вже в кеші (різниця його не бачить). */
export function noteTouchedPrefAfterLoad(key: string): void {
  prefKeys.add(key);
}

/** Патч без ключів і id, які людина вже змінила після читання диска. */
export function dropTouchedFromPatch(patch: ColdPatch): ColdPatch {
  const prefs: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(patch.prefs)) {
    if (!prefKeys.has(key)) prefs[key] = value;
  }
  return {
    prefs,
    orderAdded: patch.orderAdded.filter((id) => !orderIds.has(id)),
    orderRemoved: patch.orderRemoved.filter((id) => !orderIds.has(id)),
    ...(patch.orderSeq && !orderSeqTouched ? { orderSeq: patch.orderSeq } : {}),
  };
}

export function resetColdPatchTouched(): void {
  prefKeys.clear();
  orderIds.clear();
  orderSeqTouched = false;
}
