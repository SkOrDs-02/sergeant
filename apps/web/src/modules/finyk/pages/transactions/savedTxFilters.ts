/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Збережені фільтри «Операцій» (IW1): назва плюс набір «вкладка-тип або
 * категорія, сума, рахунок, тег, діапазон дат». Лише на пристрої, без синку:
 * канон §4 свідомо не підключає `finyk_tx_filters` до синку, а набір фільтрів
 * не дані, які шкода втратити. Ключ локальний для модуля, як
 * `finyk_receipt_links_v1` і відмови переказів, у `STORAGE_KEYS` не заведений:
 * він же потрапив би до списку ключів синку.
 */
import { safeReadLS, safeWriteLS } from "@shared/lib/storage/storage";
import type { TxAdvancedFilters } from "./transactionAdvancedFilters";

export const SAVED_TX_FILTERS_KEY = "finyk_saved_tx_filters_v1";
export const SAVED_TX_FILTERS_MAX = 12;

export interface SavedTxFilterRange {
  fromKey: string;
  toKey: string;
}

export interface SavedTxFilter {
  id: string;
  name: string;
  /** Вкладка-тип (`all`/`expense`/`income`/`credit`) або id категорії. */
  tab: string;
  advanced: TxAdvancedFilters;
  range: SavedTxFilterRange | null;
}

/** Що саме зберігається і що застосовується назад. */
export type TxFilterSnapshot = Omit<SavedTxFilter, "id" | "name">;

const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;

function numOrNull(v: unknown): number | null {
  return typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : null;
}

function strOrNull(v: unknown): string | null {
  return typeof v === "string" && v !== "" ? v : null;
}

function parseEntry(raw: unknown): SavedTxFilter | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const id = strOrNull(r["id"]);
  const name = strOrNull(r["name"]);
  if (!id || !name) return null;
  const adv = (r["advanced"] ?? {}) as Record<string, unknown>;
  const rangeRaw = r["range"] as Record<string, unknown> | null | undefined;
  const from = rangeRaw?.["fromKey"];
  const to = rangeRaw?.["toKey"];
  const range =
    typeof from === "string" &&
    typeof to === "string" &&
    DAY_KEY.test(from) &&
    DAY_KEY.test(to) &&
    from <= to
      ? { fromKey: from, toKey: to }
      : null;
  return {
    id,
    name,
    tab: strOrNull(r["tab"]) ?? "all",
    advanced: {
      minKop: numOrNull(adv["minKop"]),
      maxKop: numOrNull(adv["maxKop"]),
      accountKey: strOrNull(adv["accountKey"]),
      tagKey: strOrNull(adv["tagKey"]),
    },
    range,
  };
}

export function readSavedTxFilters(): SavedTxFilter[] {
  const raw = safeReadLS<unknown>(SAVED_TX_FILTERS_KEY, []);
  if (!Array.isArray(raw)) return [];
  const out: SavedTxFilter[] = [];
  for (const item of raw) {
    const parsed = parseEntry(item);
    if (parsed) out.push(parsed);
  }
  return out.slice(0, SAVED_TX_FILTERS_MAX);
}

export function writeSavedTxFilters(list: readonly SavedTxFilter[]): void {
  safeWriteLS(SAVED_TX_FILTERS_KEY, list.slice(0, SAVED_TX_FILTERS_MAX));
}

/** Чи є в знімку хоч одна умова: порожній фільтр зберігати нема сенсу. */
export function snapshotHasConditions(s: TxFilterSnapshot): boolean {
  return (
    s.tab !== "all" ||
    s.range !== null ||
    s.advanced.minKop !== null ||
    s.advanced.maxKop !== null ||
    s.advanced.accountKey !== null ||
    s.advanced.tagKey !== null
  );
}

export function sameSnapshot(
  a: TxFilterSnapshot,
  b: TxFilterSnapshot,
): boolean {
  return (
    a.tab === b.tab &&
    a.advanced.minKop === b.advanced.minKop &&
    a.advanced.maxKop === b.advanced.maxKop &&
    a.advanced.accountKey === b.advanced.accountKey &&
    a.advanced.tagKey === b.advanced.tagKey &&
    a.range?.fromKey === b.range?.fromKey &&
    a.range?.toKey === b.range?.toKey
  );
}

/** Додає фільтр; той самий підпис без регістру замінюється, а не дублюється. */
export function addSavedFilter(
  list: readonly SavedTxFilter[],
  entry: SavedTxFilter,
): SavedTxFilter[] {
  const key = entry.name.trim().toLocaleLowerCase("uk");
  const rest = list.filter((f) => f.name.toLocaleLowerCase("uk") !== key);
  return [...rest, entry].slice(-SAVED_TX_FILTERS_MAX);
}
