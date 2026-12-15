import type { Request, Response } from "express";
import type { QueryResult } from "pg";
import { z } from "zod";
import { pool, query } from "../../db.js";
import { logger, serializeError } from "../../obs/logger.js";
import {
  monoWebhookReceivedTotal,
  monoWebhookDurationMs,
} from "../../obs/metrics.js";
import { sendToUserQuietly } from "../../push/send.js";
import type { PushPayload } from "../../push/types.js";
import { categorizeMcc } from "./mccCategories.js";
import { loadMonoPushVerdict } from "./monoPushGate.js";
import { finykPushDbFromQuery } from "../finyk/push/db.js";
import { runFinykLimitPushQuietly } from "../finyk/push/limitPush.js";
import { webhookSecretHash } from "./crypto.js";
import { emitSecurityEvent } from "../../obs/securityEvents.js";
import { elapsedMs } from "../../lib/timing.js";
import { lockMonoUser } from "./userLock.js";
import { formatNumberUk } from "@sergeant/shared";
import { CURRENCY } from "@sergeant/finyk-domain/constants";
import { foreignAccountCurrencyCode } from "@sergeant/finyk-domain/lib/foreignAccountTx";

/**
 * POST /api/mono/webhook/:secret? — public Monobank delivery endpoint.
 *
 * Auth: secret validated against `mono_connection.webhook_secret_hash` with a
 * SHA-256 lookup. No session auth — Monobank calls this directly.
 *
 * Secret transport (C1 — `docs/security/hardening/C1-mono-webhook-secret-in-url.md`):
 *   1. **Path param `:secret`** — the transport Monobank actually uses. Their
 *      `/personal/webhook` API accepts only a bare `webHookUrl`; there is no
 *      custom-header or signature config (unlike acquiring/checkout, which has
 *      `x-sign`). So the secret is structurally path-bound and stays that way.
 *      Its log-pipeline exposure is mitigated, not eliminated: URL redaction
 *      (`sensitiveUrl.ts` + Sentry hooks, C1 Phase 1) plus 90-day rotation
 *      (`rotateSecret.ts`) bound the blast radius.
 *   2. **`X-Mono-Webhook-Secret` HTTP header** — accepted as defense-in-depth
 *      for a future edge-proxy that rewrites the path secret into a header
 *      before the request reaches our log pipeline. Monobank itself cannot
 *      send it — this branch is never exercised by direct Monobank delivery.
 *
 * If both transports carry a value the header wins, so such an edge-rewrite
 * could take over transparently with no server change. The
 * `mono_webhook_secret_transport` counter tags which transport carried the
 * secret on each request (today: effectively always the path).
 *
 * Payload: `{ type: "StatementItem", data: { account, statementItem } }`.
 * Idempotent UPSERT by PK `(user_id, mono_tx_id)`.
 * Always returns 200 after successful write (Monobank retries on non-2xx).
 */

/**
 * Zod schema for the Monobank webhook payload.
 *
 * Mirrors the public `corporateWebHookData` shape from Monobank's OpenAPI
 * spec (https://api.monobank.ua/docs). String fields are bounded so a
 * malicious or buggy upstream cannot push arbitrarily-large blobs into our
 * INSERT — the global body limit is already 32KB (see `app.ts`), but a
 * second per-field belt is cheap insurance against a future limit bump.
 *
 * `Number.isFinite` guards on integer fields keep `NaN` / `Infinity` out of
 * the BIGINT columns (Postgres would coerce them to text and pgcrypto
 * helpers downstream would explode).
 */
/**
 * Валюта рахунку для stub-запису, створюваного вебхуком (`mono_account` ще
 * немає). `item.currencyCode` це валюта ОПЕРАЦІЇ, а не рахунку: покупка в
 * гривневому магазині доларовою карткою приходить із `currencyCode = 980`,
 * тож stub із цим кодом рахувався гривневим, а центи йшли в статистику як
 * копійки (баг 2026-11-25). Валюту рахунку видно лише з порівняння сум:
 * `amount === operationAmount` -> вона дорівнює `currencyCode`; гривнева
 * операція з різними сумами -> рахунок не гривневий, код невідомий (`0`,
 * його доб'є наступний `/connect`); валютна операція з різними сумами ->
 * гривневий рахунок. `0 <> 980`, тож `/api/mono/transactions` відсіче stub.
 */
