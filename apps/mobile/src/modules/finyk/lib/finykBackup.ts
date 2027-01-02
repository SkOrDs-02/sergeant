/**
 * Mobile Finyk — backup payload helpers.
 *
 * Stage 13 PR #071 of `https://github.com/Skords-01/Sergeant/blob/d068c73a2f21881d5c1305544fe99f3ea8be81f4/docs/90-work/planning/archive/storage-roadmap.md` — mirror of
 * `apps/web/src/modules/finyk/lib/finykBackup.ts`. After Stage 8 PR
 * #057k-tombstone the Finyk MMKV slots are empty (the residual-import
 * helper drained them into SQLite once and deleted the keys), so the
 * prior `safeReadLS` / `safeWriteLS` pass-through in `hubBackup.ts`
 * read empty data on export and never moved the imported payload into
 * the SQLite tables that every Finyk hook actually consumes.
 *
 * Read path:    SQLite warm cache → `FinykBackup` shape.
 * Apply path:   normalised `FinykBackup` → `FinykDualWriteState`
 *               diff vs. `EMPTY_FINYK_STATE` → fresh-`Date.now()`
 *               op-log batch via `dualWriteFinykState`.
 */

import type { FinykBackup } from "@sergeant/finyk-domain/backup";
import type { SqliteMigrationClient } from "@sergeant/db-schema/migrate/sqlite";

import { notifyFinykSqliteCacheRefresh } from "./sqliteReadGate";
import { dualWriteFinykState, getFinykDualWriteUserId } from "./sqliteWriter";
import {
  EMPTY_FINYK_STATE,
  type FinykDualWriteState,
  type FinykPrefsSnapshot,
} from "./sqliteWriter/diff";
import {
  blobsFromArray,
  idsFromArray,
  monoDebtLinksFromMap,
  networthHistoryFrom,
  txCatsFromMap,
  txSplitsFromMap,
} from "./sqliteWriter/extract";
import {
  getCachedFinykSqliteOwner,
  getCachedFinykSqliteState,
  refreshFinykSqliteState,
  type SqliteFinykCache,
} from "./sqliteReader";

const staleBackupCaches = new WeakSet<SqliteFinykCache>();

/**
 * Snapshot of current Finyk data for backup export. Reads from the
 * SQLite warm cache populated by `useFinykSqliteReadBoot`. Pre-boot
 * the cache returns empty arrays / `null` singletons so the payload
 * still validates on import.
 */
export function readFinykBackupFromCache(): FinykBackup {
  const cache = getCachedFinykSqliteState();
  const owner = getCachedFinykSqliteOwner();
  if (
    staleBackupCaches.has(cache) ||
    (owner !== null && owner !== getFinykDualWriteUserId())
  ) {
    throw new Error("Дані Фініка ще завантажуються. Спробуй ще раз.");
  }
  return {
    version: 2,
    budgets: cache.budgets,
    subscriptions: cache.subscriptions,
    manualAssets: cache.manualAssets,
    manualDebts: cache.manualDebts,
    receivables: cache.receivables,
    hiddenAccounts: cache.hiddenAccounts,
    hiddenTxIds: cache.hiddenTransactions,
    excludedStatTxIds: cache.excludedStatTxIds ?? [],
    monthlyPlan: monthlyPlanToRecord(cache.monthlyPlan),
    txCategories: cache.txCategories,
    txSplits: cache.txSplits,
    monoDebtLinkedTxIds: cache.monoDebtLinkedTxIds,
    networthHistory: cache.networthHistory,
    customCategories: cache.customCategories,
    // `dismissedRecurring` mirrors the cross-device prefs slice
    // (Stage 13 / PR #075). Default to `[]` until the prefs row warms.
    dismissedRecurring: cache.dismissedRecurring ?? [],
  };
}

/**
 * Apply the normalised values supplied by the file. Rows are upserted
 * additively and absent preferences are copied from the SQLite row.
 */
export async function persistFinykNormalizedToStorage(
  normalized: FinykBackup,
): Promise<void> {
  const next = buildStateFromBackup(normalized);
  const hasPrefs =
    normalized.monthlyPlan !== undefined ||
    normalized.excludedStatTxIds !== undefined ||
    normalized.dismissedRecurring !== undefined;
  const outcome = await dualWriteFinykState(
    EMPTY_FINYK_STATE,
    hasPrefs
      ? async (client, userId) => ({
          ...next,
          prefs: await prefsFromBackup(normalized, client, userId),
        })
      : next,
    refreshAfterRestore,
  );

  if (outcome.status === "skipped") {
    if (outcome.reason === "no-ops") return;
    throw new Error("Сховище Фініка недоступне. Спробуй ще раз.");
  }
  if (outcome.result.errored > 0 || outcome.result.skipped > 0) {
    throw new Error("Не вдалося відновити всі дані Фініка.");
  }
}

