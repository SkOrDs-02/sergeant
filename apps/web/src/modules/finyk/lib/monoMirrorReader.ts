/**
 * SQLite read path for the Mono cache mirror (PR #038).
 *
 * Mirrors the structure of `sqliteReader.ts` (PR #037) — a plain JS
 * cache + an async refresh helper. Consumers (currently the web
 * `useMonobankWebhook` hook) overlay their in-memory state from the
 * cache when the `feature.finyk.sqlite_v2.mono_mirror` flag is on.
 *
 * The cache only carries the slices we actually overlay back into
 * the hook today (`transactions`, `accounts`); historical snapshot
 * rows (`finyk_mono_account_snapshots`) are written but not read
 * here — analytics / dashboards consume them directly.
 *
 * Dual-write teardown (Phase 3): all production readers that previously
 * read from `finyk_tx_cache` / `finyk_info_cache` LS keys now consume
 * this module instead. The last-non-empty-transactions fallback preserves
 * `finykSubscriptionCalendar` subscription-date data during empty
 * transitional refreshes (mirrors the old `finyk_tx_cache_last_good` key).
 */

import type { SqliteMigrationClient } from "@sergeant/db-schema/migrate/sqlite";
import type { Transaction } from "@sergeant/finyk-domain/domain/types";
import { STORAGE_KEYS } from "@sergeant/shared";
import { safeReadLS } from "@shared/lib/storage/storage";
import { getCachedFinykSqliteState } from "./sqliteReader";

interface MonoAccountCacheEntry {
  id: string;
  [k: string]: unknown;
}

export interface SqliteMonoMirrorCache {
  /** Mirrored Mono transactions, sorted newest → oldest by `mono_time`. */
  transactions: Transaction[];
  /** Mirrored Mono accounts (current state, no history). */
  accounts: MonoAccountCacheEntry[];
  /** ISO timestamp of the last successful refresh, or `null`. */
  refreshedAt: string | null;
}

const EMPTY_CACHE: SqliteMonoMirrorCache = {
  transactions: [],
  accounts: [],
  refreshedAt: null,
};

let cache: SqliteMonoMirrorCache = EMPTY_CACHE;

// DCRUD-007b (mirror of ./sqliteReader.ts): a refresh that started
// earlier but finished later must not clobber a newer snapshot.
let refreshSeq = 0;
let publishedSeq = 0;
/** Користувач, чиї дані зараз у `cache` (null: порожній або засіяний тестом). */
let cacheUserId: string | null = null;

/**
 * Last-non-empty snapshot of transactions. Preserved across refreshes so
 * that a transitional empty refresh (e.g. page load before the first
 * Monobank fetch) does not erase subscription-calendar subscription data.
 * Cleared only by `clearFinykMonoMirrorCache` (test isolation).
 */
let lastGoodTransactions: Transaction[] = [];

/** Sync getter used by the read overlay inside the hook. */
export function getCachedFinykMonoMirrorState(): SqliteMonoMirrorCache {
  return cache;
}

/**
 * Sync getter with automatic last-non-empty-transactions fallback.
 *
 * Returns the current cache, but when `transactions` is empty and a
 * previous non-empty snapshot exists, substitutes the last-good list.
 * Use this wherever an empty transitional state would degrade UX
 * (e.g. `finykSubscriptionCalendar` — subscription dates are derived
 * from historical transactions and must survive cold-start refreshes).
 */
export function getCachedFinykMonoMirrorStateWithLastGood(): SqliteMonoMirrorCache {
  if (cache.transactions.length > 0) return cache;
  if (lastGoodTransactions.length === 0) return cache;
  return { ...cache, transactions: lastGoodTransactions };
}

/**
 * Транзакції рахунків, вимкнених тумблером «Враховувати картку»
 * (`finyk_hidden`), не мають потрапляти в жодну user-facing поверхню.
 *
 * AI-CONTEXT: фільтр живе на ДВОХ ярусах. Модуль Фінік фільтрує свій
 * merged-стрім у `useUnifiedFinanceData` (реактивно, зі стейту). Всі
 * решта споживачів дзеркала (HubChat-контекст, recommendationEngine,
 * chat-actions, hub-пошук/картки, підписки Рутини) читають кеш синхронно
 * поза React — для них visible-геттери нижче. Сирі геттери лишаються
 * для ingest-шляху (`useMonobankWebhook` overlay-ить кеш назад у стейт —
 * фільтрація там зробила б приховані картки невідновними) і для
 * повного експорту даних (`exportHandler`).
 *
 * AI-CONTEXT (bug 2026-08-09): список читається з SQLite, а НЕ з
 * `finyk_hidden` — той ключ tombstoned (Stage 8 PR #057k), у нього більше
 * ніхто не пише, і residual-import дренає його на буті. Читання лише з LS
 * робило фільтр беззубим: вимкнена тумблером картка все одно потрапляла в
 * тижневий дайджест і в решту синхронних споживачів. LS лишається
 * fallback-ом рівно поки SQLite-кеш холодний.
 */
