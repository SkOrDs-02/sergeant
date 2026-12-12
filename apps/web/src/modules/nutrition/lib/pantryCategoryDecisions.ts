/**
 * Last validated: 2026-12-11
 * Status: Active
 *
 * Рівень 2 категоризації комори: локальний стор рішень кешу
 * (`docs/work/specs/pantry-categorization-ai.md` § Фаза Б, §3 і «Стан
 * виконання»). Тут лежать ЛИШЕ відповіді сервера на власні `resolve` цього
 * клієнта: повного дзеркала спільного кешу немає свідомо (вільні назви несуть
 * персональні дані).
 *
 * Ключ запису: `name_norm` (`buildProductSearchKey`, та сама нормалізація,
 * що й на сервері) плюс версія каталогу. Версія лежить у самому записі
 * сховища: зміна `FOOD_CATALOG_VERSION` робить усе збережене застарілим і
 * сховище читається порожнім. Рішення застосовується мовчки (§8).
 *
 * Сховище: `webKVStore` через `safeReadLS`/`safeWriteLS`, ключ із префіксом
 * `nutrition_`, тож logout-чистка (`purgeLocalData`) його прибирає разом
 * з рештою локальних даних акаунта. Чому не IndexedDB: рівень 2 читається
 * СИНХРОННО на шляху рендера комори, а IDB асинхронний; новий стор у
 * `sergeant-db` ще й вимагає піднімати версію БД усього застосунку.
 *
 * Друга частина: множина «вже питав» (`asked`). Вона переживає сесії, щоб
 * повторне відкриття комори не накручувало лічильник зустрічей на сервері
 * (поріг промоції 3, §4): без `poll` про назву питаємо рівно один раз.
 */
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { buildProductSearchKey } from "@sergeant/shared";
import { FOOD_CATALOG_VERSION } from "@sergeant/nutrition-domain";
import {
  safeReadLS,
  safeWriteLS,
  webKVStore,
} from "@shared/lib/storage/storage";
import { useStorageReady } from "../../../core/db/storageReady";

export const PANTRY_CATEGORY_DECISIONS_KEY =
  "nutrition_pantry_category_decisions_v1";
export const PANTRY_CATEGORY_ASKED_KEY = "nutrition_pantry_category_asked_v1";

/** Стеля записів: найстаріші витісняються (порядок вставки). */
const MAX_DECISIONS = 2000;
const MAX_ASKED = 4000;

interface DecisionsRecord {
  v: number;
  d: Record<string, string>;
}

/** `p` це скільки разів уже опитували `pending` з `poll: true` (персистентно). */
export interface AskedEntry {
  at: number;
  p: number;
}

interface AskedRecord {
  v: number;
  a: Record<string, AskedEntry>;
}

const listeners = new Set<() => void>();
let revision = 0;

function bump(): void {
  revision += 1;
  for (const l of listeners) l();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === "object" && !Array.isArray(v);
}

/** Ключ запису для назви; порожній рядок означає «ключа немає». */
export function decisionKey(name: unknown): string {
  return buildProductSearchKey(name);
}

export function readDecisions(): Record<string, string> {
  const raw = safeReadLS<unknown>(PANTRY_CATEGORY_DECISIONS_KEY);
  if (!isPlainObject(raw) || raw["v"] !== FOOD_CATALOG_VERSION) return {};
  const d = raw["d"];
  if (!isPlainObject(d)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(d)) {
    if (k && typeof v === "string" && v) out[k] = v;
  }
  return out;
}

export function readAsked(): Record<string, AskedEntry> {
  const raw = safeReadLS<unknown>(PANTRY_CATEGORY_ASKED_KEY);
  if (!isPlainObject(raw) || raw["v"] !== FOOD_CATALOG_VERSION) return {};
  const a = raw["a"];
  if (!isPlainObject(a)) return {};
  const out: Record<string, AskedEntry> = {};
  for (const [k, v] of Object.entries(a)) {
    if (!k || !isPlainObject(v)) continue;
    const at = v["at"];
    const p = v["p"];
    if (typeof at === "number" && typeof p === "number") out[k] = { at, p };
  }
  return out;
}