export function stubAccountCurrencyCode(item: {
  amount: number;
  operationAmount: number;
  currencyCode: number;
}): number {
  const foreign = foreignAccountCurrencyCode(item);
  if (foreign !== null) return foreign;
  if (item.amount === item.operationAmount) return item.currencyCode;
  return CURRENCY.UAH;
}

// Postgres не приймає U+0000 ні в TEXT, ні в JSONB (`raw`), а одинокий
// сурогат ламає JSONB: такий рядок проходив схему і падав на INSERT з 500
// замість 400. Той самий критерій, що `hasUnstorableText` у синку.
const UNSTORABLE_TEXT_RE =
  // eslint-disable-next-line no-control-regex -- U+0000 і є тим, що шукаємо.
  /\u0000|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
const text = (max: number) =>
  z
    .string()
    .max(max)
    .refine((s) => !UNSTORABLE_TEXT_RE.test(s), "unstorable_text");

// 9999-12-31T23:59:59Z: далі `new Date(time * 1000).toISOString()` кидає
// RangeError (500) ще до запису, а такої мітки в Monobank бути не може.
const MAX_STATEMENT_TIME_SEC = 253_402_300_799;

const StatementItemSchema = z.object({
  id: text(64).min(1),
  time: z.number().int().nonnegative().max(MAX_STATEMENT_TIME_SEC),
  description: text(500).optional().default(""),
  mcc: z.number().int().nonnegative().max(99_999).default(0),
  originalMcc: z.number().int().nonnegative().max(99_999).optional(),
  hold: z.boolean().optional(),
  amount: z.number().int().finite(),
  operationAmount: z.number().int().finite(),
  currencyCode: z.number().int().nonnegative().max(9_999),
  commissionRate: z.number().int().finite().optional(),
  cashbackAmount: z.number().int().finite().optional(),
  balance: z.number().int().finite().optional(),
  comment: text(500).optional(),
  receiptId: text(64).optional(),
  invoiceId: text(64).optional(),
  counterEdrpou: text(32).optional(),
  counterIban: text(64).optional(),
  counterName: text(200).optional(),
});

const WebhookPayloadSchema = z.object({
  type: z.literal("StatementItem"),
  data: z.object({
    account: text(64).min(1),
    statementItem: StatementItemSchema,
  }),
});

type StatementItem = z.infer<typeof StatementItemSchema>;

interface UpsertRow {
  inserted: boolean;
  /** Рядок був soft-deleted до цього upsert-у (воскресіння). */
  was_deleted?: boolean;
  /** Валюта рахунку з `mono_account` (0 / null = невідома). */
  account_currency_code?: number | string | null;
}

/**
 * Currency symbols for the most common ISO-4217 codes Monobank issues.
 * Falls back to an empty prefix for unknown codes — the user will still see
 * the signed amount, which is the high-signal part. Kept inline (rather than
 * pulled from `@sergeant/shared`) because the push-payload formatter is the
 * only consumer; widening the surface would tempt over-localization.
 */
const CURRENCY_SYMBOL_BY_CODE: Record<number, string> = {
  980: "₴",
  840: "$",
  978: "€",
  826: "£",
  985: "zł",
};

/**
 * Format a signed kopeck/cent amount into a localized money string with a
 * leading sign glyph. Negative spends use the minus-sign character `−`
 * (U+2212) so the push displays the same glyph as Monobank's own
 * notifications instead of the ASCII hyphen.
 */
