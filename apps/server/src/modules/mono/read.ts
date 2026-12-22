import type { Request, Response } from "express";
import { query } from "../../db.js";
import { parseQuery } from "../../http/validate.js";
import {
  MonoAccountsResponseSchema,
  MonoJarsResponseSchema,
  MonoTransactionsPageSchema,
  MonoTransactionsQuerySchema,
} from "../../http/schemas.js";
import {
  normalizeMonoAccount,
  normalizeMonoJar,
  normalizeMonoTransaction,
  type MonoAccountRow,
  type MonoJarRow,
  type MonoTransactionRow,
} from "../../lib/normalizers/index.js";
import { refreshJarsFromMono } from "./jars.js";
import {
  convertibleAccountCurrency,
  fillMissingAmountUah,
} from "./amountUah.js";
import { getLatestNbuRates } from "../fx/nbuRate.js";
import { logger } from "../../obs/logger.js";

interface AuthedRequest extends Request {
  user?: { id: string };
}

// AI-NOTE: coerce bigint→number here; pg returns int8 as string, breaking `!a.creditLimit` checks. See AGENTS.md rule #1.
// Coercion helpers extracted to lib/normalizers/mono.ts — toNumberOrNull,
// normalizeMonoAccount, normalizeMonoTransaction.

/**
 * Дописує курс НБУ рядкам у валюті: за ним клієнт рахує баланс валютного
 * рахунку чи банки в капіталі (рішення власника 2026-12-16). Гривневі рядки
 * і валюти, які не перераховуються (`convertibleAccountCurrency`), лишаються
 * без поля, тож відповідь користувача без валюти не змінюється.
 */
async function withFxRate<T extends { currencyCode: number }>(
  rows: readonly T[],
): Promise<Array<T & { fxRate?: { uahPerUnit: number; date: string } }>> {
  let rates: Awaited<ReturnType<typeof getLatestNbuRates>>;
  try {
    rates = await getLatestNbuRates(
      rows.map((r) => r.currencyCode).filter(convertibleAccountCurrency),
    );
  } catch (err) {
    // Курс тут допоміжний: без нього клієнт показує рахунок поза капіталом,
    // а без списку рахунків не показує нічого.
    logger.warn({
      msg: "mono_fx_rate_enrich_failed",
      reason: err instanceof Error ? err.message : "unknown",
    });
    return [...rows];
  }
  return rows.map((row) => {
    const rate = rates.get(row.currencyCode);
    return rate
      ? {
          ...row,
          fxRate: { uahPerUnit: rate.uahPerUnit, date: rate.sourceDate },
        }
      : row;
  });
}

/**
 * GET /api/mono/accounts — returns user's Monobank accounts from DB.
 */
export async function accountsHandler(
  req: Request,
  res: Response,
): Promise<void> {
  const userId = (req as AuthedRequest).user?.id;
  if (!userId) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }

  const { rows } = await query(
    `SELECT
       user_id          AS "userId",
       mono_account_id  AS "monoAccountId",
       send_id          AS "sendId",
       type,
       currency_code    AS "currencyCode",
       cashback_type    AS "cashbackType",
       masked_pan       AS "maskedPan",
       iban,
       balance,
       credit_limit     AS "creditLimit",
       last_seen_at     AS "lastSeenAt"
     FROM mono_account
     WHERE user_id = $1
       -- Заглушки під банки (міграція 119) - не картки. Вебхук змушений
       -- створювати для них рядок тут через FK mono_transaction, але
       -- назовні вони мають бути рівно в одному місці - /api/mono/jars.
       -- Без цього фільтра клієнт малював безіменну «Картка / Monobank»,
       -- а getMonoOwnFunds зараховував баланс банки в капітал повторно
       -- (другий раз він приходить через sumJarsUAH).
       AND is_jar = FALSE
     ORDER BY currency_code, mono_account_id`,
    [userId],
    { op: "mono_accounts_read" },
  );

  // Validate response shape against the SSOT before emitting (Hard Rule #3).
  // Drift between DB columns / normalizer output and the api-client `z.infer<>`
  // type now throws here, which surfaces in tests and CI rather than silently
  // shipping a typed lie to the client.
  res.json(
    MonoAccountsResponseSchema.parse(
      await withFxRate(
        rows.map((r) => normalizeMonoAccount(r as MonoAccountRow)),
      ),
    ),
  );
}

/**
 * GET /api/mono/jars — returns user's Monobank jars from DB, after a
 * best-effort refresh from `/personal/client-info` (see `refreshJarsFromMono`
 * for why this happens on every read instead of via webhook/cron).
 */
export async function jarsHandler(req: Request, res: Response): Promise<void> {
  const userId = (req as AuthedRequest).user?.id;
  if (!userId) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }

  await refreshJarsFromMono(userId);

  const { rows } = await query(
    `SELECT
       user_id          AS "userId",
       mono_jar_id      AS "monoJarId",
       send_id          AS "sendId",
       title,
       description,
       currency_code    AS "currencyCode",
       balance,
       goal,
       last_seen_at     AS "lastSeenAt"
     FROM mono_jar
     WHERE user_id = $1
     ORDER BY currency_code, mono_jar_id`,
    [userId],
    { op: "mono_jars_read" },
  );

  // Validate response shape against the SSOT before emitting (Hard Rule #3),
  // same pattern as `accountsHandler`.
  res.json(
    MonoJarsResponseSchema.parse(
      await withFxRate(rows.map((r) => normalizeMonoJar(r as MonoJarRow))),
    ),
  );
}

