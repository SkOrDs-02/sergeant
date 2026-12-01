import {
  createApplyOps,
  type ApplyDualWriteOptions,
  type ApplyDualWriteResult,
  type DualWriteLogger,
  type DualWriteRuntime,
} from "@sergeant/dualwrite-core";
import type { SqliteMigrationClient } from "@sergeant/db-schema/migrate/sqlite";
import { logger as webLogger } from "@shared/lib";

import { enqueueOutboxUpsert } from "../../../../core/syncEngine/enqueueOutboxUpsert.js";

import type {
  FinykBlobEntry,
  FinykBlobTable,
  FinykDualWriteOp,
  FinykIdEntry,
  FinykIdTable,
  FinykMonoDebtLinkEntry,
  FinykNetworthEntry,
  FinykPrefsSnapshot,
  FinykTxCategoryEntry,
  FinykTxNoteEntry,
  FinykTxSplitsEntry,
} from "./diff.js";
import {
  blobDeleteSql,
  blobUpsertSql,
  idDeleteSql,
  idUpsertSql,
  MONO_DEBT_LINK_DELETE_SQL,
  MONO_DEBT_LINK_UPSERT_SQL,
  NETWORTH_UPSERT_SQL,
  PREFS_UPSERT_SQL,
  TX_CATEGORY_DELETE_SQL,
  TX_CATEGORY_UPSERT_SQL,
  TX_NOTE_DELETE_SQL,
  TX_NOTE_UPSERT_SQL,
  TX_SPLITS_DELETE_SQL,
  TX_SPLITS_UPSERT_SQL,
} from "./specs.js";
import { deleteTxTags, upsertTxTags } from "./adapter.txTags.js";
import { FINYK_PREFS_DELTA_FIELD, type FinykPrefsDelta } from "./prefsDelta.js";

/**
 * Async SQLite-side adapter for the Finyk dual-write layer.
 *
 * Stage 4 PR #036 of `https://github.com/Skords-01/Sergeant/blob/d068c73a2f21881d5c1305544fe99f3ea8be81f4/docs/90-work/planning/archive/storage-roadmap.md`. Migrated onto
 * `@sergeant/dualwrite-core` in ADR-0073 крок 5: the op-loop is now
 * `createApplyOps` (best-effort) and every table's SQL is emitted by the
 * shared `buildLwwUpsert` / `buildDelete` builders via the TableSpecs in
 * `specs.ts` (split out to stay under Hard Rule #18). Behaviour and emitted
 * SQL are byte-identical to the previous hand-written adapter — pinned by
 * `adapter.snapshot.test.ts` (the snapshot must NOT be updated).
 *
 * Design notes:
 *
 * - Best-effort: every op is wrapped in try/catch. A single failed op does
 *   NOT abort the rest.
 * - Idempotent: upserts use ON CONFLICT(...) DO UPDATE with an LWW guard;
 *   updates apply only when the incoming `clientTs` is strictly newer than
 *   the local `updated_at`.
 * - Soft-delete on tables that have `deleted_at`; hard `DELETE` on the per-tx
 *   mappings (`finyk_tx_categories` / `finyk_tx_splits` /
 *   `finyk_mono_debt_links`) — no soft-delete column there, absence is the
 *   "no override" state, by design (ADR-0073 Open Q #2). The hard delete
 *   carries no LWW guard on purpose.
 */

export type { ApplyDualWriteOptions, ApplyDualWriteResult, DualWriteLogger };

const DEFAULT_LOGGER: DualWriteLogger = (level, message, meta) => {
  if (level === "warn") {
    webLogger.warn(`[finyk.dualWrite] ${message}`, meta ?? {});
  }
};