function trimOldest<T>(map: Record<string, T>, max: number): Record<string, T> {
  const keys = Object.keys(map);
  if (keys.length <= max) return map;
  const out: Record<string, T> = {};
  for (const k of keys.slice(keys.length - max)) out[k] = map[k] as T;
  return out;
}

/**
 * Записує рішення сервера. `entries` це пари `nameNorm → categoryId`; ключ
 * береться від сервера (його `nameNorm`), бо саме ним ми потім і шукаємо.
 */
export function recordDecisions(
  entries: ReadonlyArray<{ nameNorm: string; categoryId: string }>,
): void {
  if (entries.length === 0) return;
  const d = readDecisions();
  let changed = false;
  for (const e of entries) {
    if (!e.nameNorm || !e.categoryId) continue;
    if (d[e.nameNorm] === e.categoryId) continue;
    // Перезапис переносить ключ в кінець, тож витісняються найдавніші.
    delete d[e.nameNorm];
    d[e.nameNorm] = e.categoryId;
    changed = true;
  }
  if (!changed) return;
  const record: DecisionsRecord = {
    v: FOOD_CATALOG_VERSION,
    d: trimOldest(d, MAX_DECISIONS),
  };
  safeWriteLS(PANTRY_CATEGORY_DECISIONS_KEY, record);
  bump();
}

/** Позначає назви як «уже питав» (перше питання без `poll` більше не шлеться). */
export function markAsked(nameNorms: readonly string[], now: number): void {
  if (nameNorms.length === 0) return;
  const a = readAsked();
  let changed = false;
  for (const k of nameNorms) {
    if (!k || a[k]) continue;
    a[k] = { at: now, p: 0 };
    changed = true;
  }
  if (!changed) return;
  const record: AskedRecord = {
    v: FOOD_CATALOG_VERSION,
    a: trimOldest(a, MAX_ASKED),
  };
  safeWriteLS(PANTRY_CATEGORY_ASKED_KEY, record);
}

/** Додає опитування `pending` назвам; персистентний лічильник тримає стелю. */
export function bumpPolls(nameNorms: readonly string[]): void {
  if (nameNorms.length === 0) return;
  const a = readAsked();
  let changed = false;
  for (const k of nameNorms) {
    const cur = a[k];
    if (cur) {
      a[k] = { at: cur.at, p: cur.p + 1 };
      changed = true;
    }
  }
  if (!changed) return;
  const record: AskedRecord = { v: FOOD_CATALOG_VERSION, a };
  safeWriteLS(PANTRY_CATEGORY_ASKED_KEY, record);
}

/**
 * Реактивний пошук рішення за назвою для `groupItemsByCategory`. Перечитує
 * сховище, коли воно стало готовим (`useStorageReady`: до bootstrap `kv_store`
 * читається сирий `localStorage`, де ключа ще немає) і коли зʼявилось нове
 * рішення. Повертає `undefined`, поки рішень немає, щоб викликач міг не
 * інвалідувати мемо даремно.
 */
export function useCategoryDecisionLookup():
  ((name: string) => string | undefined) | undefined {
  const ready = useStorageReady();
  const rev = useSyncExternalStore(
    subscribe,
    () => revision,
    () => revision,
  );
  // Зовнішня зміна ключа (інша вкладка, перезавантаження SQLite-кешу після
  // буту) теж перечитує рішення.
  useEffect(() => webKVStore.onChange(PANTRY_CATEGORY_DECISIONS_KEY, bump), []);
  return useMemo(() => {
    const decisions = readDecisions();
    if (Object.keys(decisions).length === 0) return undefined;
    return (name: string) => {
      const key = decisionKey(name);
      return key ? decisions[key] : undefined;
    };
    // `ready` і `rev` це тригери перечитування, самі в замиканні не потрібні.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, rev]);
}

/** Лише для тестів: скидає лічильник ревізій і слухачів. */
export function __resetPantryCategoryDecisionsForTests(): void {
  revision = 0;
  listeners.clear();
}
