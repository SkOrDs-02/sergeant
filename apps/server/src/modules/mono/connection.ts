import type { Request, Response } from "express";
import crypto from "node:crypto";
import { env } from "../../env/env.js";
import { pool, query } from "../../db.js";
import { logger } from "../../obs/logger.js";
import {
  AppError,
  ExternalServiceError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from "../../obs/errors.js";
import {
  MonoConnectResponseSchema,
  MonoDisconnectResponseSchema,
  MonoSyncStateSchema,
} from "../../http/schemas.js";
import {
  encryptTokenWithRing,
  tokenFingerprint,
  webhookSecretHash,
} from "./crypto.js";
import {
  monoKeyRing,
  decryptAndLazyReencrypt,
  type MonoTokenRow,
} from "./tokenStore.js";
import { lockMonoUser } from "./userLock.js";
import { scheduleHistoryBackfill } from "./historyFetch.js";
import { abortBackfill } from "./backfillGuard.js";
import { clearBackfillProgress } from "./backfill.js";
import {
  markJarsRefreshed,
  upsertJars,
  type MonoClientInfoJar,
} from "./jars.js";

/**
 * POST /api/mono/connect  — register Monobank webhook + persist connection.
 * POST /api/mono/disconnect — unregister webhook + delete the `mono_connection`
 *   row (token and webhook secret hash) and stop a running backfill. The
 *   already-synced `mono_account` / `mono_transaction` / `mono_jar` data is NOT
 *   deleted («лишити історію» типове, рішення власника 2026-11-29); видалення
 *   це окрема явна дія `DELETE /api/mono/data` (`dataDeletion.ts`).
 * GET  /api/mono/sync-state — lightweight connection status from DB.
 *
 * All three require an authenticated session (`req.user`).
 * Gated behind `MONO_WEBHOOK_ENABLED`.
 */

/** Timeout for outbound Monobank API calls (client-info, webhook register). */
export const MONO_API_TIMEOUT_MS = 15_000;

interface AuthedRequest extends Request {
  user?: { id: string };
}

function assertWebhookEnabled(): void {
  if (!env.MONO_WEBHOOK_ENABLED) {
    throw new NotFoundError("Monobank webhook integration is disabled");
  }
}

function getUserId(req: AuthedRequest): string {
  const userId = req.user?.id;
  if (!userId) {
    throw new UnauthorizedError("Потрібна автентифікація");
  }
  return userId;
}

interface MonoClientInfoAccount {
  id: string;
  sendId?: string;
  type?: string;
  currencyCode?: number;
  cashbackType?: string;
  maskedPan?: string[];
  iban?: string;
  balance?: number;
  creditLimit?: number;
}

interface MonoClientInfoResponse {
  accounts?: MonoClientInfoAccount[];
  jars?: MonoClientInfoJar[];
  [key: string]: unknown;
}

/**
 * Знімає вебхук у Monobank (`webHookUrl: ""`). Повертає `true` лише на 2xx.
 * Лог без токена, секрету й тіла відповіді банку (Hard Rule #21): статус і
 * відбиток токена.
 */
async function unregisterMonoWebhook(
  token: string,
  msg: string,
): Promise<boolean> {
  try {
    const res = await fetch("https://api.monobank.ua/personal/webhook", {
      method: "POST",
      headers: {
        "X-Token": token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ webHookUrl: "" }),
      signal: AbortSignal.timeout(MONO_API_TIMEOUT_MS),
    });
    if (!res.ok) {
      logger.warn({
        msg,
        status: res.status,
        fingerprint: tokenFingerprint(token),
      });
      return false;
    }
    return true;
  } catch (err) {
    logger.warn({
      msg,
      fingerprint: tokenFingerprint(token),
      err: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
}

async function assertNoForeignHistory(
  userId: string,
  newIds: string[],
  client?: {
    query: (sql: string, params?: unknown[]) => Promise<{ rows: unknown[] }>;
  },
): Promise<void> {
  const storedSql = `SELECT mono_account_id AS id FROM mono_account WHERE user_id = $1
     UNION
     SELECT mono_jar_id AS id FROM mono_jar WHERE user_id = $1`;
  const stored = client
    ? await client.query(storedSql, [userId])
    : await query<{ id: string }>(storedSql, [userId], {
        op: "mono_connect_stored_ids",
      });
  const storedIds = (stored.rows as { id: string }[]).map((r) => r.id);
  if (storedIds.length === 0) return;
  // Порожні рахунки І банки в client-info: збій чи деградація банку, а не
  // «чужа історія». 409 з порадою «видали історію» змусив би людину стерти
  // власні дані через збій апстріму: віддаємо 502, нічого не записуючи.
  if (newIds.length === 0) {
    logger.warn({ msg: "mono_connect_client_info_empty" });
    throw new AppError("Monobank не повернув рахунки. Спробуй трохи пізніше.", {
      status: 502,
      code: "MONO_UPSTREAM_EMPTY",
    });
  }
  const fresh = new Set(newIds);
  if (storedIds.some((id) => fresh.has(id))) return;
  logger.info({
    msg: "mono_connect_foreign_history",
    storedCount: storedIds.length,
    newCount: fresh.size,
  });
  throw new AppError(
    "На акаунті лишилась історія іншого підключення Monobank. Видали її або підключи той самий банк.",
    { status: 409, code: "MONO_HISTORY_FROM_OTHER_CLIENT" },
  );
}

export async function connectHandler(
  req: Request,
  res: Response,
): Promise<void> {
  assertWebhookEnabled();
  const userId = getUserId(req as AuthedRequest);

  // `req.body` може бути `undefined` (немає JSON-тіла): це 400, не 500.
  const { token } = (req.body ?? {}) as { token?: string };
  if (!token || typeof token !== "string" || token.length < 10) {
    throw new ValidationError("Invalid or missing token");
  }

  const ring = monoKeyRing();
  if (!ring) {
    throw new AppError("Server misconfigured: missing encryption key", {
      status: 500,
      code: "MONO_MISCONFIGURED",
    });
  }

  let clientInfoRes: globalThis.Response;
  try {
    clientInfoRes = await fetch(
      "https://api.monobank.ua/personal/client-info",
      {
        headers: { "X-Token": token },
        signal: AbortSignal.timeout(MONO_API_TIMEOUT_MS),
      },
    );
  } catch (err) {
    logger.warn({
      msg: "mono_connect_client_info_timeout",
      fingerprint: tokenFingerprint(token),
      err: err instanceof Error ? err.message : String(err),
    });
    throw new AppError(
      "Monobank API не відповідає. Спробуй за кілька хвилин.",
      {
        status: 504,
        code: "MONO_TIMEOUT",
      },
    );
  }
  if (!clientInfoRes.ok) {
    // Upstream body може містити внутрішні деталі Monobank (стек/чужі
    // header-и в HTML, ID запиту тощо) — фронту воно ні до чого і часто
    // мінливе, тож логуємо в server-only warn і повертаємо лише наш
    // нормалізований error/code.
    const body = await clientInfoRes.text();
    logger.warn({
      msg: "mono_connect_client_info_failed",
      status: clientInfoRes.status,
      fingerprint: tokenFingerprint(token),
      upstreamBody: body.slice(0, 200),
    });
    throw new AppError(
      clientInfoRes.status === 401
        ? "Invalid Monobank token"
        : "Failed to reach Monobank API",
      {
        status: clientInfoRes.status === 401 ? 401 : 502,
        code:
          clientInfoRes.status === 401
            ? "MONO_TOKEN_INVALID"
            : "MONO_UPSTREAM_ERROR",
      },
    );
  }

  const clientInfo: MonoClientInfoResponse =
    (await clientInfoRes.json()) as MonoClientInfoResponse;
  const accounts = clientInfo.accounts ?? [];

  // Історія ІНШОГО клієнта: рахунки й операції двох клієнтів під одним
  // `user_id` змішались би (баланси, ліміти, дедуп). Якщо збережені рахунки
  // не перетинаються з рахунками нового токена, відмовляємо до будь-якого
  // запису й до реєстрації вебхука. Перетин (перевипуск токена того самого
  // клієнта) проходить як раніше. Порівняння за id рахунків і банок із
  // client-info (`mono_account.mono_account_id`, `mono_jar.mono_jar_id`).
  await assertNoForeignHistory(userId, [
    ...accounts.map((a) => a.id),
    ...(clientInfo.jars ?? []).map((j) => j.id),
  ]);

  const webhookSecret = crypto.randomBytes(32).toString("hex");
  const webhookUrl = `${env.PUBLIC_API_BASE_URL}/api/mono/webhook/${webhookSecret}`;

  let registerRes: globalThis.Response;
  try {
    registerRes = await fetch("https://api.monobank.ua/personal/webhook", {
      method: "POST",
      headers: {
        "X-Token": token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ webHookUrl: webhookUrl }),
      signal: AbortSignal.timeout(MONO_API_TIMEOUT_MS),
    });
  } catch (err) {
    logger.warn({
      msg: "mono_webhook_register_timeout",
      fingerprint: tokenFingerprint(token),
      err: err instanceof Error ? err.message : String(err),
    });
    throw new AppError(
      "Monobank API не відповідає. Спробуй за кілька хвилин.",
      {
        status: 504,
        code: "MONO_TIMEOUT",
      },
    );
  }

  if (!registerRes.ok) {
    const body = await registerRes.text();
    logger.warn({
      msg: "mono_webhook_register_failed",
      status: registerRes.status,
      fingerprint: tokenFingerprint(token),
      upstreamBody: body.slice(0, 200),
    });
    throw new ExternalServiceError("Failed to register webhook with Monobank", {
      code: "MONO_UPSTREAM_ERROR",
    });
  }

  const encrypted = encryptTokenWithRing(token, ring);
  const fingerprint = tokenFingerprint(token);
  // Phase 2 DROP (migration 107) removed the plaintext `webhook_secret`
  // column entirely — only `webhook_secret_hash` (017) is persisted now.
  // Webhook lookup/verification resolves rows exclusively by hash; the
  // raw `webhookSecret` value only ever lives in the outbound webhook URL
  // we register with Monobank, never at rest in our DB.
  const webhookSecretHashHex = webhookSecretHash(webhookSecret);

  // Вебхук у банку вже зареєстровано, а секрет знаємо лише ми. Поміняти
  // порядок (спершу запис) безпечно не можна: збій реєстрації лишив би
  // перезаписаним токен і хеш секрету вже чинного підключення. Тому
  // компенсація: не вдався запис, знімаємо вебхук, щоб URL із секретом,
  // якого ми не знаємо, не лишився в банку.
  //
  // Увесь запис (підключення, рахунки, банки) іде однією транзакцією під
  // advisory-локом користувача (`userLock.ts`): `DELETE /api/mono/data` і
  // вебхук не вклинюються посередині. Перевірку «чужої історії» повторюємо
  // під локом: між першою перевіркою й записом історію могли змінити.
  const persistClient = await pool.connect();
  try {
    await persistClient.query("BEGIN");
    await lockMonoUser(persistClient, userId);
    await assertNoForeignHistory(
      userId,
      [
        ...accounts.map((a) => a.id),
        ...(clientInfo.jars ?? []).map((j) => j.id),
      ],
      persistClient,
    );
    await persistClient.query(
      `INSERT INTO mono_connection
       (user_id, token_ciphertext, token_iv, token_tag, token_key_version,
        token_fingerprint, webhook_secret_hash,
        webhook_registered_at, status, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, NOW(), 'active', NOW())
     ON CONFLICT (user_id) DO UPDATE SET
       token_ciphertext = EXCLUDED.token_ciphertext,
       token_iv = EXCLUDED.token_iv,
       token_tag = EXCLUDED.token_tag,
       token_key_version = EXCLUDED.token_key_version,
       token_fingerprint = EXCLUDED.token_fingerprint,
       webhook_secret_hash = EXCLUDED.webhook_secret_hash,
       webhook_registered_at = NOW(),
       status = 'active',
       updated_at = NOW()`,
      [
        userId,
        encrypted.ciphertext,
        encrypted.iv,
        encrypted.tag,
        encrypted.keyVersion,
        fingerprint,
        webhookSecretHashHex,
      ],
    );

    for (const acc of accounts) {
      await persistClient.query(
        `INSERT INTO mono_account
         (user_id, mono_account_id, send_id, type, currency_code, cashback_type,
          masked_pan, iban, balance, credit_limit, last_seen_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, NOW())
       ON CONFLICT (user_id, mono_account_id) DO UPDATE SET
         send_id = EXCLUDED.send_id,
         type = EXCLUDED.type,
         currency_code = EXCLUDED.currency_code,
         cashback_type = EXCLUDED.cashback_type,
         masked_pan = EXCLUDED.masked_pan,
         iban = EXCLUDED.iban,
         balance = EXCLUDED.balance,
         credit_limit = EXCLUDED.credit_limit,
         last_seen_at = NOW()`,
        [
          userId,
          acc.id,
          acc.sendId ?? null,
          acc.type ?? null,
          acc.currencyCode ?? 0,
          acc.cashbackType ?? null,
          acc.maskedPan ?? [],
          acc.iban ?? null,
          acc.balance ?? null,
          acc.creditLimit ?? null,
        ],
      );
    }

    // Jars ("банки") come back on the same client-info call as accounts —
    // persist them now instead of dropping `clientInfo.jars` on the floor, so
    // goal-progress auto-sync (docs/work/specs/goal-progress-auto.md)
    // has a linkable balance from the moment of connect.
    //
    // `clientInfoRes.ok` перевірено вище (інакше ми кинули AppError), тож
    // список авторитетний, якщо `jars` є масивом: закриті банки прибираються.
    // Відсутнє поле `jars` порожнім списком не вважаємо.
    await upsertJars(userId, clientInfo.jars ?? [], {
      authoritative: Array.isArray(clientInfo.jars),
      client: persistClient,
    });
    await persistClient.query("COMMIT");
  } catch (err) {
    try {
      await persistClient.query("ROLLBACK");
    } catch {
      /* первинна помилка важливіша за збій відкату */
    }
    const compensated = await unregisterMonoWebhook(
      token,
      "mono_connect_compensation_unregister_failed",
    );
    logger.error({
      msg: "mono_connect_persist_failed",
      fingerprint,
      webhookUnregistered: compensated,
      err: err instanceof Error ? err.message : String(err),
    });
    throw err;
  } finally {
    persistClient.release();
  }

  logger.info({
    msg: "mono_connected",
    fingerprint,
    accountsCount: accounts.length,
  });

  // Банки щойно оновлено запитом client-info вище: ставимо мітку троттлу, щоб
  // перше читання `/api/mono/jars` не йшло в client-info вдруге (ліміт банку
  // 1 запит / 60 с на токен) і не отримало 429.
  markJarsRefreshed(userId);

  // Повторний connect (напр. після відкликаного токена): старий бекфіл, якщо
  // ще йде, тримає у замиканні СТАРИЙ токен. Скасовуємо його (оренда
  // звільняється одразу) і скидаємо прогрес, інакше новий запуск пропустився б
  // як `busy`, а історія нового підключення не підтягнулась.
  abortBackfill(userId);
  clearBackfillProgress(userId);

  // Fire-and-forget: fetch the last three months of transactions for each
  // account (three 31-day windows, OD-26 Ф-3 (а)).
  // Runs after the response is sent so the connect call is never delayed.
  scheduleHistoryBackfill(
    userId,
    accounts.map((a) => a.id),
    ring,
  );

  // Validate response against the SSOT (Hard Rule #3) so any drift between
  // server emit and `MonoConnectResponse` z.infer in the api-client throws
  // here instead of silently shipping a typed lie.
  res.status(200).json(
    MonoConnectResponseSchema.parse({
      status: "active",
      accountsCount: accounts.length,
    }),
  );
}

export async function disconnectHandler(
  req: Request,
  res: Response,
): Promise<void> {
  assertWebhookEnabled();
  const userId = getUserId(req as AuthedRequest);

  // Зупиняємо запущений бекфіл ДО видалення підключення: його цикл більше не
  // піде в Monobank з токеном із замикання.
  abortBackfill(userId);
  clearBackfillProgress(userId);

  const ring = monoKeyRing();

  const connResult = await query<MonoTokenRow>(
    "SELECT token_ciphertext, token_iv, token_tag, token_key_version FROM mono_connection WHERE user_id = $1",
    [userId],
    { op: "mono_connection_select" },
  );

  if (connResult.rows.length > 0 && ring) {
    try {
      const row = connResult.rows[0]!;
      const decryptedToken = await decryptAndLazyReencrypt(row, userId, ring);
      // Не-2xx (або збій мережі) не блокує відключення, але вебхук у банку
      // тоді лишається: логуємо попередження без токена й секретів.
      await unregisterMonoWebhook(
        decryptedToken,
        "mono_webhook_unregister_failed",
      );
    } catch (err) {
      // Не вдалося розшифрувати токен.
      logger.warn({
        msg: "mono_webhook_unregister_failed",
        err: err instanceof Error ? err.message : String(err),
      });
    }
  }

  await query("DELETE FROM mono_connection WHERE user_id = $1", [userId], {
    op: "mono_connection_delete",
  });

  logger.info({ msg: "mono_disconnected" });
  res.status(200).json(MonoDisconnectResponseSchema.parse({ ok: true }));
}

/**
 * Скільки чекати на `client-info` під час перевірки живості токена.
 *
 * Навмисно НЕ `MONO_API_TIMEOUT_MS` (15 с): та стеля стоїть на явних
 * діях користувача — «підключити», «синхронізувати», — де почекати
 * прийнятно. Тут перевірка сидить усередині GET-а, який малює екран
 * Налаштувань, тож 15 с підвисання екрана заради службової перевірки —
 * гірше за невизначеність. Не встигли — вважаємо результат невідомим.
 */
const MONO_TOKEN_PROBE_TIMEOUT_MS = 4_000;

type TokenLiveness = "alive" | "revoked" | "unknown";

/**
 * Питає Monobank, чи токен ще живий.
 *
 * `revoked` повертається ЛИШЕ на явну відмову в авторизації (401/403).
 * Будь-що інше — таймаут, 429, 5xx, обрив мережі — це `unknown`, і
 * підключення лишається як було. Помилятись тут можна тільки в один бік:
 * назвати робоче підключення мертвим — значить своїми руками відрізати
 * людину від її банку через чужу тимчасову аварію.
 */
async function probeTokenLiveness(userId: string): Promise<TokenLiveness> {
  const ring = monoKeyRing();
  if (!ring) return "unknown";

  const tokenResult = await query<MonoTokenRow>(
    `SELECT token_ciphertext, token_iv, token_tag, token_key_version
       FROM mono_connection WHERE user_id = $1`,
    [userId],
    { op: "mono_token_probe_select" },
  );
  const row = tokenResult.rows[0];
  if (!row) return "unknown";

  const token = await decryptAndLazyReencrypt(row, userId, ring);

  const probeRes = await fetch("https://api.monobank.ua/personal/client-info", {
    headers: { "X-Token": token },
    signal: AbortSignal.timeout(MONO_TOKEN_PROBE_TIMEOUT_MS),
  });
  if (probeRes.ok) return "alive";
  if (probeRes.status === 401 || probeRes.status === 403) return "revoked";
  return "unknown";
}

/**
 * Позначає підключення як таке, що втратило звʼязок, і повертає новий
 * статус для відповіді (або `null`, якщо статус не змінився).
 *
 * Відмітка `last_token_check_at` ставиться на БУДЬ-ЯКОМУ результаті,
 * включно з `unknown`. Це свідомий вибір: якщо не стямпити невдалу
 * спробу, то під час аварії на боці Monobank КОЖЕН запит `sync-state`
 * платив би повний таймаут перевірки — тобто зовнішній збій перетворював
 * би екран Налаштувань на повільний. Ціна вибору: відкликаний токен
 * помічається на один цикл (6 год) пізніше, якщо не пощастило збігтися з
 * аварією. Повільний екран у всіх гірший за пізніше попередження в одного.
 */
async function recordTokenCheck(
  userId: string,
  liveness: TokenLiveness,
): Promise<"invalid" | null> {
  if (liveness === "revoked") {
    await query(
      `UPDATE mono_connection
          SET status = 'invalid', last_token_check_at = NOW(), updated_at = NOW()
        WHERE user_id = $1`,
      [userId],
      { op: "mono_token_probe_revoked" },
    );
    logger.info({ msg: "mono_token_revoked_detected" });
    return "invalid";
  }
  await query(
    "UPDATE mono_connection SET last_token_check_at = NOW() WHERE user_id = $1",
    [userId],
    { op: "mono_token_probe_stamp" },
  );
  return null;
}

/**
 * Чи лишилась у БД банківська історія користувача (рахунки, банки). Службове
 * читання для екрана Налаштувань: збій не має валити `sync-state`, тоді поле
 * просто не віддаємо (`undefined`), і клієнт трактує його як невідоме.
 */
async function readStoredHistory(userId: string): Promise<boolean | undefined> {
  try {
    const r = await query<{ has_history: boolean }>(
      `SELECT (EXISTS (SELECT 1 FROM mono_account WHERE user_id = $1)
               OR EXISTS (SELECT 1 FROM mono_jar WHERE user_id = $1)
              ) AS has_history`,
      [userId],
      { op: "mono_stored_history" },
    );
    const v = r?.rows?.[0]?.has_history;
    return typeof v === "boolean" ? v : undefined;
  } catch (err) {
    logger.warn({
      msg: "mono_stored_history_failed",
      err: err instanceof Error ? err.message : String(err),
    });
    return undefined;
  }
}

export async function syncStateHandler(
  req: Request,
  res: Response,
): Promise<void> {
  assertWebhookEnabled();
  const userId = getUserId(req as AuthedRequest);

  // `token_check_due` рахується в SQL, а не в Node, з двох причин: це той
  // самий годинник, що й у колонок (сервер і база можуть розʼїхатись), і
  // всі чотири пороги видно в одному місці замість розкиданих констант.
  //
  //   status = 'active'          — `invalid`/`disconnected` перевіряти нема сенсу;
  //   webhook_registered_at      — щойно підключені (<30 хв) не чіпаємо:
  //                                `connect` сам щойно ходив у client-info,
  //                                а повторний виклик впіймав би ліміт 1/60 с;
  //   last_event_at              — підключення з подіями за останні 3 доби
  //                                живе очевидно, зовнішній виклик зайвий.
  //                                Саме цей предикат тримає перевірку рідкісною:
  //                                звичайний активний юзер під неї не потрапляє
  //                                НІКОЛИ, тож затримку платять лише підозрілі;
  //   last_token_check_at        — вікно троттлінга (міграція 120).
  const connResult = await query<{
    status: string;
    webhook_registered_at: Date | string | null;
    last_event_at: Date | string | null;
    last_backfill_at: Date | string | null;
    created_at?: Date | string | null;
    token_check_due?: boolean | null;
  }>(
    `SELECT status, webhook_registered_at, last_event_at, last_backfill_at,
            created_at,
            (status = 'active'
              AND webhook_registered_at IS NOT NULL
              AND webhook_registered_at < NOW() - INTERVAL '30 minutes'
              AND (last_event_at IS NULL
                   OR last_event_at < NOW() - INTERVAL '3 days')
              AND (last_token_check_at IS NULL
                   OR last_token_check_at < NOW() - INTERVAL '6 hours')
            ) AS token_check_due
     FROM mono_connection WHERE user_id = $1`,
    [userId],
    { op: "mono_sync_state" },
  );

  if (connResult.rows.length === 0) {
    // Підключення немає, а історія може лишитись (рішення власника
    // 2026-11-29: «лишити історію» типове). `accountsCount` тут 0 за
    // контрактом (рахує активне підключення), наявність історії каже
    // `hasStoredHistory`.
    const history = await readStoredHistory(userId);
    res.status(200).json(
      MonoSyncStateSchema.parse({
        status: "disconnected",
        webhookActive: false,
        lastEventAt: null,
        lastBackfillAt: null,
        accountsCount: 0,
        connectedAt: null,
        ...(history === undefined ? {} : { hasStoredHistory: history }),
      }),
    );
    return;
  }

  const conn = connResult.rows[0];

  // Перевірка живості токена. Обгорнута цілком: цей ендпоінт малює екран
  // Налаштувань, і жоден збій СЛУЖБОВОЇ перевірки не має права перетворити
  // робочу відповідь на 500. Не вдалося перевірити — віддаємо стан із бази,
  // рівно як до міграції 120.
  let probedStatus: "invalid" | null = null;
  if (conn!.token_check_due === true) {
    try {
      probedStatus = await recordTokenCheck(
        userId,
        await probeTokenLiveness(userId),
      );
    } catch (err) {
      logger.warn({
        msg: "mono_token_probe_failed",
        err: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // `is_jar = FALSE` (міграція 119) тримає цей лічильник у згоді з тим,
  // що реально віддає `/api/mono/accounts`. Інакше «підключено N
  // рахунків» рахувало б і заглушки під банки, яких у списку немає.
  // `has_history`: будь-який рядок `mono_account` (включно із заглушками під
  // банки) або `mono_jar`; операції без рахунку неможливі (FK).
  const countResult = await query<{ count: string; has_history?: boolean }>(
    `SELECT COUNT(*) FILTER (WHERE is_jar = FALSE)::text AS count,
            (COUNT(*) > 0
             OR EXISTS (SELECT 1 FROM mono_jar WHERE user_id = $1)
            ) AS has_history
       FROM mono_account
      WHERE user_id = $1`,
    [userId],
    { op: "mono_accounts_count" },
  );
  const hasHistory = countResult.rows[0]?.has_history;

  const status = probedStatus ?? conn!.status;

  res.status(200).json(
    MonoSyncStateSchema.parse({
      status,
      webhookActive: status === "active" && conn!.webhook_registered_at != null,
      lastEventAt:
        conn!.last_event_at instanceof Date
          ? conn!.last_event_at.toISOString()
          : conn!.last_event_at,
      lastBackfillAt:
        conn!.last_backfill_at instanceof Date
          ? conn!.last_backfill_at.toISOString()
          : conn!.last_backfill_at,
      accountsCount: Number(countResult.rows[0]?.count ?? 0),
      // `created_at` = момент поточного підключення: upsert у `connect` його
      // не чіпає, `disconnect` видаляє рядок. Картка фактів банку на хабі
      // рахує від нього тиждень на будь-якому пристрої.
      connectedAt:
        conn!.created_at instanceof Date
          ? conn!.created_at.toISOString()
          : (conn!.created_at ?? null),
      ...(typeof hasHistory === "boolean"
        ? { hasStoredHistory: hasHistory }
        : {}),
    }),
  );
}
