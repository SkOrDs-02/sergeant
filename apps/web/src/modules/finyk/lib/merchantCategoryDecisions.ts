/**
 * Last validated: 2026-12-14
 * Status: Active
 *
 * Локальний стор рішень моделі про категорію мерчанта (крок 5 каскаду,
 * спека `docs/work/specs/finyk-smart-categorization.md`, етап 2). Тут лежать
 * ЛИШЕ відповіді сервера на власні `resolve` цього клієнта: дзеркала
 * спільного кешу немає.
 *
 * Ключ: `normalizeMerchantKey` (той самий код, що на сервері) плюс версія
 * каталогу в самому записі; зміна `MERCHANT_MODEL_CATALOG_VERSION` робить
 * збережене застарілим. Сховище: `webKVStore` з префіксом `finyk_`, тож
 * logout-чистка прибирає його разом з рештою даних акаунта. Синхронне
 * читання, бо каскад рахується на шляху рендера (як у комори).
 *
 * Друга частина: журнал «питав о» (`asked`), щоб повторне відкриття Фініка
 * не слало про ті самі ключі щоразу. Ключ без рішення перепитується не
 * частіше ніж раз на `ASK_AGAIN_MS`.
 */
import { useMemo, useSyncExternalStore } from "react";
import {
  MERCHANT_MODEL_CATALOG_VERSION,
  merchantModelVerdict,
  type MerchantModelDecisions,
  type MerchantModelVerdict,
} from "@sergeant/finyk-domain/lib/merchantModelCategory";
import type {
  MerchantRuleIndex,
  MerchantRuleTxLike,
} from "@sergeant/finyk-domain/lib/merchantRules";
import {
  safeReadLS,
  safeWriteLS,
  webKVStore,
} from "@shared/lib/storage/storage";
import { useStorageReady } from "../../../core/db/storageReady";

export const MERCHANT_CATEGORY_DECISIONS_KEY =
  "finyk_merchant_category_decisions_v1";
export const MERCHANT_CATEGORY_ASKED_KEY = "finyk_merchant_category_asked_v1";

/** Ключ без рішення перепитується не раніше. */
export const ASK_AGAIN_MS = 6 * 60 * 60_000;
const MAX_DECISIONS = 3000;
const MAX_ASKED = 4000;

interface DecisionsRecord {
  v: number;
  d: Record<string, { c: string; f: number }>;
}

interface AskedRecord {
  v: number;
  a: Record<string, number>;
}

const listeners = new Set<() => void>();
let revision = 0;

function bump(): void {
  revision += 1;
  for (const l of listeners) l();
}

let unwatchStorage: (() => void) | null = null;

/**
 * Одна підписка на зовнішні зміни ключа (інша вкладка, перезавантаження
 * кешу SQLite) на весь застосунок, хоч хук стоїть у кожному рядку списку.
 */
function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  unwatchStorage ??= webKVStore.onChange(MERCHANT_CATEGORY_DECISIONS_KEY, bump);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && unwatchStorage) {
      unwatchStorage();
      unwatchStorage = null;
    }
  };
}

let cache: {
  revision: number;
  ready: boolean;
  value: MerchantModelDecisions | null;
} | null = null;

/** Розбір сховища раз на ревізію, а не в кожному рядку. */
function cachedDecisions(ready: boolean): MerchantModelDecisions | null {
  if (cache && cache.revision === revision && cache.ready === ready) {
    return cache.value;
  }
  const decisions = readMerchantModelDecisions();
  const value = Object.keys(decisions).length === 0 ? null : decisions;
  cache = { revision, ready, value };
  return value;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === "object" && !Array.isArray(v);
}

function trimOldest<T>(map: Record<string, T>, max: number): Record<string, T> {
  const keys = Object.keys(map);
  if (keys.length <= max) return map;
  const out: Record<string, T> = {};
  for (const k of keys.slice(keys.length - max)) out[k] = map[k] as T;
  return out;
}

