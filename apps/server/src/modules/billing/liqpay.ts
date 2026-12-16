/**
 * LiqPay payment-provider — live (Phase 7 UA billing).
 *
 * LiqPay = еквайринг ПриватБанку, привʼязаний до українського ФОП. Модель
 * рекурентки — **провайдер-керована**: `action:subscribe, subscribe:1,
 * subscribe_periodicity:month` → LiqPay сам щомісяця списує й шле callback
 * `action:regular`. Ми лише обробляємо вхідні callback-и; скасування —
 * `action:unsubscribe` (server-to-server).
 *
 * Транспорт усюди — пара `data` = base64(JSON), `signature` =
 * base64(sha1(private_key + data + private_key)). Доку LiqPay має
 * розбіжність (опис згадує sha3-256, але ВСІ код-приклади — sha1); робоча
 * реалізація — sha1, зафіксовано константою {@link SIGNATURE_ALGO}. Якщо
 * акаунт колись перемкнуть на sha3-256 — міняється лише ця константа.
 *
 * Секрети (`LIQPAY_PRIVATE_KEY`) ніколи не логуються (Hard Rule #21).
 */
import crypto from "node:crypto";
import type { Pool, PoolClient } from "pg";
import type {
  BillingCheckoutResponse,
  BillingPortalResponse,
  BillingSubscriptionStatus,
} from "@sergeant/shared";
import { env } from "../../env/env.js";
import { logger } from "../../obs/logger.js";
import { billingPaymentReversedTotal } from "../../obs/metrics.js";
import type {
  BillingProvider,
  CancelSubscriptionOutcome,
  ProviderCheckoutInput,
  ProviderPortalInput,
} from "./provider.js";
import { isoOrNull } from "./stripeShared.js";
import {
  LIQPAY_API_VERSION,
  LIQPAY_CHECKOUT_URL,
  encodeData,
  getLiqPayKeys,
  signData,
  unsubscribeLiqPayOrder,
} from "./liqpayRemote.js";
import {
  findSupersededRecurrence,
  isSupersededRecurrence,
  recordSupersededRecurrence,
  settleSupersededRecurrence,
  type PreviousRecurrence,
} from "./supersede.js";

// Транспорт (`data`/`signature`) живе в `liqpayRemote.ts`; ре-експорт лишає
// публічну поверхню модуля незмінною для тестів.
export { encodeData, signData };

const ACTIVE_STATUSES = new Set(["active", "trialing"]);

/**
 * LiqPay `status`-и, що означають успішне списання/підписку.
 *
 * `sandbox` тут навмисно НЕМА: це статус тестового платежу, за яким не
 * стоїть жодної гривні. Доки він лежав у цьому наборі, будь-який callback зі
 * `status:"sandbox"` на бойових ключах видавав місяць Pro безкоштовно.
 * Приймаємо його лише під sandbox-ключем — див. {@link sandboxPaymentsAccepted}.
 */
const SUCCESS_STATUSES = new Set(["success", "subscribed"]);
/**
 * Фінальні невдачі списання — єдині статуси, що можуть поставити `past_due`
 * (і лише для рекурентного `action:regular`). Явний allowlist, а не «решта»:
 * доти будь-який незнайомий статус (`3ds_verify`, `otp_verify`, `hold_wait`…)
 * валив оплачену підписку в dunning (аудит logic-17, ADR-0003 Amended
 * 2026-11-21).
 */
const FAILURE_STATUSES = new Set(["failure", "error"]);
/**
 * Відомі проміжні стани (`wait_*`, `*_verify` як `3ds_verify`/`otp_verify`,
 * `*_wait` як `hold_wait`, `processing`, `prepared`) — фінального рішення ще
 * нема, підписку не чіпаємо. Невідомі статуси трактуємо так само, але з
 * warn-логом, щоб новий статус LiqPay не пройшов непоміченим.
 */
function isPendingStatus(status: string): boolean {
  return (
    status === "processing" ||
    status === "prepared" ||
    /^wait_|_verify$|_wait$/.test(status)
  );
}

