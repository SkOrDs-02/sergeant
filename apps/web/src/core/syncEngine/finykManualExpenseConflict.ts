/**
 * Last validated: 2026-11-29
 * Status: Active
 *
 * Продюсер банера конфлікту ручних витрат Фініка. Коли сервер відхиляє опа
 * `finyk_manual_expenses` через `lww_conflict` (чи `tombstoned` від старого
 * сервера), локальна правка програла: без цього запису вона зникала мовчки.
 *
 * AI-CONTEXT: syncEngine стоїть на критичному шляху (eager-бюджет), тож цей
 * файл НЕ імпортує модуль Фініка статично: стор конфліктів підтягується
 * динамічним `import()` лише в момент реального конфлікту. Викликається
 * ДО `markOutboxRejected`: рядок опа ще потрібен для знімка правки.
 * Payload у логи не йде (Hard Rule #21): стор тримає його лише в памʼяті.
 */
import type { SqliteMigrationClient } from "@sergeant/db-schema/migrate/sqlite";

export const FINYK_MANUAL_EXPENSES_TABLE = "finyk_manual_expenses";

const CONFLICT_REASONS: ReadonlySet<string> = new Set([
  "lww_conflict",
  "tombstoned",
]);

interface OutboxSnapshotRow {
  row: string;
  client_ts: string;
}

/** Чи варто показати людині конфлікт для цього відхилення. */
export function isFinykManualExpenseConflict(
  reason: string,
  meta?: { readonly table: string } | undefined,
): boolean {
  return (
    meta?.table === FINYK_MANUAL_EXPENSES_TABLE && CONFLICT_REASONS.has(reason)
  );
}

/**
 * Записати конфлікт у стор банера. Ніколи не кидає: збій сповіщення не має
 * зупиняти позначення опа відхиленим.
 */
export async function captureManualExpenseConflict(
  client: Pick<SqliteMigrationClient, "all">,
  id: number,
  reason: string,
  meta?: { readonly table: string; readonly op: string } | undefined,
  now: () => number = Date.now,
): Promise<boolean> {
  if (!isFinykManualExpenseConflict(reason, meta)) return false;
  try {
    const rows = await client.all<Record<string, unknown>>(
      "SELECT row, client_ts FROM sync_op_outbox WHERE id = ?",
      [id],
    );
    const found = rows[0] as Partial<OutboxSnapshotRow> | undefined;
    if (typeof found?.row !== "string") return false;
    const parsed: unknown = JSON.parse(found.row);
    if (!parsed || typeof parsed !== "object") return false;
    const record = parsed as Record<string, unknown>;
    const transactionId = record["id"];
    if (typeof transactionId !== "string" || transactionId === "") return false;
    const dataJson = record["data_json"];
    const { recordFinykManualExpenseConflict } =
      await import("../../modules/finyk/lib/conflicts/store");
    recordFinykManualExpenseConflict({
      transactionId,
      reason: reason as "lww_conflict" | "tombstoned",
      localDataJson: typeof dataJson === "string" ? dataJson : "",
      attemptedClientTs: String(found.client_ts ?? ""),
      detectedAt: now(),
    });
    return true;
  } catch {
    return false;
  }
}