export function readMerchantModelDecisions(): MerchantModelDecisions {
  const raw = safeReadLS<unknown>(MERCHANT_CATEGORY_DECISIONS_KEY);
  if (!isPlainObject(raw) || raw["v"] !== MERCHANT_MODEL_CATALOG_VERSION)
    return {};
  const d = raw["d"];
  if (!isPlainObject(d)) return {};
  const out: Record<string, { categoryId: string; confidence: number }> = {};
  for (const [k, v] of Object.entries(d)) {
    if (!k || !isPlainObject(v)) continue;
    const c = v["c"];
    const f = v["f"];
    if (typeof c === "string" && c && typeof f === "number") {
      out[k] = { categoryId: c, confidence: f };
    }
  }
  return out;
}

export function readAskedAt(): Record<string, number> {
  const raw = safeReadLS<unknown>(MERCHANT_CATEGORY_ASKED_KEY);
  if (!isPlainObject(raw) || raw["v"] !== MERCHANT_MODEL_CATALOG_VERSION)
    return {};
  const a = raw["a"];
  if (!isPlainObject(a)) return {};
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(a)) {
    if (k && typeof v === "number") out[k] = v;
  }
  return out;
}

export function recordMerchantModelDecisions(
  entries: ReadonlyArray<{
    merchantKey: string;
    categoryId: string;
    confidence: number;
  }>,
): void {
  if (entries.length === 0) return;
  const raw = safeReadLS<unknown>(MERCHANT_CATEGORY_DECISIONS_KEY);
  const d: DecisionsRecord["d"] =
    isPlainObject(raw) &&
    raw["v"] === MERCHANT_MODEL_CATALOG_VERSION &&
    isPlainObject(raw["d"])
      ? (raw["d"] as DecisionsRecord["d"])
      : {};
  let changed = false;
  for (const e of entries) {
    if (!e.merchantKey || !e.categoryId) continue;
    const cur = d[e.merchantKey];
    if (cur && cur.c === e.categoryId && cur.f === e.confidence) continue;
    delete d[e.merchantKey];
    d[e.merchantKey] = { c: e.categoryId, f: e.confidence };
    changed = true;
  }
  if (!changed) return;
  const record: DecisionsRecord = {
    v: MERCHANT_MODEL_CATALOG_VERSION,
    d: trimOldest(d, MAX_DECISIONS),
  };
  safeWriteLS(MERCHANT_CATEGORY_DECISIONS_KEY, record);
  bump();
}

export function markMerchantsAsked(keys: readonly string[], now: number): void {
  if (keys.length === 0) return;
  const a = readAskedAt();
  for (const k of keys) {
    if (!k) continue;
    delete a[k];
    a[k] = now;
  }
  const record: AskedRecord = {
    v: MERCHANT_MODEL_CATALOG_VERSION,
    a: trimOldest(a, MAX_ASKED),
  };
  safeWriteLS(MERCHANT_CATEGORY_ASKED_KEY, record);
}

/**
 * Реактивні рішення моделі для `withMerchantRuleOverrides`. `null`, поки
 * рішень немає: викликач не інвалідує мемо даремно.
 */
export function useMerchantModelDecisions(): MerchantModelDecisions | null {
  const ready = useStorageReady();
  const rev = useSyncExternalStore(
    subscribe,
    () => revision,
    () => revision,
  );
  // `rev` це тригер перечитування; саме значення бере модульний кеш.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => cachedDecisions(ready), [ready, rev]);
}

/**
 * Що каже модель про одну операцію (рядок списку, аркуш деталей). `null`,
 * коли рішення немає або сильніший доказ уже дав категорію.
 */
export function useMerchantModelVerdict(
  tx: MerchantRuleTxLike,
  overrideCatId: string | null | undefined,
  merchantRules: MerchantRuleIndex | null | undefined,
  customCategories: readonly unknown[] | undefined,
): MerchantModelVerdict | null {
  const decisions = useMerchantModelDecisions();
  return merchantModelVerdict(
    tx,
    decisions,
    overrideCatId,
    merchantRules,
    customCategories ?? [],
  );
}

/** Лише для тестів. */
export function __resetMerchantCategoryDecisionsForTests(): void {
  revision = 0;
  cache = null;
  listeners.clear();
  unwatchStorage?.();
  unwatchStorage = null;
}
