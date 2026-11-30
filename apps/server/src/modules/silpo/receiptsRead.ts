import { query as defaultQuery } from "../../db.js";
import { AppError } from "../../obs/errors.js";
import type { QueryFn } from "./tokenStore.js";
import {
  normalizeSilpoReceiptDetail,
  normalizeSilpoReceiptSummary,
  type NormalizedSilpoReceiptDetail,
  type NormalizedSilpoReceiptSummary,
} from "../../lib/normalizers/silpo.js";

/**
 * Read-side of the Silpo receipts module — split out of `receipts.ts`
 * (Hard Rule #18, module-size discipline: `receipts.ts` grew past 600
 * lines after the review-round fixes for per-order MCP parsing and the
 * receipt+items transaction). Pure re-export from `receipts.ts` keeps the
 * public import path (`./receipts.js`) unchanged for `routes/silpo.ts` and
 * existing tests.
 */

export interface ReceiptsPage {
  data: NormalizedSilpoReceiptSummary[];
  nextCursor: string | null;
}

export type ReceiptSummaryRow = {
  receiptId: string;
  purchasedAt: Date | string;
  storeId: string | null;
  channel: "online" | "offline";
  paymentHint: string | null;
  totalKop: unknown;
  transactionId: string | null;
  pantryAutoDeclinedAt: Date | string | null;
  pantryClaimedCount: unknown;
};

/**
 * Курсор — opaque base64url над JSON-масивом `[purchasedAtIso, receiptId]`:
 * `receipt_id` — зовнішній ключ Сільпо без гарантій формату, тож будь-який
 * текстовий роздільник міг би колізувати з самим id; JSON-масив знімає
 * проблему роздільника як клас. Клієнт курсор не розбирає (opaque
 * pass-through), тому кодування — вільна зміна формату.
 */
function encodeCursor(purchasedAtIso: string, receiptId: string): string {
  return Buffer.from(
    JSON.stringify([purchasedAtIso, receiptId]),
    "utf8",
  ).toString("base64url");
}

const ISO_TIMESTAMP_RE =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;

/**
 * Перший елемент курсора йде в SQL як `timestamptz`: підроблене значення
 * (`"abc"`) давало pg 22007 і 500 замість 400, тож валідуємо ISO-8601 тут.
 */
function isIsoTimestamp(value: string): boolean {
  return ISO_TIMESTAMP_RE.test(value) && !Number.isNaN(Date.parse(value));
}

function decodeCursor(cursor: string): {
  purchasedAt: string;
  receiptId: string;
} {
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
  } catch {
    parsed = null;
  }
  if (
    !Array.isArray(parsed) ||
    parsed.length !== 2 ||
    typeof parsed[0] !== "string" ||
    typeof parsed[1] !== "string" ||
    parsed[1].length === 0 ||
    !isIsoTimestamp(parsed[0])
  ) {
    throw new AppError("Invalid cursor format", {
      status: 400,
      code: "VALIDATION",
    });
  }
  return { purchasedAt: parsed[0], receiptId: parsed[1] };
}