const applyOps = createApplyOps<FinykDualWriteOp>({
  handlers: {
    "id-upsert": async (client, op, rt) => {
      await upsertIdEntry(client, op.table, op.entry, rt);
      return "applied";
    },
    "id-delete": async (client, op, rt) => {
      await softDeleteIdEntry(client, op.table, op.id, rt);
      return "applied";
    },
    "blob-upsert": async (client, op, rt) => {
      await upsertBlobEntry(client, op.table, op.entry, rt);
      return "applied";
    },
    "blob-delete": async (client, op, rt) => {
      await softDeleteBlobEntry(client, op.table, op.id, rt);
      return "applied";
    },
    "tx-category-upsert": async (client, op, rt) => {
      await upsertTxCategory(client, op.entry, rt);
      return "applied";
    },
    "tx-category-delete": async (client, op, rt) => {
      await deleteTxCategory(client, op.transactionId, rt);
      return "applied";
    },
    "tx-note-upsert": async (client, op, rt) => {
      await upsertTxNote(client, op.entry, rt);
      return "applied";
    },
    "tx-note-delete": async (client, op, rt) => {
      await softDeleteTxNote(client, op.transactionId, rt);
      return "applied";
    },
    "tx-splits-upsert": async (client, op, rt) => {
      await upsertTxSplits(client, op.entry, rt);
      return "applied";
    },
    "tx-splits-delete": async (client, op, rt) => {
      await deleteTxSplits(client, op.transactionId, rt);
      return "applied";
    },
    "tx-tags-upsert": async (client, op, rt) => {
      await upsertTxTags(client, op.entry, rt);
      return "applied";
    },
    "tx-tags-delete": async (client, op, rt) => {
      await deleteTxTags(client, op.transactionId, rt);
      return "applied";
    },
    "mono-debt-link-upsert": async (client, op, rt) => {
      await upsertMonoDebtLink(client, op.entry, rt);
      return "applied";
    },
    "mono-debt-link-delete": async (client, op, rt) => {
      await deleteMonoDebtLink(client, op.transactionId, rt);
      return "applied";
    },
    "networth-upsert": async (client, op, rt) => {
      await upsertNetworth(client, op.entry, rt);
      return "applied";
    },
    "prefs-upsert": async (client, op, rt) => {
      await upsertPrefs(client, op.prefs, rt, op.delta);
      return "applied";
    },
  },
});

export async function applyFinykDualWriteOps(
  client: SqliteMigrationClient,
  ops: readonly FinykDualWriteOp[],
  options: ApplyDualWriteOptions,
): Promise<ApplyDualWriteResult> {
  return applyOps(client, ops, {
    userId: options.userId,
    clientTs: options.clientTs,
    logger: options.logger ?? DEFAULT_LOGGER,
  });
}

// -----------------------------------------------------------------------
// Composite-PK tombstones (id-tables)
// -----------------------------------------------------------------------

/** Maps each id-table to its external id column for the outbox row payload. */
const ID_TABLE_COL: Record<FinykIdTable, "account_id" | "transaction_id"> = {
  finyk_hidden_accounts: "account_id",
  finyk_hidden_transactions: "transaction_id",
};

async function upsertIdEntry(
  client: SqliteMigrationClient,
  table: FinykIdTable,
  entry: FinykIdEntry,
  { userId, clientTs }: DualWriteRuntime,
): Promise<void> {
  await client.run(idUpsertSql(table), [userId, entry.id, clientTs, clientTs]);
  await enqueueOutboxUpsert(client, {
    userId,
    table,
    op: "insert",
    row: { user_id: userId, [ID_TABLE_COL[table]]: entry.id },
    clientTs,
    idempotencyKey: crypto.randomUUID(),
  }).catch(() => {
    /* sync-enqueue failure is intentionally swallowed */
  });
}

async function softDeleteIdEntry(
  client: SqliteMigrationClient,
  table: FinykIdTable,
  id: string,
  { userId, clientTs }: DualWriteRuntime,
): Promise<void> {
  await client.run(idDeleteSql(table), [
    clientTs,
    clientTs,
    userId,
    id,
    clientTs,
  ]);
  await enqueueOutboxUpsert(client, {
    userId,
    table,
    op: "delete",
    row: { user_id: userId, [ID_TABLE_COL[table]]: id },
    clientTs,
    idempotencyKey: crypto.randomUUID(),
  }).catch(() => {
    /* sync-enqueue failure is intentionally swallowed */
  });
}

