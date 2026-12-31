/**
 * Status: Active
 *
 * Пошук пар «ручна витрата, створена чеком» і «операція банку, що прийшла
 * пізніше» (спека docs/work/specs/finyk-receipt-bank-duplicate.md). Лише читає.
 *
 * Умови щодо операції банку ті самі, що в `matcher.ts#matchReceiptToMono`
 * (гривнева сума, день ±1 за Києвом, без іншого чека): міняєш там, міняй тут.
 */
import type { PoolClient } from "pg";

/** Чеки, збережені раніше, не перевіряємо: минулі підсумки не змінюються. */
export const RECEIPT_BANK_MATCH_FROM = "2027-01-01T00:00:00+02:00";

export interface BankMatchRow {
  receipt_id: string;
  store_name: string;
  total_kopiykas: string;
  purchased_at: Date;
  time_known: boolean;
  expense_id: string;
  expense_updated_at: Date;
  mono_tx_id: string;
  mono_time: Date;
  mono_description: string | null;
  strong: boolean;
}

export async function findBankMatchRows(
  db: Pick<PoolClient, "query">,
  userId: string,
  receiptId: number | null = null,
): Promise<BankMatchRow[]> {
  const { rows } = await db.query<BankMatchRow>(
    `WITH pending AS (
       SELECT r.id AS receipt_id, l.tx_ref AS expense_id, NULL::text AS only_tx
         FROM receipts r
         JOIN finyk_tx_receipt_links l
           ON l.receipt_id = r.id AND l.tx_kind = 'manual'
        WHERE r.user_id = $1
       UNION ALL
       -- Витрату об'єднали, а правка з іншого пристрою її повернула: чек уже на
       -- операції банку, тож шукаємо за збереженою відповіддю.
       SELECT d.receipt_id, d.merged_expense_id, d.mono_tx_id
         FROM finyk_receipt_bank_decisions d
        WHERE d.user_id = $1 AND d.decision = 'same'
     )
     SELECT r.id AS receipt_id, r.store_name, r.total_kopiykas, r.purchased_at,
            (r.source <> 'vision'
              OR COALESCE(r.raw_payload ->> 'time', '') <> '') AS time_known,
            e.id AS expense_id, e.updated_at AS expense_updated_at,
            t.mono_tx_id, t.time AS mono_time, t.description AS mono_description,
            (r.fiscal_num IS NOT NULL AND t.receipt_id = r.fiscal_num) AS strong
       FROM pending p
       JOIN receipts r ON r.id = p.receipt_id AND r.user_id = $1
       JOIN finyk_manual_expenses e
         ON e.id = p.expense_id AND e.user_id = $1 AND e.deleted_at IS NULL
       JOIN mono_transaction t
         ON t.user_id = $1 AND t.deleted_at IS NULL AND t.amount < 0
        AND t.time BETWEEN r.purchased_at - INTERVAL '2 days'
                       AND r.purchased_at + INTERVAL '2 days'
       JOIN mono_account a
         ON a.user_id = t.user_id AND a.mono_account_id = t.mono_account_id
      WHERE r.created_at >= $2::timestamptz
        AND ($3::bigint IS NULL OR r.id = $3::bigint)
        AND (p.only_tx IS NULL OR p.only_tx = t.mono_tx_id)
        AND COALESCE(e.data_json ->> 'kind', 'expense') = 'expense'
        -- Суму витрати змінили: вона вже не та, що в чеку, пару не пропонуємо.
        AND r.total_kopiykas = CASE
              WHEN jsonb_typeof(e.data_json -> 'amount') = 'number'
              THEN ROUND((e.data_json ->> 'amount')::numeric * 100)
            END
        AND ABS(CASE
              WHEN a.currency_code = 980 THEN t.amount
              WHEN t.currency_code = 980 THEN t.operation_amount
            END) = r.total_kopiykas
        AND ABS(
          (timezone('Europe/Kyiv', t.time))::date
          - (timezone('Europe/Kyiv', r.purchased_at))::date
        ) <= 1
        AND NOT EXISTS (
          SELECT 1 FROM finyk_receipt_bank_decisions d
           WHERE d.user_id = $1 AND d.receipt_id = r.id
             AND d.mono_tx_id = t.mono_tx_id AND d.decision = 'different'
        )
        AND NOT EXISTS (
          SELECT 1 FROM finyk_tx_receipt_links l
           WHERE l.tx_kind = 'mono' AND l.tx_ref = t.mono_tx_id
             AND l.receipt_id <> r.id
        )
        AND NOT EXISTS (
          SELECT 1 FROM silpo_tx_receipt_links sl
           WHERE sl.user_id = $1 AND sl.transaction_id = t.mono_tx_id
        )
      ORDER BY r.purchased_at DESC, r.id,
               ABS(EXTRACT(EPOCH FROM (t.time - r.purchased_at))), t.mono_tx_id
      LIMIT 200`,
    [userId, RECEIPT_BANK_MATCH_FROM, receiptId],
  );
  // Банк назвав номер цього чека: інші операції з тією ж сумою не кандидати.
  const strongReceipts = new Set(
    rows.filter((r) => r.strong).map((r) => r.receipt_id),
  );
  return rows.filter((r) => r.strong || !strongReceipts.has(r.receipt_id));
}