/** `GET /api/silpo/receipts` — cursor-paginated, newest first. */
export async function listReceipts(
  userId: string,
  opts: {
    limit: number;
    cursor?: string | undefined;
    transactionId?: string | undefined;
  },
  queryFn: QueryFn = defaultQuery,
): Promise<ReceiptsPage> {
  const conditions = ["r.user_id = $1"];
  const params: unknown[] = [userId];
  let paramIdx = 2;

  if (opts.transactionId) {
    // Точковий пошук «чек цієї транзакції»: фільтр по лінку, а не вибірка
    // сторінки з наступним матчингом у клієнті (той мовчки промахувався,
    // щойно потрібний чек виїжджав за першу сторінку).
    conditions.push(`l.transaction_id = $${paramIdx}`);
    params.push(opts.transactionId);
    paramIdx += 1;
  }

  if (opts.cursor) {
    const { purchasedAt: cursorPurchasedAt, receiptId: cursorReceiptId } =
      decodeCursor(opts.cursor);
    conditions.push(
      `(r.purchased_at < $${paramIdx} OR (r.purchased_at = $${paramIdx} AND r.receipt_id < $${paramIdx + 1}))`,
    );
    params.push(cursorPurchasedAt, cursorReceiptId);
    paramIdx += 2;
  }

  params.push(opts.limit + 1);
  const { rows } = await queryFn<ReceiptSummaryRow>(
    `SELECT r.receipt_id AS "receiptId",
            r.purchased_at AS "purchasedAt",
            r.store_id AS "storeId",
            r.channel,
            r.payment_hint AS "paymentHint",
            r.total_kop AS "totalKop",
            l.transaction_id AS "transactionId",
            r.pantry_auto_declined_at AS "pantryAutoDeclinedAt",
            (SELECT COUNT(*) FROM silpo_receipt_items i
              WHERE i.user_id = r.user_id AND i.receipt_id = r.receipt_id
                AND i.pantry_claimed_at IS NOT NULL) AS "pantryClaimedCount"
       FROM silpo_receipts r
       LEFT JOIN silpo_tx_receipt_links l
              ON l.user_id = r.user_id AND l.receipt_id = r.receipt_id
      WHERE ${conditions.join(" AND ")}
      ORDER BY r.purchased_at DESC, r.receipt_id DESC
      LIMIT $${paramIdx}`,
    params,
    { op: "silpo_receipts_list" },
  );

  const hasMore = rows.length > opts.limit;
  const items = hasMore ? rows.slice(0, opts.limit) : rows;
  const data = items.map((r) => normalizeSilpoReceiptSummary(r));
  const last = items[items.length - 1];
  const nextCursor =
    hasMore && last
      ? encodeCursor(
          normalizeSilpoReceiptSummary(last).purchasedAt,
          last.receiptId,
        )
      : null;

  return { data, nextCursor };
}

/** `GET /api/silpo/receipts/:id` — summary + line items, or `null` when not found / not owned by `userId`. */
export async function getReceiptDetail(
  userId: string,
  receiptId: string,
  queryFn: QueryFn = defaultQuery,
): Promise<NormalizedSilpoReceiptDetail | null> {
  const { rows: receiptRows } = await queryFn<ReceiptSummaryRow>(
    `SELECT r.receipt_id AS "receiptId",
            r.purchased_at AS "purchasedAt",
            r.store_id AS "storeId",
            r.channel,
            r.payment_hint AS "paymentHint",
            r.total_kop AS "totalKop",
            l.transaction_id AS "transactionId",
            r.pantry_auto_declined_at AS "pantryAutoDeclinedAt",
            NULL AS "pantryClaimedCount"
       FROM silpo_receipts r
       LEFT JOIN silpo_tx_receipt_links l
              ON l.user_id = r.user_id AND l.receipt_id = r.receipt_id
      WHERE r.user_id = $1 AND r.receipt_id = $2`,
    [userId, receiptId],
    { op: "silpo_receipt_detail_select" },
  );
  const receiptRow = receiptRows[0];
  if (!receiptRow) return null;

  const { rows: itemRows } = await queryFn<{
    id: unknown;
    name: string;
    qty: unknown;
    unit: string | null;
    priceKop: unknown;
    categorySlug: string | null;
    barcode: string | null;
    pantryClaimedAt: Date | string | null;
  }>(
    `SELECT id, name, qty, unit, price_kop AS "priceKop",
            category_slug AS "categorySlug", barcode,
            pantry_claimed_at AS "pantryClaimedAt"
       FROM silpo_receipt_items
      WHERE user_id = $1 AND receipt_id = $2
      ORDER BY id ASC`,
    [userId, receiptId],
    { op: "silpo_receipt_items_select" },
  );

  return normalizeSilpoReceiptDetail(receiptRow, itemRows);
}