// -----------------------------------------------------------------------
// Per-row + JSONB blobs
// -----------------------------------------------------------------------

async function upsertBlobEntry(
  client: SqliteMigrationClient,
  table: FinykBlobTable,
  entry: FinykBlobEntry,
  { userId, clientTs }: DualWriteRuntime,
): Promise<void> {
  await client.run(blobUpsertSql(table), [
    entry.id,
    userId,
    entry.dataJson ?? "{}",
    clientTs,
    clientTs,
  ]);
  await enqueueOutboxUpsert(client, {
    userId,
    table,
    op: "insert",
    row: { id: entry.id, user_id: userId, data_json: entry.dataJson ?? "{}" },
    clientTs,
    idempotencyKey: crypto.randomUUID(),
  }).catch(() => {
    /* sync-enqueue failure is intentionally swallowed */
  });
}

async function softDeleteBlobEntry(
  client: SqliteMigrationClient,
  table: FinykBlobTable,
  id: string,
  { userId, clientTs }: DualWriteRuntime,
): Promise<void> {
  await client.run(blobDeleteSql(table), [
    clientTs,
    clientTs,
    id,
    userId,
    clientTs,
  ]);
  await enqueueOutboxUpsert(client, {
    userId,
    table,
    op: "delete",
    row: { id, user_id: userId },
    clientTs,
    idempotencyKey: crypto.randomUUID(),
  }).catch(() => {
    /* sync-enqueue failure is intentionally swallowed */
  });
}

// -----------------------------------------------------------------------
// Per-tx mappings (soft DELETE — tombstone є станом «немає override»)
// -----------------------------------------------------------------------

async function upsertTxCategory(
  client: SqliteMigrationClient,
  entry: FinykTxCategoryEntry,
  { userId, clientTs }: DualWriteRuntime,
): Promise<void> {
  await client.run(TX_CATEGORY_UPSERT_SQL, [
    userId,
    entry.transactionId,
    entry.categoryId,
    clientTs,
    clientTs,
  ]);
  await enqueueOutboxUpsert(client, {
    userId,
    table: "finyk_tx_categories",
    op: "insert",
    row: {
      user_id: userId,
      transaction_id: entry.transactionId,
      category_id: entry.categoryId,
    },
    clientTs,
    idempotencyKey: crypto.randomUUID(),
  }).catch(() => {
    /* sync-enqueue failure is intentionally swallowed */
  });
}

async function deleteTxCategory(
  client: SqliteMigrationClient,
  transactionId: string,
  { userId, clientTs }: DualWriteRuntime,
): Promise<void> {
  await client.run(TX_CATEGORY_DELETE_SQL, [
    clientTs,
    clientTs,
    userId,
    transactionId,
    clientTs,
  ]);
  await enqueueOutboxUpsert(client, {
    userId,
    table: "finyk_tx_categories",
    op: "delete",
    row: { user_id: userId, transaction_id: transactionId },
    clientTs,
    idempotencyKey: crypto.randomUUID(),
  }).catch(() => {
    /* sync-enqueue failure is intentionally swallowed */
  });
}

// -----------------------------------------------------------------------
// Нотатки до операцій (data-27): composite PK + soft-delete. На відміну від
// мапінгів вище, порожня нотатка — tombstone з LWW-guard-ом, а не hard DELETE.
// -----------------------------------------------------------------------