function formatMonoMoney(amountMinor: number, currencyCode: number): string {
  const symbol = CURRENCY_SYMBOL_BY_CODE[currencyCode] ?? "";
  const major = amountMinor / 100;
  const sign = major < 0 ? "−" : "+";
  const abs = formatNumberUk(Math.abs(major), {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return symbol ? `${sign}${abs} ${symbol}` : `${sign}${abs}`;
}

/**
 * Пуш для щойно вставленої операції виписки (формат як у нативних
 * сповіщень Monobank: сума зі знаком, опис і залишок). Викликається лише на
 * першій вставці (`inserted`).
 *
 * `item.amount` і `item.balance` лежать у валюті РАХУНКУ, а `item.currencyCode`
 * це валюта ОПЕРАЦІЇ (див. `stubAccountCurrencyCode`), тож символ береться з
 * `accountCurrencyCode`. Для валютної операції (`currencyCode` інший, суми
 * різні) сума операції в її валюті додається в дужках.
 */
export function buildMonoPushPayload(
  item: StatementItem,
  monoAccountId: string,
  accountCurrencyCode: number = stubAccountCurrencyCode(item),
): PushPayload {
  const baseAmountStr = formatMonoMoney(item.amount, accountCurrencyCode);
  const foreignOperation =
    item.currencyCode !== accountCurrencyCode &&
    item.operationAmount !== item.amount;
  const amountStr = foreignOperation
    ? `${baseAmountStr} (${formatMonoMoney(item.operationAmount, item.currencyCode)})`
    : baseAmountStr;
  const description = (item.description || "Операція").trim().slice(0, 80);
  const balanceStr =
    typeof item.balance === "number"
      ? formatMonoMoney(item.balance, accountCurrencyCode).replace(/^[+−]/, "")
      : null;
  const holdMarker = item.hold ? "(резерв) " : "";
  const body = balanceStr
    ? `${holdMarker}${description} · доступно ${balanceStr}`
    : `${holdMarker}${description}`;
  return {
    title: amountStr,
    body,
    data: {
      kind: "mono_tx",
      monoTxId: item.id,
      monoAccountId,
    },
    url: "/?module=finyk",
  };
}

/**
 * Read the webhook secret from either the `X-Mono-Webhook-Secret` header
 * (preferred — never logged, see C1) or the legacy `:secret` path param.
 * Returns `null` if neither is present or non-string. Header wins when both
 * exist so the rollout can flip Monobank between transports without any
 * server change.
 *
 * `transport` is reported back so the caller can bump a per-transport metric
 * counter and we can watch the legacy-path traffic drain to zero before we
 * remove the path route entirely.
 */
export function extractWebhookSecret(req: Request): {
  secret: string | null;
  transport: "header" | "legacy_path" | "missing";
} {
  const headerRaw = req.headers["x-mono-webhook-secret"];
  // Express types `headers[name]` як `string | string[] | undefined`. У
  // нашому випадку custom-header — завжди один-рядок; стек middleware
  // нормалізує дублі ще до того, як ми сюди дійдемо. Будь-яка не-string
  // форма трактується як відсутність header-у — bezpieka першочергова.
  if (typeof headerRaw === "string" && headerRaw.length > 0) {
    return { secret: headerRaw, transport: "header" };
  }
  const pathSecret = req.params["secret"];
  if (typeof pathSecret === "string" && pathSecret.length > 0) {
    return { secret: pathSecret, transport: "legacy_path" };
  }
  return { secret: null, transport: "missing" };
}

export async function webhookHandler(
  req: Request,
  res: Response,
): Promise<void> {
  const start = process.hrtime.bigint();
  const { secret, transport } = extractWebhookSecret(req);

  if (!secret) {
    monoWebhookReceivedTotal.inc({ status: "invalid_secret" });
    res.status(404).json({ error: "Not found" });
    return;
  }

  // Audit-trail metric: skupчені виклики з `transport=legacy_path` після
  // того, як Monobank flipped на header — сигнал, що десь пропустили
  // конфіг. Поки ми ще не мігрували — це просто шумовий tag.
  if (transport === "legacy_path") {
    logger.debug({
      msg: "mono_webhook_legacy_transport",
      transport,
    });
  }

  // Look up by SHA-256 of the path secret. Pre-hashing makes the WHERE
  // clause execute on a value the attacker has no preimage for, so the
  // B-tree probe time can no longer leak the original secret's prefix —
  // which the previous `WHERE webhook_secret = $1` design did despite the
  // app-side `timingSafeEqual` (the index walk happens BEFORE the row
  // reaches us). The unique index `mono_connection_webhook_secret_hash_idx`
  // makes this an O(log N) point lookup.
  const secretHash = webhookSecretHash(secret);
  const connResult = await query<{ user_id: string }>(
    "SELECT user_id FROM mono_connection WHERE webhook_secret_hash = $1 AND status = 'active'",
    [secretHash],
    { op: "mono_webhook_lookup" },
  );

  if (connResult.rows.length === 0) {
    monoWebhookReceivedTotal.inc({ status: "invalid_secret" });
    res.status(404).json({ error: "Not found" });
    return;
  }

  const userId = connResult!.rows[0]!.user_id;

  // Zod validation replaces hand-rolled type checks. A bad payload (missing
  // required keys, wrong types, oversized strings, NaN/Infinity in numeric
  // fields) becomes a 400 here, BEFORE any DB write — the inline guard
  // accepted e.g. `mcc: "string"` or `amount: NaN` because TypeScript types
  // were trusted at runtime. We log a coarse error path (no payload echo,
  // since untrusted input must not land in our logs) and bump the
  // `bad_payload` metric so spikes are observable.
  const parsed = WebhookPayloadSchema.safeParse(req.body);
  if (!parsed.success) {
    monoWebhookReceivedTotal.inc({ status: "bad_payload" });
    logger.warn({
      msg: "mono_webhook_bad_payload",
      issues: parsed.error.issues.map((i) => ({
        path: i.path.join("."),
        code: i.code,
      })),
    });
    emitSecurityEvent({
      event: "mono_webhook_bad_payload",
      severity: "high",
      details: `Zod validation failed: ${parsed.error.issues.map((i) => i.path.join(".") + ":" + i.code).join(", ")}`,
    });
    res.status(400).json({ error: "Invalid payload" });
    return;
  }

  const { account: monoAccountId, statementItem: item } = parsed.data.data;

  // RETURNING (xmax = 0) AS inserted is a Postgres trick: on a fresh INSERT
  // `xmax` is 0, on the UPDATE branch of ON CONFLICT it is the txid of the
  // updating transaction (non-zero). We use this to fire push notifications
  // only on first delivery and stay silent on retries — Monobank can re-send
  // the same statement item if our 200 response is lost.
  // Server-side MCC → category resolution. Returns NULL for MCC 0 / null /
  // unknown — caller stays NULL and the user can override via UI.
  // ON CONFLICT branch refreshes `category_slug` only when the user has not
  // manually overridden it (`category_overridden = FALSE`); otherwise
  // Monobank's refund-with-different-MCC events would silently undo a
  // user's correction.
  const categorySlug = categorizeMcc(item.mcc);

  const txUpsertSql = `INSERT INTO mono_transaction
       (user_id, mono_account_id, mono_tx_id, time, amount, operation_amount,
        currency_code, mcc, original_mcc, hold, description, comment,
        cashback_amount, commission_rate, balance, receipt_id, invoice_id,
        counter_edrpou, counter_iban, counter_name, raw, source,
        category_slug)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14,
             $15, $16, $17, $18, $19, $20, $21, 'webhook',
             $22)
     ON CONFLICT (user_id, mono_tx_id) DO UPDATE SET
       -- Гривнева сума рахувалась від старих сум: інші суми - перерахувати
       -- на наступному читанні (finyk-fx-nbu.md).
       amount_uah = CASE
         WHEN mono_transaction.amount IS DISTINCT FROM EXCLUDED.amount
           OR mono_transaction.operation_amount IS DISTINCT FROM EXCLUDED.operation_amount
         THEN NULL
         ELSE mono_transaction.amount_uah
       END,
       amount = EXCLUDED.amount,
       operation_amount = EXCLUDED.operation_amount,
       hold = EXCLUDED.hold,
       balance = EXCLUDED.balance,
       description = EXCLUDED.description,
       comment = EXCLUDED.comment,
       raw = EXCLUDED.raw,
       category_slug = CASE
         WHEN mono_transaction.category_overridden THEN mono_transaction.category_slug
         ELSE EXCLUDED.category_slug
       END,
       received_at = NOW(),
       -- Свіжа подія банку про операцію воскрешає рядок, який звірка холдів
       -- позначила скасованим (holdReconcile.ts): банк її знову віддав, тож
       -- проведена витрата не має лишатись невидимою.
       deleted_at = NULL
     -- Пізній ретрай старої hold-події після settle не має повертати стару
     -- суму і hold=true: проведений рядок (hold FALSE або NULL: обидва писачі
     -- пишуть hold ?? null, тож IS FALSE NULL не ловив) hold-подією не
     -- перезаписується (як data-66 для балансу). Тоді RETURNING порожній.
     WHERE NOT (EXCLUDED.hold IS TRUE AND mono_transaction.hold IS NOT TRUE)
     RETURNING (xmax = 0) AS inserted,
       -- Підзапит у RETURNING бачить знімок ДО цього оператора: старий стан.
       COALESCE((SELECT t.deleted_at IS NOT NULL FROM mono_transaction t
         WHERE t.user_id = $1 AND t.mono_tx_id = $3), FALSE) AS was_deleted,
       (SELECT a.currency_code FROM mono_account a
         WHERE a.user_id = $1 AND a.mono_account_id = $2) AS account_currency_code`;
  const txUpsertParams = [
    userId,
    monoAccountId,
    item.id,
    new Date(item.time * 1000).toISOString(),
    item.amount,
    item.operationAmount,
    item.currencyCode,
    item.mcc ?? null,
    item.originalMcc ?? null,
    item.hold ?? null,
    item.description ?? null,
    item.comment ?? null,
    item.cashbackAmount ?? null,
    item.commissionRate ?? null,
    item.balance ?? null,
    item.receiptId ?? null,
    item.invoiceId ?? null,
    item.counterEdrpou ?? null,
    item.counterIban ?? null,
    item.counterName ?? null,
    JSON.stringify(item),
    categorySlug,
  ];

  // Усі мутації під одним `BEGIN…COMMIT` через виділеного клієнта. Раніше
  // це були 4–5 послідовних `pool.query` без транзакції — partial failure
  // (SIGTERM між upsert-ом і UPDATE balance, OOM під час enrichment-INSERT)
  // лишав баланс/`last_event_at`/outbox у неузгодженому стані. Idempotency
  // на `(user_id, mono_tx_id)` рятує retry, але не rollback. Pattern
  // дзеркалить `modules/sync/sync.ts::syncPushAll`. Метрики `ok`/`error`/
  // `account_autocreated` емітяться ЛИШЕ після успішного COMMIT.
  const client = await pool.connect();
  let inserted = false;
  let resurrectedSettled = false;
  let upsertAccountCurrency: number | string | null | undefined;
  let autocreated = false;
  try {
    await client.query("BEGIN");

    // Серіалізація з disconnect / DELETE /api/mono/data / connect (`userLock.ts`).
    // Підключення шукали ПОЗА транзакцією, тож між пошуком і записом могли
    // пройти відключення і видалення даних: вебхук записав би операцію й
    // заглушку рахунку після видалення. Тому під локом перевіряємо ще раз,
    // що підключення з цим секретом досі активне; ні: відкат, 200 без запису
    // (не-200 Monobank ретраїть і зрештою вимикає вебхук).
    await lockMonoUser(client, userId);
    const stillActive = await client.query(
      `SELECT 1 FROM mono_connection
        WHERE user_id = $1 AND webhook_secret_hash = $2 AND status = 'active'`,
      [userId, secretHash],
    );
    if ((stillActive.rowCount ?? stillActive.rows?.length ?? 0) === 0) {
      await client.query("ROLLBACK");
      monoWebhookReceivedTotal.inc({ status: "invalid_secret" });
      logger.info({ msg: "mono_webhook_connection_gone" });
      res.status(200).json({ ok: true });
      return;
    }

    // SAVEPOINT навколо upsert-у: на 23503 (FK на `mono_account`) ми робимо
    // ROLLBACK TO SAVEPOINT і ретраїмо upsert після autocreate-у. Без
    // savepoint Postgres абортить усю транзакцію при першій помилці і
    // подальші client.query() кидають "current transaction is aborted".
    await client.query("SAVEPOINT mono_tx_upsert_attempt");
    let upsertResult: QueryResult<UpsertRow>;
    try {
      upsertResult = await client.query<UpsertRow>(txUpsertSql, txUpsertParams);
      await client.query("RELEASE SAVEPOINT mono_tx_upsert_attempt");
    } catch (err) {
      // Postgres SQLSTATE 23503 = foreign_key_violation. На цьому FK тільки
      // один зовнішній ключ — `(user_id, mono_account_id)` → `mono_account`.
      // Падає, коли Monobank доставляє транзакцію по рахунку, який ми ще не
      // зареєстрували (юзер відкрив нову банку/картку/jar після останнього
      // `/api/mono/connect` snapshot-у `client-info`). Раніше це валило
      // вебхук у 500 і Monobank деактивував webhook через ~5 хв ретраїв.
      // Тепер створюємо stub-запис з полів самого StatementItem (currency
      // + balance) і ретраїмо upsert один раз. Решта полів (type, masked_pan,
      // iban, ...) лишаються NULL — наступний `/connect` reconcile або
      // окремий backfill підтягне їх з `client-info`.
      //
      // `is_jar` (міграція 119) — НЕ косметика. Банка теж має рахунковий
      // id і теж шле statement-items, тож без цієї позначки заглушка під
      // банку осідала в таблиці КАРТОК: `/api/mono/accounts` віддавав її
      // безіменною карткою, а її баланс потрапляв у капітал двічі — раз
      // як картка, раз через `mono_jar`. `EXISTS` рахується всередині
      // того самого INSERT, тож зайвого round-trip немає. Якщо банка ще
      // не доїхала в `mono_jar` (створена й поповнена між двома
      // читаннями client-info) — прапорець лишиться FALSE, і рядок
      // добере реконсиляція в `upsertJars` на наступному синку.
      const code =
        err && typeof err === "object" && "code" in err
          ? (err as { code?: unknown }).code
          : undefined;
      if (code !== "23503") throw err;
      await client.query("ROLLBACK TO SAVEPOINT mono_tx_upsert_attempt");
      logger.warn({
        msg: "mono_webhook_account_autocreate",
        userId,
        monoAccountId,
        currencyCode: item.currencyCode,
        monoTxId: item.id,
      });
      await client.query(
        `INSERT INTO mono_account
           (user_id, mono_account_id, currency_code, balance, is_jar,
            last_seen_at)
         SELECT $1, $2, $3, $4,
                EXISTS (SELECT 1 FROM mono_jar j
                         WHERE j.user_id = $1 AND j.mono_jar_id = $2),
                NOW()
         ON CONFLICT (user_id, mono_account_id) DO NOTHING`,
        [
          userId,
          monoAccountId,
          stubAccountCurrencyCode(item),
          item.balance ?? null,
        ],
      );
      upsertResult = await client.query<UpsertRow>(txUpsertSql, txUpsertParams);
      autocreated = true;
    }

    // Баланс беремо лише з найсвіжішої відомої події рахунку (data-66).
    // Monobank ретраїть недоставлену подію через 60 і 600 с, тож стара
    // подія A може прийти ПІСЛЯ новішої B; без цієї умови `balance` з A
    // перезаписував би актуальний баланс з B аж до наступної транзакції.
    // Часу балансу в `mono_account` немає, тож мірилом служить
    // `mono_transaction.time` інших подій цього рахунку (індекс
    // `mono_tx_user_account_time_idx`); рівний час не блокує оновлення.
    // `last_seen_at` бампається завжди: подія по рахунку таки була.
    // Upsert, який відсікла умова `WHERE` (застаріла hold-подія), не повертає
    // рядка: баланс такої події теж застарілий.
    const staleHoldSkipped =
      Array.isArray(upsertResult.rows) && upsertResult.rows.length === 0;
    if (item.balance != null && !staleHoldSkipped) {
      await client.query(
        `UPDATE mono_account
         SET balance = CASE
               WHEN EXISTS (
                 SELECT 1 FROM mono_transaction t
                  WHERE t.user_id = $2
                    AND t.mono_account_id = $3
                    AND t.mono_tx_id <> $5
                    AND t.time > $4
               ) THEN mono_account.balance
               ELSE $1
             END,
             last_seen_at = NOW()
         WHERE user_id = $2 AND mono_account_id = $3`,
        [
          item.balance,
          userId,
          monoAccountId,
          new Date(item.time * 1000).toISOString(),
          item.id,
        ],
      );
    }

    await client.query(
      `UPDATE mono_connection
       SET last_event_at = NOW(), updated_at = NOW()
       WHERE user_id = $1`,
      [userId],
    );

    inserted = upsertResult.rows[0]?.inserted === true;
    // Операція вперше стала видимою як ПРОВЕДЕНА (рядок був soft-deleted, а
    // подія не холд): користувач отримує push, як для нової. Повтор тієї ж
    // події рядок уже не знайде deleted, тож дублів немає.
    resurrectedSettled =
      !inserted &&
      upsertResult.rows[0]?.was_deleted === true &&
      item.hold !== true;
    upsertAccountCurrency = upsertResult.rows[0]?.account_currency_code;

    if (inserted) {
      await client.query(
        `INSERT INTO mono_ai_enrichment_queue (user_id, mono_tx_id)
         VALUES ($1, $2)
         ON CONFLICT (user_id, mono_tx_id) DO NOTHING`,
        [userId, item.id],
      );
    }

    await client.query("COMMIT");
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch {
      /* ignore secondary rollback failure — original error matters more */
    }
    const ms = elapsedMs(start);
    monoWebhookReceivedTotal.inc({ status: "error" });
    monoWebhookDurationMs.observe({ status: "error" }, ms);
    // serializeError strips pg-error fields (detail/where/internalQuery/table)
    // that inline raw row values — transaction description, counterName,
    // counterIban — which the key-name redactor cannot catch by field name.
    logger.error({
      msg: "mono_webhook_error",
      err: serializeError(err, { includeStack: true }),
    });
    throw err;
  } finally {
    client.release();
  }

  const ms = elapsedMs(start);
  if (autocreated)
    monoWebhookReceivedTotal.inc({ status: "account_autocreated" });
  monoWebhookReceivedTotal.inc({ status: "ok" });
  monoWebhookDurationMs.observe({ status: "ok" }, ms);

  logger.info({
    msg: "mono_webhook_processed",
    monoAccountId,
    monoTxId: item.id,
    inserted,
  });

  res.status(200).json({ ok: true });

  // Fan-out push notification AFTER the 200 response — sendToUserQuietly
  // never throws (logs internally on failure), but we still defer until
  // after `res.json()` so a slow APNs/FCM round-trip can't extend the
  // webhook latency window. Skip on duplicate deliveries (`inserted` is
  // false on the UPDATE branch of ON CONFLICT) so Monobank's retries
  // don't spam the user.
  if (!inserted && !resurrectedSettled) return;
  // Тумблер «Операції Monobank» і тихі години в поясі людини (міграція 168,
  // спека notifications-quiet-hours-and-device-time): одне читання за PK
  // після відповіді Monobank. У тиху годину push не йде зовсім, без
  // зведення (Б-1 (А)); операція вже записана і видна у Фініку.
  const verdict = await loadMonoPushVerdict(userId, new Date());
  // Push Фініка про ліміт 80 % / 100 % (Ф-4 (б)): лише нова гривнева
  // витрата може перетнути поріг; надходження чи повтор доставки ні.
  // Окремий тумблер, стеля й тихі години (`finyk/push/limitPush.ts`),
  // незалежно від вердикту push про саму операцію.
  // Валюта РАХУНКУ, не операції: валютна покупка гривневою карткою це
  // гривнева витрата (`amount` уже в гривні), а гривнева покупка доларовою
  // карткою ні.
  const dbAccountCurrency = Number(upsertAccountCurrency);
  const accountCurrencyCode =
    Number.isInteger(dbAccountCurrency) && dbAccountCurrency > 0
      ? dbAccountCurrency
      : stubAccountCurrencyCode(item);
  if (item.amount < 0 && accountCurrencyCode === CURRENCY.UAH) {
    void runFinykLimitPushQuietly(
      finykPushDbFromQuery(query),
      userId,
      new Date(),
      "mono_webhook",
    );
  }
  if (verdict !== "send") {
    // Без суми й опису операції (Hard Rule #21).
    logger.info({
      msg: "mono_push_skipped",
      reason: verdict,
      monoTxId: item.id,
    });
    return;
  }
  void sendToUserQuietly(
    userId,
    buildMonoPushPayload(item, monoAccountId, accountCurrencyCode),
    { module: "mono" },
  );
}
