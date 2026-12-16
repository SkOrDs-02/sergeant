/**
 * Last validated: 2026-12-16
 * Status: Active
 *
 * Журнал записів сесії на LS-фолбеку (SQLite не піднявся, напр. 404 чанка
 * після деплою). `webKVStore` тоді пише в localStorage, а наступний успішний
 * `bootstrapKvStore()` переносить саме ці ключі в SQLite і прибирає їх з LS;
 * решту LS (сторонні ключі, LS-копії модулів) не чіпає.
 *
 * Окремий модуль, а не частина `kvStoreBoot.ts`: десятки тестів мокають
 * `kvStoreBoot` цілком, і `storage.ts` не мусить залежати від їхніх фабрик.
 */

/** LS-ключ із переліком KV-ключів, записаних фолбек-сесією. */
export const KV_LS_FALLBACK_JOURNAL_KEY = "sergeant.kvLsFallbackKeys.v1";

/** `true`, коли бут цієї сторінки впав і `webKVStore` пише в LS. */
let lsFallbackSession = false;

/** Ставить `bootstrapKvStore()` за результатом буту. */
export function setLsFallbackSession(active: boolean): void {
  lsFallbackSession = active;
}

export function readLsFallbackJournal(ls: Storage): string[] {
  try {
    const parsed: unknown = JSON.parse(
      ls.getItem(KV_LS_FALLBACK_JOURNAL_KEY) ?? "[]",
    );
    return Array.isArray(parsed)
      ? parsed.filter((k): k is string => typeof k === "string")
      : [];
  } catch {
    return [];
  }
}

/**
 * Кличе `webKVStore`, коли запис пішов у LS. Журналить ключ лише в сесії,
 * де бут уже впав: запис до кінця буту читав порожній LS і не мусить
 * перемагати значення з SQLite.
 */
export function noteLsFallbackWrite(key: string): void {
  if (!lsFallbackSession || key === KV_LS_FALLBACK_JOURNAL_KEY) return;
  const ls = (globalThis as { localStorage?: Storage }).localStorage;
  if (!ls) return;
  try {
    const keys = readLsFallbackJournal(ls);
    if (keys.includes(key)) return;
    keys.push(key);
    ls.setItem(KV_LS_FALLBACK_JOURNAL_KEY, JSON.stringify(keys));
  } catch {
    /* квота або вимкнений LS: запис просто не перенесеться */
  }
}