/**
 * GET /api/mono/transactions — returns transactions from DB with cursor pagination.
 *
 * Query params: from, to, accountId, limit (max 200, default 50),
 * cursor (format: `<ISO-time>:<tx_id>`).
 *
 * Sorted by time DESC; cursor-based pagination uses (time, mono_tx_id) for stable ordering.
 */
export async function transactionsHandler(
  req: Request,
  res: Response,
): Promise<void> {
  const userId = (req as AuthedRequest).user?.id;
  if (!userId) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }

  const { from, to, accountId, limit, cursor } = parseQuery(
    MonoTransactionsQuerySchema,
    req,
  );

  // `t.deleted_at IS NULL` — soft-delete фільтр (міграція 024). Активні
  // рядки лежать у partial-індексі `mono_transaction_active_idx`, тому
  // умова не додає cost — план одразу йде по активному хвосту без
  // перегляду soft-deleted сторінок.
  // `t.amount` лежить у валюті РАХУНКУ. Операції не-гривневих рахунків
  // віддаємо з гривневою сумою за курсом НБУ (`amountUah`, спека
  // finyk-fx-nbu.md); без курсу `amountUah = null`, і клієнт не бере такий
  // рядок у підсумки. Добір - на першій сторінці, а не на кожній.
  if (!cursor) await fillMissingAmountUah(userId);
  const conditions: string[] = ["t.user_id = $1", "t.deleted_at IS NULL"];
  const params: unknown[] = [userId];
  let paramIdx = 2;

  if (from) {
    conditions.push(`t.time >= $${paramIdx}`);
    params.push(from);
    paramIdx++;
  }
  if (to) {
    conditions.push(`t.time <= $${paramIdx}`);
    params.push(to);
    paramIdx++;
  }
  if (accountId) {
    conditions.push(`t.mono_account_id = $${paramIdx}`);
    params.push(accountId);
    paramIdx++;
  }
  const parsedCursor = cursor ? parseCursor(cursor) : null;
  if (cursor && !parsedCursor) {
    res.status(400).json({ error: "Invalid cursor format" });
    return;
  }
  if (parsedCursor) {
    conditions.push(
      `(t.time < $${paramIdx} OR (t.time = $${paramIdx} AND t.mono_tx_id < $${paramIdx + 1}))`,
    );
    params.push(parsedCursor.time, parsedCursor.txId);
    paramIdx += 2;
  }

  const where = conditions.join(" AND ");
  const sql = `
    SELECT
      t.user_id           AS "userId",
      t.mono_account_id   AS "monoAccountId",
      t.mono_tx_id        AS "monoTxId",
      t.time,
      t.amount,
      t.operation_amount  AS "operationAmount",
      t.currency_code     AS "currencyCode",
      t.mcc,
      t.original_mcc      AS "originalMcc",
      t.hold,
      t.description,
      t.comment,
      t.cashback_amount   AS "cashbackAmount",
      t.commission_rate   AS "commissionRate",
      t.balance,
      t.receipt_id        AS "receiptId",
      t.invoice_id        AS "invoiceId",
      t.counter_edrpou    AS "counterEdrpou",
      t.counter_iban      AS "counterIban",
      t.counter_name      AS "counterName",
      t.category_slug     AS "categorySlug",
      t.category_overridden AS "categoryOverridden",
      t.source,
      t.received_at       AS "receivedAt",
      a.currency_code     AS "accountCurrencyCode",
      t.amount_uah        AS "amountUah",
      r.uah_per_unit      AS "fxUahPerUnit",
      r.source_date::text AS "fxDate"
    FROM mono_transaction t
    LEFT JOIN mono_account a
      ON a.user_id = t.user_id AND a.mono_account_id = t.mono_account_id
    LEFT JOIN nbu_fx_rate r
      ON a.currency_code <> 980
     AND t.currency_code <> 980
     AND r.currency_code = a.currency_code
     AND r.rate_date = (t.time AT TIME ZONE 'Europe/Kyiv')::date
    WHERE ${where}
    ORDER BY t.time DESC, t.mono_tx_id DESC
    LIMIT $${paramIdx}
  `;
  params.push(limit + 1);

  interface TxRow {
    userId: string;
    monoAccountId: string;
    monoTxId: string;
    time: Date | string;
    amount: number;
    operationAmount: number;
    currencyCode: number;
    mcc: number | null;
    originalMcc: number | null;
    hold: boolean | null;
    description: string | null;
    comment: string | null;
    cashbackAmount: number | null;
    commissionRate: number | null;
    balance: number | null;
    receiptId: string | null;
    invoiceId: string | null;
    counterEdrpou: string | null;
    counterIban: string | null;
    counterName: string | null;
    categorySlug: string | null;
    categoryOverridden: boolean;
    source: string;
    receivedAt: Date | string;
    accountCurrencyCode: number | null;
    amountUah: number | string | null;
    fxUahPerUnit: number | string | null;
    fxDate: string | null;
  }

  const { rows } = await query<TxRow>(sql, params, {
    op: "mono_transactions_read",
  });

  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : rows;

  const result = items.map((r) =>
    normalizeMonoTransaction(r as MonoTransactionRow),
  );

  // Надгробки (soft-deleted у межах сторінки): див. `loadDeletedIds`.
  const lastItem = result[result.length - 1];
  const deletedIds = await loadDeletedIds({
    userId,
    from,
    to,
    accountId,
    cursor: parsedCursor,
    lowerBound: hasMore && lastItem ? lastItem : null,
  });
  const tombstones = deletedIds.length > 0 ? { deletedIds } : {};

  // Same SSOT validation as `accountsHandler`: ensures `MonoTransactionDto`
  // (after `normalizeMonoTransaction`) really matches the `z.infer<>` type
  // shipped to the api-client.
  const nextCursor =
    hasMore && lastItem ? `${lastItem.time}:${lastItem.monoTxId}` : null;
  res.json(
    MonoTransactionsPageSchema.parse({
      data: result,
      nextCursor,
      ...tombstones,
    }),
  );
}

