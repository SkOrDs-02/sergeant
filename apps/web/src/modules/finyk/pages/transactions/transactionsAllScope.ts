/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Режим «Шукати в усіх місяцях» в «Операціях» (`scope=all`, IW1): список і
 * пошук по всіх ЛОКАЛЬНО наявних операціях. Нічого не вантажить із мережі:
 * ручні записи за весь час плюс банк із SQLite-дзеркала й тих зрізів, що
 * вже в памʼяті сторінки (`realTx` поточного місяця, `historyTx` останнього
 * відкритого). Дзеркало несе лише те, що вже синхронізовано, тож вікно
 * пошуку чесно описує `loadedFromDayKey`.
 */
import type {
  Transaction,
  TxSplitsMap,
} from "@sergeant/finyk-domain/domain/types";
import { txTimeMs } from "@sergeant/finyk-domain/lib/transactions";
import { getKyivDayKey } from "@shared/lib/time/kyivTime";
import { computeDaySummary, type DaySummary } from "./transactionsLib";

/** Банк з усіх локальних джерел без повторів (пізніше джерело перекриває раніше). */
export function mergeLocalBankTransactions(
  ...sources: ReadonlyArray<readonly Transaction[]>
): Transaction[] {
  const byId = new Map<string, Transaction>();
  for (const list of sources) for (const tx of list) byId.set(tx.id, tx);
  return [...byId.values()];
}

/**
 * Київський день найранішої БАНКІВСЬКОЇ операції серед `list`; `null`, коли
 * банківських операцій немає (ручні записи не показують, що історія банку
 * обмежена).
 */
export function earliestBankDayKey(
  list: readonly Transaction[],
): string | null {
  let earliest = Number.POSITIVE_INFINITY;
  for (const tx of list) {
    if (tx._manual || tx.manual) continue;
    const ms = txTimeMs(tx.time);
    if (Number.isFinite(ms) && ms > 0 && ms < earliest) earliest = ms;
  }
  return Number.isFinite(earliest) ? getKyivDayKey(earliest) : null;
}

/** `YYYY-MM` київського дня групи. */
export function monthKeyOfDay(dayKey: string): string {
  return dayKey.slice(0, 7);
}

/**
 * Підсумок кожного місяця за днями груп: сума й лічильник рахуються тим самим
 * `computeDaySummary`, що й день, тож виключені зі статистики й розбиті
 * операції впливають однаково.
 */
export function computeMonthSummaries(
  groups: ReadonlyArray<{ key: string; items: readonly Transaction[] }>,
  opts: {
    excludedTxIds: ReadonlySet<string>;
    txSplits: TxSplitsMap;
  },
): Record<string, DaySummary> {
  const byMonth = new Map<string, Transaction[]>();
  for (const g of groups) {
    const key = monthKeyOfDay(g.key);
    const bucket = byMonth.get(key) ?? [];
    bucket.push(...g.items);
    byMonth.set(key, bucket);
  }
  const out: Record<string, DaySummary> = {};
  for (const [key, items] of byMonth) {
    out[key] = computeDaySummary(items, opts);
  }
  return out;
}