async function upsertTxNote(
  client: SqliteMigrationClient,
  entry: FinykTxNoteEntry,
  { userId, clientTs }: DualWriteRuntime,
): Promise<void> {
  await client.run(TX_NOTE_UPSERT_SQL, [
    userId,
    entry.transactionId,
    entry.note,
    clientTs,
    clientTs,
  ]);
  await enqueueOutboxUpsert(client, {
    userId,
    table: "finyk_tx_notes",
    op: "insert",
    row: {
      user_id: userId,
      transaction_id: entry.transactionId,
      note: entry.note,
    },
    clientTs,
    idempotencyKey: crypto.randomUUID(),
  }).catch(() => {
    /* sync-enqueue failure is intentionally swallowed */
  });
}

async function softDeleteTxNote(
  client: SqliteMigrationClient,
  transactionId: string,
  { userId, clientTs }: DualWriteRuntime,
): Promise<void> {
  await client.run(TX_NOTE_DELETE_SQL, [
    clientTs,
    clientTs,
    userId,
    transactionId,
    clientTs,
  ]);
  await enqueueOutboxUpsert(client, {
    userId,
    table: "finyk_tx_notes",
    op: "delete",
    row: { user_id: userId, transaction_id: transactionId },
    clientTs,
    idempotencyKey: crypto.randomUUID(),
  }).catch(() => {
    /* sync-enqueue failure is intentionally swallowed */
  });
}

async function upsertTxSplits(
  client: SqliteMigrationClient,
  entry: FinykTxSplitsEntry,
  { userId, clientTs }: DualWriteRuntime,
): Promise<void> {
  await client.run(TX_SPLITS_UPSERT_SQL, [
    userId,
    entry.transactionId,
    entry.splitsJson ?? "[]",
    clientTs,
    clientTs,
  ]);
  await enqueueOutboxUpsert(client, {
    userId,
    table: "finyk_tx_splits",
    op: "insert",
    row: {
      user_id: userId,
      transaction_id: entry.transactionId,
      splits_json: entry.splitsJson ?? "[]",
    },
    clientTs,
    idempotencyKey: crypto.randomUUID(),
  }).catch(() => {
    /* sync-enqueue failure is intentionally swallowed */
  });
}

async function deleteTxSplits(
  client: SqliteMigrationClient,
  transactionId: string,
  { userId, clientTs }: DualWriteRuntime,
): Promise<void> {
  await client.run(TX_SPLITS_DELETE_SQL, [
    clientTs,
    clientTs,
    userId,
    transactionId,
    clientTs,
  ]);
  await enqueueOutboxUpsert(client, {
    userId,
    table: "finyk_tx_splits",
    op: "delete",
    row: { user_id: userId, transaction_id: transactionId },
    clientTs,
    idempotencyKey: crypto.randomUUID(),
  }).catch(() => {
    /* sync-enqueue failure is intentionally swallowed */
  });
}

// `finyk_mono_debt_links` — привʼязки Mono-транзакцій до боргу — це ДАНІ
// КОРИСТУВАЧА, а не дзеркало банку, тож R7 («Mono mirror поза op-log») на них
// не поширюється: R7 стосується лише `finyk_mono_transactions`,
// `finyk_mono_accounts`, `finyk_mono_account_snapshots`. Без пушу привʼязки,
// що впливають на залишок боргу й капітал, губляться на новому пристрої та
// після виходу з акаунта (аудит 2026-10-01, data-28). Ставимо в outbox так
// само, як `finyk_tx_splits`; сервер приймає таблицю через
// `perTxJsonb("finyk_mono_debt_links", "debt_ids_json")`.
async function upsertMonoDebtLink(
  client: SqliteMigrationClient,
  entry: FinykMonoDebtLinkEntry,
  { userId, clientTs }: DualWriteRuntime,
): Promise<void> {
  const debtIdsJson = entry.debtIdsJson ?? "[]";
  await client.run(MONO_DEBT_LINK_UPSERT_SQL, [
    userId,
    entry.transactionId,
    debtIdsJson,
    clientTs,
    clientTs,
  ]);
  await enqueueOutboxUpsert(client, {
    userId,
    table: "finyk_mono_debt_links",
    op: "insert",
    row: {
      user_id: userId,
      transaction_id: entry.transactionId,
      debt_ids_json: debtIdsJson,
    },
    clientTs,
    idempotencyKey: crypto.randomUUID(),
  }).catch(() => {
    /* sync-enqueue failure is intentionally swallowed */
  });
}