/**
 * Курсор `<ISO-час>:<id>`. Час іде з `toISOString()` і закінчується на `Z`, а
 * id операції (до 64 довільних символів зі схеми вебхука) може містити «:»,
 * тож ділимо на першому `Z:`, а не на останній двокрапці: інакше хвіст id
 * потрапляв у час і запит падав з 500. Нечитний час теж відсікається тут
 * (400), а не в Postgres.
 */
const ISO_UTC_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$/;

function parseCursor(cursor: string): { time: string; txId: string } | null {
  const sep = cursor.indexOf("Z:");
  if (sep <= 0) return null;
  const time = cursor.slice(0, sep + 1);
  if (!ISO_UTC_RE.test(time) || Number.isNaN(Date.parse(time))) return null;
  return { time, txId: cursor.slice(sep + 2) };
}

/** Стеля надгробків на одну сторінку (захист розміру відповіді). */
export const MONO_DELETED_IDS_PER_PAGE_LIMIT = 500;

/**
 * Надгробки для клієнтського дзеркала: id soft-deleted операцій (скасований
 * холд, `deleted_at IS NOT NULL`), що потрапляють у ключовий інтервал САМЕ
 * ЦІЄЇ сторінки за порядком `(time DESC, mono_tx_id DESC)`:
 *   - верхня межа: курсор запиту (рядки строго «старші» за нього), на першій
 *     сторінці межі немає (лише `to`);
 *   - нижня межа: останній елемент сторінки включно, якщо є наступна
 *     сторінка; на останній сторінці межі немає (лише `from`).
 * Інтервали сторінок не перетинаються і покривають весь діапазон, тож клієнт,
 * що догорнув до `nextCursor = null`, отримує повний набір (до стелі
 * {@link MONO_DELETED_IDS_PER_PAGE_LIMIT} на сторінку). Фільтри `from`, `to`,
 * `accountId` ті самі, що в основного запиту.
 */
async function loadDeletedIds(input: {
  userId: string;
  from: string | undefined;
  to: string | undefined;
  accountId: string | undefined;
  cursor: { time: string; txId: string } | null;
  lowerBound: { time: string; monoTxId: string } | null;
}): Promise<string[]> {
  const conditions = ["t.user_id = $1", "t.deleted_at IS NOT NULL"];
  const params: unknown[] = [input.userId];
  const add = (v: unknown): number => params.push(v);

  if (input.from) conditions.push(`t.time >= $${add(input.from)}`);
  if (input.to) conditions.push(`t.time <= $${add(input.to)}`);
  if (input.accountId)
    conditions.push(`t.mono_account_id = $${add(input.accountId)}`);
  if (input.cursor) {
    const ct = add(input.cursor.time);
    const ci = add(input.cursor.txId);
    conditions.push(
      `(t.time < $${ct} OR (t.time = $${ct} AND t.mono_tx_id < $${ci}))`,
    );
  }
  if (input.lowerBound) {
    const lt = add(input.lowerBound.time);
    const li = add(input.lowerBound.monoTxId);
    conditions.push(
      `(t.time > $${lt} OR (t.time = $${lt} AND t.mono_tx_id >= $${li}))`,
    );
  }
  const limitIdx = add(MONO_DELETED_IDS_PER_PAGE_LIMIT);
  // Умови збираються лише з літералів і `$N`; значення йдуть параметрами.
  const sql = `SELECT t.mono_tx_id AS id
       FROM mono_transaction t
      WHERE ${conditions.join(" AND ")}
      ORDER BY t.time DESC, t.mono_tx_id DESC
      LIMIT $${limitIdx}`;
  const { rows } = await query<{ id: string }>(sql, params, {
    op: "mono_transactions_deleted_ids",
  });
  return rows.map((r) => String(r.id));
}
