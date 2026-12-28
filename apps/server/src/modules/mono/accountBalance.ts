/**
 * Залишок картки після ручного бекфілу («Синхронізувати історію»).
 *
 * AI-CONTEXT: `mono_account.balance` пишуть лише `connect` (client-info) і
 * вебхук. Якщо вебхук про операцію не дійшов, бекфіл додавав саму операцію, а
 * залишок і капітал лишались старими до наступної події банку. Кожен рядок
 * виписки несе `balance` після операції, тож залишок береться з найсвіжішої.
 */
import { pool } from "../../db.js";
import { lockMonoUser } from "./userLock.js";

export interface StatementHead {
  id: string;
  /** Unix-секунди. */
  time: number;
}

/**
 * Найсвіжіший рядок сторінки виписки. Банк віддає рядки від нових до старих,
 * тож за рівного часу виграє перший.
 */
export function newestStatementRow(
  rows: readonly StatementHead[],
): StatementHead | null {
  let head: StatementHead | null = null;
  for (const row of rows) {
    if (!head || row.time > head.time) head = row;
  }
  return head;
}

/**
 * Переносить у рахунок `balance` операції `txId`. Нічого не змінює, якщо:
 *   - у базі є новіша видима операція рахунку (вебхук прийшов під час бекфілу);
 *   - операція старша за підключення: знімок client-info свіжіший за неї;
 *   - банк не віддав `balance`.
 *
 * Лок спільний із вебхуком: без нього умова «немає новішої» могла б не
 * побачити подію, яка саме комітиться, і затерти її залишок.
 */
export async function refreshAccountBalanceFromTx(
  userId: string,
  accountId: string,
  txId: string,
): Promise<boolean> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await lockMonoUser(client, userId);
    const res = await client.query(
      `UPDATE mono_account a
          SET balance = t.balance,
              last_seen_at = NOW()
         FROM mono_transaction t, mono_connection c
        WHERE a.user_id = $1
          AND a.mono_account_id = $2
          AND t.user_id = a.user_id
          AND t.mono_account_id = a.mono_account_id
          AND t.mono_tx_id = $3
          AND t.balance IS NOT NULL
          AND t.deleted_at IS NULL
          AND c.user_id = a.user_id
          AND t.time > COALESCE(c.webhook_registered_at, '-infinity')
          AND NOT EXISTS (
            SELECT 1 FROM mono_transaction n
             WHERE n.user_id = a.user_id
               AND n.mono_account_id = a.mono_account_id
               AND n.deleted_at IS NULL
               AND n.time > t.time
          )`,
      [userId, accountId, txId],
    );
    await client.query("COMMIT");
    return (res.rowCount ?? 0) > 0;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