function getAppBaseUrl(): string {
  return (
    process.env["PUBLIC_WEB_BASE_URL"] ||
    process.env["VITE_PUBLIC_APP_URL"] ||
    process.env["BETTER_AUTH_URL"] ||
    "http://localhost:5173"
  ).replace(/\/+$/, "");
}

/** Sandbox-ключі LiqPay мають префікс `sandbox_` у public_key. */
function modeFromPublicKey(publicKey: string): "test" | "live" {
  return publicKey.startsWith("sandbox_") ? "test" : "live";
}

/**
 * Чи можна довіряти `status:"sandbox"` як оплаті. Так — тільки коли ми самі
 * працюємо на sandbox-ключі. Ключів немає → відповідь «ні»: безпечний бік
 * помилки тут — не видати Pro, а не видати його задарма.
 */
function sandboxPaymentsAccepted(): boolean {
  const publicKey = env.LIQPAY_PUBLIC_KEY;
  return publicKey ? modeFromPublicKey(publicKey) === "test" : false;
}

/**
 * order_id кодує userId у hex, щоб callback відновив користувача без
 * окремої mapping-таблиці. hex-charset `[0-9a-f]` не конфліктує з
 * роздільником `_`. Формат: `srg_<hex(userId)>_<nonce>`.
 */
export function encodeOrderId(userId: string): string {
  const hex = Buffer.from(userId, "utf8").toString("hex");
  const nonce = crypto.randomBytes(8).toString("hex");
  return `srg_${hex}_${nonce}`;
}

export function decodeUserIdFromOrderId(orderId: string): string | null {
  const parts = orderId.split("_");
  if (parts.length < 3 || parts[0] !== "srg") return null;
  try {
    const decoded = Buffer.from(parts[1] ?? "", "hex").toString("utf8");
    return decoded.length > 0 ? decoded : null;
  } catch {
    return null;
  }
}