/**
 * Знімає звʼязок «транзакція ↔ чек», який детермінований matcher поставив
 * помилково (збіг суми з чужою покупкою у вікні ±1 доба — див. спеку
 * § Ризики, «Платник ≠ покупець»), і запамʼятовує саме цю ПАРУ як
 * відхилену, щоб найближчий sync її не відновив.
 *
 * Порядок кроків — не косметика, а вибір безпечного боку на збої. Спершу
 * записуємо відхилення, і лише потім знімаємо лінк: якщо між ними впаде
 * процес, лишиться відхилення без знятого лінка — тобто рівно поточний
 * стан, який людина просто повторить кнопкою. Зворотний порядок
 * (`DELETE ... RETURNING` → `INSERT`) при тому ж збої дав би знятий лінк
 * без памʼяті про відмову, і найближчий sync мовчки відновив би саме те,
 * що користувач щойно прибрав. Транзакція теж закрила б питання, але
 * `withTransaction` живе в `receipts.ts`, який реекспортує цей модуль —
 * імпорт назад замкнув би цикл заради двох ідемпотентних стейтментів.
 *
 * Повертає `null`, коли лінка не було: розлінк того, чого немає, — це
 * 404 для користувача, а не мовчазний успіх (інакше кнопка «відвʼязати»
 * рапортувала б перемогу над чужим/уже знятим звʼязком). Інакше —
 * `receipt_id` щойно відчепленого чека, щоб клієнт мав що повертати
 * кнопкою «Повернути» (див. `relinkReceiptToTransaction`).
 */
export async function unlinkReceiptFromTransaction(
  userId: string,
  transactionId: string,
  queryFn: QueryFn = defaultQuery,
): Promise<string | null> {
  const { rows } = await queryFn<{ receipt_id: string }>(
    `SELECT receipt_id
       FROM silpo_tx_receipt_links
      WHERE user_id = $1 AND transaction_id = $2`,
    [userId, transactionId],
    { op: "silpo_tx_receipt_link_select_for_unlink" },
  );
  const existing = rows[0];
  if (!existing) return null;

  await queryFn(
    `INSERT INTO silpo_tx_receipt_link_rejections
       (user_id, transaction_id, receipt_id)
     VALUES ($1, $2, $3)
     ON CONFLICT (user_id, transaction_id, receipt_id) DO NOTHING`,
    [userId, transactionId, existing.receipt_id],
    { op: "silpo_link_rejection_insert" },
  );

  const { rowCount } = await queryFn(
    `DELETE FROM silpo_tx_receipt_links
      WHERE user_id = $1 AND transaction_id = $2`,
    [userId, transactionId],
    { op: "silpo_tx_receipt_link_delete" },
  );
  return (rowCount ?? 0) > 0 ? existing.receipt_id : null;
}

/**
 * Зворотна дія до `unlinkReceiptFromTransaction` — «Повернути».
 *
 * Порядок дзеркальний і теж обраний за безпечним боком: спершу знімаємо
 * ВІДХИЛЕННЯ, потім ставимо лінк. Якщо процес впаде між кроками, sync сам
 * відновить пару детермінованим матчем — тобто збій приводить туди ж, куди
 * вела дія. Зворотний порядок лишив би лінк, помічений як відхилений:
 * найближчий sync його знову зніс би, і «Повернути» виглядало б зламаним.
 *
 * Чек беремо лише той, що належить користувачу (`EXISTS` нижче) — інакше
 * ендпоїнт дозволяв би підсунути чужий `receipt_id` у власну транзакцію.
 * `ON CONFLICT DO NOTHING` тримає ідемпотентність подвійного тапу.
 *
 * Повертає `false`, коли такого чека в користувача немає.
 */
export async function relinkReceiptToTransaction(
  userId: string,
  transactionId: string,
  receiptId: string,
  queryFn: QueryFn = defaultQuery,
): Promise<boolean> {
  await queryFn(
    `DELETE FROM silpo_tx_receipt_link_rejections
      WHERE user_id = $1 AND transaction_id = $2 AND receipt_id = $3`,
    [userId, transactionId, receiptId],
    { op: "silpo_link_rejection_delete" },
  );

  const { rowCount } = await queryFn(
    `INSERT INTO silpo_tx_receipt_links (user_id, transaction_id, receipt_id)
     SELECT $1, $2, $3
      WHERE EXISTS (
        SELECT 1 FROM silpo_receipts
         WHERE user_id = $1 AND receipt_id = $3
      )
     ON CONFLICT (user_id, transaction_id) DO UPDATE
        SET receipt_id = EXCLUDED.receipt_id`,
    [userId, transactionId, receiptId],
    { op: "silpo_tx_receipt_link_relink" },
  );
  return (rowCount ?? 0) > 0;
}