async function refreshAfterRestore(
  client: SqliteMigrationClient,
  userId: string,
): Promise<void> {
  const isCurrentUser = () => getFinykDualWriteUserId() === userId;
  const invalidatePreviousSnapshot = () => {
    const owner = getCachedFinykSqliteOwner();
    if (owner === null || owner === userId) {
      staleBackupCaches.add(getCachedFinykSqliteState());
    }
  };
  invalidatePreviousSnapshot();
  try {
    if (!isCurrentUser()) throw new Error("Змінився акаунт Фініка.");
    await refreshFinykSqliteState(client, userId, isCurrentUser);
    if (
      !isCurrentUser() ||
      getCachedFinykSqliteOwner() !== userId ||
      staleBackupCaches.has(getCachedFinykSqliteState())
    ) {
      throw new Error("Змінився акаунт Фініка.");
    }
  } catch {
    invalidatePreviousSnapshot();
    throw new Error("Не вдалося оновити дані Фініка після відновлення.");
  }
  notifyFinykSqliteCacheRefresh();
}

function buildStateFromBackup(b: FinykBackup): FinykDualWriteState {
  return {
    hiddenAccounts: idsFromArray(asStringArray(b.hiddenAccounts)),
    hiddenTransactions: idsFromArray(asStringArray(b.hiddenTxIds)),
    budgets: blobsFromArray(b.budgets ?? []),
    subscriptions: blobsFromArray(b.subscriptions ?? []),
    assets: blobsFromArray(b.manualAssets ?? []),
    debts: blobsFromArray(b.manualDebts ?? []),
    receivables: blobsFromArray(b.receivables ?? []),
    customCategories: blobsFromArray(b.customCategories ?? []),
    // `manualExpenses` is not part of the JSON backup envelope — only
    // 14 of the 15 dual-write tables are exported. Skip the slice here
    // so the diff against EMPTY produces no manual-expenses ops; an
    // import never wipes existing rows.
    manualExpenses: [],
    txCategories: txCatsFromMap(asStringMap(b.txCategories)),
    txSplits: txSplitsFromMap(b.txSplits ?? {}),
    monoDebtLinks: monoDebtLinksFromMap(asMonoDebtMap(b.monoDebtLinkedTxIds)),
    networthHistory: networthHistoryFrom(asNetworthArray(b.networthHistory)),
    prefs: null,
  };
}

async function prefsFromBackup(
  b: FinykBackup,
  client: SqliteMigrationClient,
  userId: string,
): Promise<FinykPrefsSnapshot> {
  const [current] = await client.all<{
    monthly_plan_json: string | null;
    show_balance: number | null;
    excluded_stat_tx_ids_json: string | null;
    dismissed_recurring_json: string | null;
  }>(
    `SELECT monthly_plan_json, show_balance, excluded_stat_tx_ids_json,
            dismissed_recurring_json
     FROM finyk_prefs WHERE user_id = ?`,
    [userId],
  );
  return {
    monthlyPlanJson:
      b.monthlyPlan === undefined
        ? (current?.monthly_plan_json ?? "{}")
        : JSON.stringify(b.monthlyPlan),
    showBalance: current?.show_balance !== 0,
    excludedStatTxIdsJson:
      b.excludedStatTxIds === undefined
        ? (current?.excluded_stat_tx_ids_json ?? "[]")
        : JSON.stringify(b.excludedStatTxIds),
    dismissedRecurringJson:
      b.dismissedRecurring === undefined
        ? (current?.dismissed_recurring_json ?? "[]")
        : JSON.stringify(b.dismissedRecurring),
  };
}

function asStringArray(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const x of v) {
    if (typeof x === "string" && x.length > 0) out.push(x);
  }
  return out;
}

function asStringMap(v: unknown): Record<string, string> {
  if (!v || typeof v !== "object" || Array.isArray(v)) return {};
  const out: Record<string, string> = {};
  for (const [k, val] of Object.entries(v)) {
    if (typeof val === "string" && val.length > 0) out[k] = val;
  }
  return out;
}

function asMonoDebtMap(v: unknown): Record<string, string[]> {
  if (!v || typeof v !== "object" || Array.isArray(v)) return {};
  const out: Record<string, string[]> = {};
  for (const [k, val] of Object.entries(v)) {
    if (Array.isArray(val)) {
      const ids: string[] = [];
      for (const id of val) {
        if (typeof id === "string" && id.length > 0) ids.push(id);
      }
      if (ids.length > 0) out[k] = ids;
    }
  }
  return out;
}

function monthlyPlanToRecord(
  plan: { income?: number; expense?: number } | null,
): Record<string, unknown> | undefined {
  if (plan === null) return undefined;
  const out: Record<string, unknown> = {};
  if (plan.income !== undefined) out.income = plan.income;
  if (plan.expense !== undefined) out.expense = plan.expense;
  return out;
}

function asNetworthArray(
  v: unknown,
): Array<{ month?: unknown; networth?: unknown }> {
  if (!Array.isArray(v)) return [];
  return v.filter(
    (x): x is { month?: unknown; networth?: unknown } =>
      x !== null && typeof x === "object",
  );
}