function readHiddenAccountIds(): string[] {
  const cache = getCachedFinykSqliteState();
  if (cache.refreshedAt !== null) return cache.hiddenAccounts;
  return safeReadLS<string[]>(STORAGE_KEYS.FINYK_HIDDEN, []) ?? [];
}

function filterHiddenAccountTx(txs: Transaction[]): Transaction[] {
  const hidden = new Set(readHiddenAccountIds());
  if (hidden.size === 0) return txs;
  return txs.filter((t) => {
    const accountId = t._accountId ?? t.accountId;
    return typeof accountId !== "string" || !hidden.has(accountId);
  });
}

/** Як `getCachedFinykMonoMirrorState`, але без транзакцій прихованих карток. */
export function getVisibleFinykMonoMirrorState(): SqliteMonoMirrorCache {
  const raw = getCachedFinykMonoMirrorState();
  const transactions = filterHiddenAccountTx(raw.transactions);
  return transactions === raw.transactions ? raw : { ...raw, transactions };
}

/** Як `getCachedFinykMonoMirrorStateWithLastGood`, але без прихованих карток. */
export function getVisibleFinykMonoMirrorStateWithLastGood(): SqliteMonoMirrorCache {
  const raw = getCachedFinykMonoMirrorStateWithLastGood();
  const transactions = filterHiddenAccountTx(raw.transactions);
  return transactions === raw.transactions ? raw : { ...raw, transactions };
}

/**
 * Скидає памʼятний кеш дзеркала після того, як рядки з SQLite видалено
 * (`clearMonoMirror`). На відміну від `clearFinykMonoMirrorCache` (тільки для
 * тестів) це продакшн-шлях: також скидає `lastGoodTransactions` (інакше
 * `...WithLastGood` повертав би видалені операції) і «закриває» усі
 * перечитування, що вже летять, щоб їхній запізнілий результат не
 * повернув видалене.
 */
export function dropFinykMonoMirrorCache(): void {
  cache = EMPTY_CACHE;
  cacheUserId = null;
  lastGoodTransactions = [];
  refreshSeq += 1;
  publishedSeq = refreshSeq;
}

/** Test-only escape hatch: clears the cache between specs. */
export function clearFinykMonoMirrorCache(): void {
  cache = EMPTY_CACHE;
  cacheUserId = null;
  lastGoodTransactions = [];
  refreshSeq = 0;
  publishedSeq = 0;
}

/** Test-only: seed the in-memory mirror without SQLite I/O. */
export function __setFinykMonoMirrorCacheForTests(
  partial: Partial<SqliteMonoMirrorCache>,
): void {
  cache = {
    transactions: partial.transactions ?? [],
    accounts: partial.accounts ?? [],
    refreshedAt:
      partial.refreshedAt === undefined
        ? partial.transactions?.length
          ? // eslint-disable-next-line no-restricted-syntax -- test-only refreshedAt stamp
            new Date().toISOString()
          : null
        : partial.refreshedAt,
  };
  if (cache.transactions.length > 0) {
    lastGoodTransactions = cache.transactions;
  }
}

interface TxRow extends Record<string, unknown> {
  data_json: string;
  mono_time: number;
}

interface AccountRow extends Record<string, unknown> {
  data_json: string;
}

function parseJson<T>(json: string, fallback: T): T {
  try {
    return JSON.parse(json) as T;
  } catch {
    return fallback;
  }
}

/**
 * Підказка «пакет, щойно записаний у SQLite, нічого не змінив»: тоді повне
 * перечитування і парсинг дзеркала зайві.
 */
export interface MonoMirrorRefreshHint {
  /** Записані операції: збіг із кешем за id і JSON означає «без змін». */
  transactions?: ReadonlyArray<Transaction>;
  /** Записані рахунки: те саме за id і JSON. */
  accounts?: ReadonlyArray<{ id: string; [k: string]: unknown }>;
  /** Видалені рахунки: без операцій цих рахунків у кеші видалення порожнє. */
  deletedAccountIds?: ReadonlyArray<string>;
  /** Видалені операції (надгробки): кеш, що ще тримає їх, перечитується. */
  deletedTransactionIds?: ReadonlyArray<string>;
}