function timingSafeEqualStr(a: string, b: string): boolean {
  const ab = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  if (ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
}

interface LiqPayCallback {
  status?: string;
  action?: string;
  order_id?: string;
  payment_id?: string | number;
  transaction_id?: string | number;
  amount?: number;
  currency?: string;
  err_code?: string;
  err_description?: string;
}

/** Розбирає base64 `data` → callback JSON. Експортовано для тестів. */
export function parseCallbackData(data: string): LiqPayCallback {
  const json = Buffer.from(data, "base64").toString("utf8");
  return JSON.parse(json) as LiqPayCallback;
}

interface BillingRow {
  id: string | number;
  provider: string;
  plan: string | null;
  status: string;
  current_period_end: Date | string | null;
  cancel_at_period_end: boolean;
}

function serializeBillingRow(
  row: BillingRow | null,
): BillingSubscriptionStatus {
  return {
    subscription: row
      ? {
          id: Number(row.id),
          provider:
            row.provider as BillingSubscriptionStatus["subscription"]["provider"],
          plan: row.plan as BillingSubscriptionStatus["subscription"]["plan"],
          status: row.status,
          active: ACTIVE_STATUSES.has(row.status),
          currentPeriodEnd: isoOrNull(row.current_period_end),
          cancelAtPeriodEnd: row.cancel_at_period_end === true,
        }
      : {
          id: null,
          provider: null,
          plan: null,
          status: null,
          active: false,
          currentPeriodEnd: null,
          cancelAtPeriodEnd: false,
        },
  };
}

async function readLatestSubscription(
  pool: Pool,
  userId: string,
): Promise<BillingRow | null> {
  const { rows } = await pool.query<BillingRow>(
    `SELECT id, provider, plan, status, current_period_end, cancel_at_period_end
       FROM subscriptions
      WHERE user_id = $1
      ORDER BY
        CASE WHEN status IN ('active', 'trialing') THEN 0 ELSE 1 END,
        updated_at DESC
      LIMIT 1`,
    [userId],
  );
  return rows[0] ?? null;
}

/**
 * Місячна ціна Pro у гривнях-decimal для LiqPay `amount`
 * (env тримає копійки як number — Hard Rule #1; ділимо на 100 на межі).
 */
function proAmountUah(): number {
  return env.PRO_MONTHLY_UAH_KOPIYKAS / 100;
}

/** `YYYY-MM-DD HH:MM:SS` у UTC — формат LiqPay `subscribe_date_start`. */
function liqpayDateStart(now: Date): string {
  return now.toISOString().slice(0, 19).replace("T", " ");
}

interface LiqPayCallbackContext {
  userId: string;
  orderId: string;
  status: string;
  action: string;
  paymentId: string | null;
}

/**
 * Чи приходив уже для ЦЬОГО `order_id` callback скасування підписки
 * (`action:unsubscribe`). `reversed` сюди НЕ входить: це повернення одного
 * платежу, а не кінець підписки (ADR-0003 Amended 2026-11-21) — доти один
 * рефанд назавжди блокував усі наступні списання цього order_id.
 *
 * Потрібно тому, що порядок доставки LiqPay не гарантований, а гілка
 * скасування — це `UPDATE ... WHERE status IN (активні)`: якщо активного
 * рядка ще нема, вона тихий no-op без жодного сліду в `subscriptions`. Далі
 * приходив `success` і спокійно вставляв місяць Pro за скасований платіж.
 * Дедуп по `payment_id` тут не рятує — це РІЗНІ події, і кожна легітимно
 * своя. Слід лишається лише в `billing_webhook_events`, тож питаємо її.
 */
async function hasCancellationEvent(
  client: PoolClient,
  orderId: string,
): Promise<boolean> {
  const { rows } = await client.query(
    `SELECT 1
       FROM billing_webhook_events
      WHERE provider = 'liqpay'
        AND event_type LIKE 'unsubscribe:%'
        AND payload->>'order_id' = $1
      LIMIT 1`,
    [orderId],
  );
  return rows.length > 0;
}

/**
 * Обробка одного верифікованого callback-у. Виконується всередині транзакції.
 *
 * @returns замінену рекурентку, яку треба скасувати у провайдера ПІСЛЯ COMMIT
 *   (див. `supersede.ts`), або `null`.
 *
 * Скасування (`unsubscribe`) і невдале списання скоуплені на `order_id`
 * callback-у: у користувача може бути кілька order_id (нова підписка замінила
 * стару), і термінальна подія СТАРОГО order_id не має гасити рядок НОВОГО.
 * Рядок без order_id (NULL) гаситься як і раніше.
 *
 * Семантика статусів — ADR-0003 (Amended 2026-11-21, аудит logic-17):
 * `reversed` = повернення одного платежу, підписку не чіпає (лише лог,
 * метрика і запис у `billing_webhook_events`); `past_due` — лише на
 * `failure`/`error` рекурентного списання (`action:regular`); решта статусів —
 * pending.
 */
async function applyLiqPayCallback(
  client: PoolClient,
  { userId, orderId, status, action, paymentId }: LiqPayCallbackContext,
): Promise<PreviousRecurrence | null> {
  if (action === "unsubscribe") {
    // Оплачений період доживає до кінця: `cancel_at_period_end` + статус
    // лишається, доступ згасає сам, коли `current_period_end` мине
    // (`getUserPlan` відсікає прострочені рядки). `canceled` одразу лише
    // для рядка, чий період уже минув або не заданий.
    await client.query(
      `UPDATE subscriptions
          SET cancel_at_period_end = TRUE,
              status = CASE
                WHEN current_period_end IS NULL OR current_period_end <= NOW()
                THEN 'canceled'
                ELSE status
              END,
              updated_at = NOW()
        WHERE user_id = $1 AND provider = 'liqpay'
          AND (provider_subscription_id = $2 OR provider_subscription_id IS NULL)
          AND status IN ('active', 'trialing', 'past_due')`,
      [userId, orderId],
    );
    return null;
  }

  if (status === "reversed") {
    // Повернення одного платежу (рефанд/chargeback): доступ і рекурентку не
    // чіпаємо — скасовує підписку лише `unsubscribe`. Сигнал для людини:
    // warn-лог + метрика; сам callback уже лежить у `billing_webhook_events`.
    billingPaymentReversedTotal.inc({ provider: "liqpay" });
    logger.warn({
      msg: "liqpay_payment_reversed",
      orderId,
      paymentId,
      action,
    });
    return null;
  }

  if (isPendingStatus(status)) {
    // 3DS/OTP/холд-очікування — фінальний callback прийде окремо.
    return null;
  }

  if (status === "sandbox" && !sandboxPaymentsAccepted()) {
    // Тестовий платіж на бойових ключах — не оплата. Нічого не міняємо:
    // провалити його в гілку `past_due` нижче означало б збити живу підписку.
    logger.warn({ msg: "liqpay_sandbox_status_on_live_keys", orderId });
    return null;
  }

  if (SUCCESS_STATUSES.has(status) || status === "sandbox") {
    if (await hasCancellationEvent(client, orderId)) {
      logger.warn({
        msg: "liqpay_success_after_cancellation_ignored",
        orderId,
        status,
      });
      return null;
    }
    // Підписку замінила нова (supersede.ts): це запізніле списання по вже
    // заміненій рекуренції. Воно не має ні оживляти її, ні витісняти нову;
    // скасування старої добʼє ретрай.
    if (await isSupersededRecurrence(client, "liqpay", orderId)) {
      logger.warn({
        msg: "liqpay_success_for_superseded_order_ignored",
        status,
      });
      return null;
    }
    // Наступне списання LiqPay робить сам через місяць (action:regular).
    const periodEnd = new Date();
    periodEnd.setMonth(periodEnd.getMonth() + 1);
    // Живий рядок іншої рекурентки (інший провайдер чи інший order_id)
    // не перезаписуємо мовчки: спершу запамʼятовуємо її, нижче скасовуємо
    // на боці провайдера (аудит data-21). Читаємо ДО upsert-у.
    const previous = await findSupersededRecurrence(client, userId, {
      provider: "liqpay",
      subscriptionId: orderId,
    });
    // `cancel_at_period_end` скидаємо, коли `provider_subscription_id`
    // змінився: прапорець належав СТАРІЙ підписці, нова його успадковувати не
    // мусить (аудит data-20). Той самий order_id (наступні списання) прапорець
    // зберігає.
    await client.query(
      `INSERT INTO subscriptions
         (user_id, provider, plan, status, provider_subscription_id, current_period_end)
       VALUES ($1, 'liqpay', 'pro', 'active', $2, $3)
       ON CONFLICT (user_id) WHERE status IN ('active', 'trialing', 'past_due') DO UPDATE SET
         plan = EXCLUDED.plan,
         status = 'active',
         cancel_at_period_end = CASE
           WHEN subscriptions.provider = 'liqpay'
            AND subscriptions.provider_subscription_id IS NOT DISTINCT FROM
                COALESCE(EXCLUDED.provider_subscription_id, subscriptions.provider_subscription_id)
           THEN subscriptions.cancel_at_period_end
           ELSE FALSE
         END,
         provider = 'liqpay',
         provider_subscription_id = COALESCE(EXCLUDED.provider_subscription_id, subscriptions.provider_subscription_id),
         current_period_end = EXCLUDED.current_period_end,
         updated_at = NOW()`,
      [userId, orderId, periodEnd],
    );
    // Намір скасувати попередню рекурентку пишемо в цю ж транзакцію; сам
    // виклик LiqPay/іншого провайдера йде після COMMIT і активацію не
    // відкочує (supersede.ts).
    return previous
      ? recordSupersededRecurrence(client, userId, previous)
      : null;
  }

  if (!FAILURE_STATUSES.has(status)) {
    // Невідомий статус — фінального рішення не знаємо, тож як pending: не
    // збиваємо оплачену підписку в dunning, але лишаємо слід.
    logger.warn({ msg: "liqpay_callback_unknown_status", status, action });
    return null;
  }

  if (action !== "regular") {
    // Невдалий перший checkout (`subscribe`/`pay`) рядка не створює і не має
    // чіпати живу підписку: dunning — лише для рекурентного списання.
    return null;
  }

  // Невдале рекурентне списання на активній підписці того ж order_id →
  // past_due (dunning).
  await client.query(
    `UPDATE subscriptions
        SET status = 'past_due', updated_at = NOW()
      WHERE user_id = $1 AND provider = 'liqpay' AND status = 'active'
        AND (provider_subscription_id = $2 OR provider_subscription_id IS NULL)`,
    [userId, orderId],
  );
  return null;
}

export const liqpayProvider: BillingProvider = {
  id: "liqpay",

  async createCheckoutSession(
    input: ProviderCheckoutInput,
  ): Promise<BillingCheckoutResponse> {
    const { publicKey, privateKey } = getLiqPayKeys();
    const baseUrl = getAppBaseUrl();
    const orderId = encodeOrderId(input.user.id);
    const payload = {
      version: LIQPAY_API_VERSION,
      public_key: publicKey,
      action: "subscribe",
      amount: proAmountUah(),
      currency: "UAH",
      description: "Sergeant Pro: місячна підписка",
      order_id: orderId,
      subscribe: 1,
      subscribe_date_start: liqpayDateStart(new Date()),
      subscribe_periodicity: "month",
      server_url: `${baseUrl.replace(/:5173$/, ":3000")}/api/billing/liqpay-callback`,
      result_url: `${baseUrl}/pricing?checkout=success`,
    };
    const data = encodeData(payload);
    const signature = signData(data, privateKey);
    const url = `${LIQPAY_CHECKOUT_URL}?data=${encodeURIComponent(
      data,
    )}&signature=${encodeURIComponent(signature)}`;

    // Рядок у subscriptions створюється callback-ом (як у Stripe-flow) —
    // тут не INSERT-имо 'incomplete'-псевдостатус.
    return {
      ok: true,
      mode: modeFromPublicKey(publicKey),
      sessionId: orderId,
      url,
    };
  },

  createCustomerPortalSession(
    _input: ProviderPortalInput,
  ): Promise<BillingPortalResponse> {
    // LiqPay не має Customer Portal — керування через власну кнопку в
    // застосунку (Settings → «Скасувати Pro» → POST /api/billing/cancel).
    return Promise.resolve({
      ok: true,
      url: `${getAppBaseUrl()}/settings?billing=manage`,
    });
  },

  getSubscriptionStatus(
    pool: Pool,
    userId: string,
  ): Promise<BillingSubscriptionStatus> {
    return readLatestSubscription(pool, userId).then(serializeBillingRow);
  },

  verifyWebhookSignature(data: string, signature: string): boolean {
    const { privateKey } = getLiqPayKeys();
    return timingSafeEqualStr(signData(data, privateKey), signature);
  },

  async processWebhook(pool: Pool, data: string): Promise<void> {
    const cb = parseCallbackData(data);
    const orderId = cb.order_id;
    if (!orderId) return;
    const userId = decodeUserIdFromOrderId(orderId);
    if (!userId) {
      logger.warn({ msg: "liqpay_callback_unresolved_order", orderId });
      return;
    }

    const status = cb.status ?? "";
    const action = cb.action ?? "";
    const paymentRef = cb.payment_id ?? cb.transaction_id;
    const hasPaymentRef =
      paymentRef !== undefined && paymentRef !== null && paymentRef !== "";

    // Callback без статусу або (крім unsubscribe-підтвердження) без
    // payment_id/transaction_id не несе платежу, який можна застосувати, а
    // fallback-ключ `order_id:status:action` для нього злив би різні події в
    // один дедуп-рядок. Відкидаємо ДО дедуп-INSERT; 200, як і для інших
    // невирішуваних callback-ів вище, щоб LiqPay не ретраїв сміття вічно.
    if (!status || (!hasPaymentRef && action !== "unsubscribe")) {
      logger.warn({
        msg: "liqpay_callback_incomplete",
        orderId,
        action,
        hasStatus: Boolean(status),
        hasPaymentRef,
      });
      return;
    }

    // Idempotency: dedup по (provider, provider_event_id). Ключ — це
    // payment_id/transaction_id І статус: один платіж проходить кілька
    // статусів (`3ds_verify` -> `success` -> `reversed`), і ключ лише з
    // payment_id ковтав би кожен наступний як дубль. Fallback
    // `order_id:status:action` — лише для unsubscribe-підтверджень без payment id.
    const eventId = hasPaymentRef
      ? `${String(paymentRef)}:${status}`
      : `${orderId}:${status}:${action}`;
    // До цього ключа рядки писались голим payment_id: такий рядок з тим самим
    // типом події теж вважаємо дублем, щоб ретрай callback-у, що був оброблений
    // до деплою, не застосувався вдруге.
    const legacyEventId = hasPaymentRef ? String(paymentRef) : null;

    // Дедуп-рядок І вся обробка — в ОДНІЙ транзакції (дзеркало
    // `processStripeWebhook`). Доти дедуп-INSERT ішов окремим автокоміт-ним
    // `pool.query` ДО обробки: падіння після нього залишало «вже оброблено»
    // назавжди, LiqPay на ретраї отримував 200, підписка не активувалась
    // ніколи — а гроші вже списані. ROLLBACK знімає і дедуп-рядок, тож
    // ретрай провайдера справді повторює роботу.
    let toCancel: PreviousRecurrence | null = null;
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const inserted = await client.query(
        `INSERT INTO billing_webhook_events (provider, provider_event_id, event_type, payload)
         SELECT 'liqpay', $1, $2, $3::jsonb
          WHERE NOT EXISTS (
            SELECT 1 FROM billing_webhook_events
             WHERE provider = 'liqpay'
               AND provider_event_id = $4::text
               AND event_type = $2
          )
         ON CONFLICT (provider, provider_event_id) DO NOTHING
         RETURNING id`,
        [eventId, `${action}:${status}`, JSON.stringify(cb), legacyEventId],
      );
      if (inserted.rowCount === 0) {
        // Повторна доставка — вже оброблено.
        await client.query("COMMIT");
        return;
      }

      toCancel = await applyLiqPayCallback(client, {
        userId,
        orderId,
        status,
        action,
        paymentId:
          cb.payment_id === undefined || cb.payment_id === null
            ? null
            : String(cb.payment_id),
      });
      await client.query("COMMIT");
    } catch (err) {
      try {
        await client.query("ROLLBACK");
      } catch {
        /* ignore rollback error */
      }
      throw err;
    } finally {
      client.release();
    }
    if (toCancel) await settleSupersededRecurrence(pool, toCancel);
  },

  async cancelSubscription(
    pool: Pool,
    userId: string,
  ): Promise<CancelSubscriptionOutcome> {
    const { rows } = await pool.query<{
      provider_subscription_id: string | null;
      cancel_at_period_end: boolean;
    }>(
      `SELECT provider_subscription_id, cancel_at_period_end
         FROM subscriptions
        WHERE user_id = $1 AND provider = 'liqpay'
          AND status IN ('active', 'trialing', 'past_due')
        ORDER BY updated_at DESC
        LIMIT 1`,
      [userId],
    );
    const row = rows[0];
    if (!row) return "none"; // нема активної LiqPay-підписки
    // Уже скасовано до кінця періоду — LiqPay вдруге не смикаємо: що він
    // відповість на повторний `unsubscribe`, нам не гарантовано, а скасування
    // без того підтверджене.
    if (row.cancel_at_period_end === true) return "already_canceling";
    const orderId = row.provider_subscription_id;
    if (!orderId) return "none"; // без order_id провайдеру нічого не наказати

    await unsubscribeLiqPayOrder(orderId);

    // Доступ лишається до кінця оплаченого періоду (ADR-1.11 семантика).
    await pool.query(
      `UPDATE subscriptions
          SET cancel_at_period_end = TRUE, updated_at = NOW()
        WHERE user_id = $1 AND provider = 'liqpay'
          AND status IN ('active', 'trialing', 'past_due')`,
      [userId],
    );
    return "canceled";
  },
};