async function deleteMonoDebtLink(
  client: SqliteMigrationClient,
  transactionId: string,
  { userId, clientTs }: DualWriteRuntime,
): Promise<void> {
  await client.run(MONO_DEBT_LINK_DELETE_SQL, [
    clientTs,
    clientTs,
    userId,
    transactionId,
    clientTs,
  ]);
  await enqueueOutboxUpsert(client, {
    userId,
    table: "finyk_mono_debt_links",
    op: "delete",
    row: { user_id: userId, transaction_id: transactionId },
    clientTs,
    idempotencyKey: crypto.randomUUID(),
  }).catch(() => {
    /* sync-enqueue failure is intentionally swallowed */
  });
}

// -----------------------------------------------------------------------
// Time-series: networth_history (composite PK (user_id, month))
// -----------------------------------------------------------------------

async function upsertNetworth(
  client: SqliteMigrationClient,
  entry: FinykNetworthEntry,
  { userId, clientTs }: DualWriteRuntime,
): Promise<void> {
  // Defensive: the apply-fn server-side validates the YYYY-MM format
  // with a regex; mirror that here so a corrupt LS row doesn't poison
  // the local table.
  if (!/^\d{4}-\d{2}$/.test(entry.month)) return;
  const networth = Number.isFinite(entry.networth) ? entry.networth : 0;
  await client.run(NETWORTH_UPSERT_SQL, [
    userId,
    entry.month,
    networth,
    clientTs,
    clientTs,
  ]);
  await enqueueOutboxUpsert(client, {
    userId,
    table: "finyk_networth_history",
    op: "insert",
    row: { user_id: userId, month: entry.month, networth },
    clientTs,
    idempotencyKey: crypto.randomUUID(),
  }).catch(() => {
    /* sync-enqueue failure is intentionally swallowed */
  });
}

// -----------------------------------------------------------------------
// Singleton prefs (per-user)
// -----------------------------------------------------------------------

async function upsertPrefs(
  client: SqliteMigrationClient,
  prefs: FinykPrefsSnapshot,
  { userId, clientTs }: DualWriteRuntime,
  delta?: FinykPrefsDelta,
): Promise<void> {
  await client.run(PREFS_UPSERT_SQL, [
    userId,
    prefs.monthlyPlanJson ?? "{}",
    prefs.showBalance ? 1 : 0,
    prefs.excludedStatTxIdsJson ?? "[]",
    prefs.dismissedRecurringJson ?? "[]",
    prefs.prefsJson ?? "{}",
    clientTs,
    clientTs,
  ]);
  await enqueueOutboxUpsert(client, {
    userId,
    table: "finyk_prefs",
    op: "insert",
    row: {
      user_id: userId,
      monthly_plan_json: prefs.monthlyPlanJson ?? "{}",
      show_balance: prefs.showBalance ? 1 : 0,
      excluded_stat_tx_ids_json: prefs.excludedStatTxIdsJson ?? "[]",
      dismissed_recurring_json: prefs.dismissedRecurringJson ?? "[]",
      // Завжди в рядку, навіть коли не змінився: серверний `applyFinykPrefs`
      // перезаписує `prefs_json` значенням `row.prefs_json ?? "{}"`, тож
      // оп без цього ключа обнулив би правила в PG.
      prefs_json: prefs.prefsJson ?? "{}",
      // P1: що змінила ця правка. Новий сервер зливає по полях і ІГНОРУЄ
      // повні колонки вище; старий сервер не знає ключа й працює як раніше.
      ...(delta ? { [FINYK_PREFS_DELTA_FIELD]: delta } : {}),
    },
    clientTs,
    idempotencyKey: crypto.randomUUID(),
  }).catch(() => {
    /* sync-enqueue failure is intentionally swallowed */
  });
}