function jsonSame(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Чи кеш уже містить усе, що описує підказка (тоді refresh можна пропустити). */
function cacheAlreadyHolds(
  hint: MonoMirrorRefreshHint,
  userId: string,
): boolean {
  if (cache.refreshedAt === null) return false;
  // Кеш чужого користувача (зміна акаунта в тій самій вкладці) не «тримає».
  if (cacheUserId !== userId) return false;
  // Інше перечитування ще в дорозі: кеш може скоро змінитись, пропуск небезпечний.
  if (refreshSeq !== publishedSeq) return false;
  const { transactions, accounts, deletedAccountIds, deletedTransactionIds } =
    hint;
  const hasBatch =
    (transactions?.length ?? 0) > 0 ||
    (accounts?.length ?? 0) > 0 ||
    (deletedAccountIds?.length ?? 0) > 0 ||
    (deletedTransactionIds?.length ?? 0) > 0;
  if (!hasBatch) return false;

  if (transactions && transactions.length > 0) {
    const byId = new Map<string, Transaction>();
    for (const t of cache.transactions) byId.set(t.id, t);
    for (const t of transactions) {
      if (!t.id) continue;
      const cached = byId.get(t.id);
      if (!cached || !jsonSame(cached, t)) return false;
    }
  }
  if (accounts && accounts.length > 0) {
    const byId = new Map<string, MonoAccountCacheEntry>();
    for (const a of cache.accounts) byId.set(a.id, a);
    for (const a of accounts) {
      if (!a.id) continue;
      const cached = byId.get(a.id);
      if (!cached || !jsonSame(cached, a)) return false;
    }
  }
  if (deletedAccountIds && deletedAccountIds.length > 0) {
    const gone = new Set(deletedAccountIds);
    for (const t of cache.transactions) {
      const accountId = t.accountId ?? "";
      if (gone.has(accountId)) return false;
    }
  }
  if (deletedTransactionIds && deletedTransactionIds.length > 0) {
    const gone = new Set(deletedTransactionIds);
    for (const t of cache.transactions) {
      if (gone.has(t.id)) return false;
    }
  }
  return true;
}

/**
 * Refresh the Mono mirror cache from SQLite.
 *
 * Both queries run in parallel; failures bubble up so the caller (the
 * boot helper) can swallow them and fall back to LS reads.
 *
 * З `hint` перечитування пропускається (повертається той самий обʼєкт кешу),
 * якщо кеш уже збігається з щойно записаним пакетом.
 */
export async function refreshFinykMonoMirrorState(
  client: SqliteMigrationClient,
  userId: string,
  hint?: MonoMirrorRefreshHint,
): Promise<SqliteMonoMirrorCache> {
  if (userId && hint && cacheAlreadyHolds(hint, userId)) return cache;
  const seq = ++refreshSeq;
  if (!userId) {
    publishedSeq = seq;
    cache = EMPTY_CACHE;
    cacheUserId = null;
    return cache;
  }

  const [txRows, accRows] = await Promise.all([
    client.all<TxRow>(
      `SELECT data_json, mono_time FROM finyk_mono_transactions
       WHERE user_id = ? ORDER BY mono_time DESC`,
      [userId],
    ),
    client.all<AccountRow>(
      `SELECT data_json FROM finyk_mono_accounts
       WHERE user_id = ? ORDER BY account_id ASC`,
      [userId],
    ),
  ]);

  const transactions: Transaction[] = [];
  for (const row of txRows) {
    const tx = parseJson<Transaction | null>(row.data_json, null);
    if (tx && typeof tx.id === "string") transactions.push(tx);
  }

  const accounts: MonoAccountCacheEntry[] = [];
  for (const row of accRows) {
    const acc = parseJson<MonoAccountCacheEntry | null>(row.data_json, null);
    if (acc && typeof acc.id === "string") accounts.push(acc);
  }

  if (seq <= publishedSeq) return cache;
  // Після перевірки черги: запізнілий refresh (напр. запущений до видалення
  // історії) не має воскрешати `lastGoodTransactions`.
  if (transactions.length > 0) {
    lastGoodTransactions = transactions;
  }
  publishedSeq = seq;
  cacheUserId = userId;
  cache = {
    transactions,
    accounts,
    // eslint-disable-next-line no-restricted-syntax -- refreshedAt is a UTC wall-clock "last synced at" stamp, not a Kyiv business-day key.
    refreshedAt: new Date().toISOString(),
  };
  return cache;
}
