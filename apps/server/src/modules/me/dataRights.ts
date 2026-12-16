import type { Pool, PoolClient } from "pg";
import type {
  DashboardModuleId,
  MeDeleteResponse,
  MeDeletionStatusResponse,
  MeExportResponse,
  MeResponse,
  UserPreferences,
  UserPreferencesPatch,
} from "@sergeant/shared";
import {
  ACCOUNT_DELETION_GRACE_DAYS,
  DASHBOARD_MODULE_IDS,
  accountDeletionDeadline,
  PUSH_DAILY_CAP_DEFAULT,
} from "@sergeant/shared";
import { logger } from "../../obs/logger.js";
import { providerRegistry, type ProviderId } from "../billing/index.js";
import { enqueueGdprCleanup } from "../gdpr/cleanupQueue.js";
import {
  NOTIFICATION_PREF_DEFAULTS,
  mergeNotificationPrefs,
  serializeNotificationPrefs,
} from "./notificationPrefs.js";
import {
  EXPORT_EXCLUSIONS,
  MODULE_EXPORT_TABLES,
  fetchExtraExportSections,
  fetchFinykReceiptLinks,
  fetchModuleTables,
  rowArray,
} from "./exportBuilder.js";

type Queryable = Pick<Pool | PoolClient, "query">;

/**
 * ADR-0016: перед SQL-cancel мусимо сказати провайдеру зупинити списання —
 * інакше LiqPay продовжить знімати з видаленого юзера, а в Plata лишиться
 * card-token (PII). Best-effort: провайдер-помилка НЕ валить deletion
 * (логуємо й продовжуємо). Кожен `cancelSubscription` — no-op, якщо своєї
 * підписки нема, тож безпечно кликати всі три.
 */
async function notifyProvidersCancel(
  pool: Pool,
  userId: string,
): Promise<void> {
  await Promise.all(
    (["stripe", "liqpay", "plata"] as ProviderId[]).map(async (id) => {
      try {
        await providerRegistry[id].cancelSubscription(pool, userId);
      } catch (err) {
        logger.warn({
          msg: "delete_user_provider_cancel_failed",
          provider: id,
          err: err instanceof Error ? err.message : String(err),
        });
      }
    }),
  );
}

// Migration 111 changed `user_preferences.analytics` DEFAULT TRUE → FALSE:
// product policy is opt-in analytics, not opt-out. This app-level fallback
// (used when a user has never called `/api/me/preferences`, i.e. no row
// exists yet) must move in lockstep with the DB DEFAULT — see 111's header
// comment, which explicitly calls out this exact constant.
const DEFAULT_PREFERENCES: Omit<UserPreferences, "updatedAt"> = {
  analytics: false,
  aiMemory: true,
  pushNotifications: false,
  sergeantNudges: false,
  pushDailyCap: PUSH_DAILY_CAP_DEFAULT,
  // GDPR Art. 9 — health-adjacent data (fizruk/nutrition) needs explicit
  // opt-in; DEFAULT FALSE matches the DB column (migration 111).
  healthDataConsent: false,
  // Міграція 189: датасет фото страв для навчання моделі, opt-out за рішенням
  // власника 2026-12-14. Збігається з DEFAULT TRUE колонки.
  aiTrainingConsent: true,
  // `null`, НЕ `[]` — «сервер ще не знає вибору модулів», а не «вибір є
  // і він порожній». Дефолт `[]` тут відтворив би знахідку B2 з іншого
  // боку: клієнт вирішив би, що людина свідомо вимкнула все, і затер
  // локальний `hub_onboarding_vibes_v1`. Збігається з nullable-колонкою
  // без DEFAULT у міграції 116.
  activeModules: null,
  // `null`, НЕ `{}` — та сама трійця станів, що в `activeModules` вище, і
  // з тієї ж причини: `{}` означало б «людина лишила все дефолтним», а не
  // «сервер ще не знає». Збігається з nullable-колонкою без DEFAULT
  // (міграція 137).
  hubPrefs: null,
  // Міграція 168: пояс, тихі години, push Monobank (`./notificationPrefs.ts`).
  ...NOTIFICATION_PREF_DEFAULTS,
};

function iso(value: Date | string): string {
  return value instanceof Date
    ? value.toISOString()
    : new Date(value).toISOString();
}

function maybeIso(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function serializePreferences(
  row: Record<string, unknown> | undefined,
): UserPreferences {
  if (!row) {
    return { ...DEFAULT_PREFERENCES, updatedAt: null };
  }
  return {
    analytics: row["analytics"] === true,
    aiMemory: row["ai_memory"] === true,
    pushNotifications: row["push_notifications"] === true,
    sergeantNudges: row["sergeant_nudges"] === true,
    // `SMALLINT` приходить із `pg` як number. Рядок без колонки (до
    // міграції 148) читаємо дефолтом, а не `NaN`-ом.
    pushDailyCap:
      typeof row["push_daily_cap"] === "number"
        ? row["push_daily_cap"]
        : PUSH_DAILY_CAP_DEFAULT,
    healthDataConsent: row["health_data_consent"] === true,
    // Рядок без колонки (до міграції 189) читаємо дефолтом колонки.
    aiTrainingConsent: row["ai_training_consent"] !== false,
    // `pg` round-trip-ить `text[]` як `string[]`, але shape-guard тут не
    // зайвий: до міграції 116 колонки не існувало, тож старий рядок (або
    // ручний запит без неї) дасть `undefined`, і воно має читатись як
    // «вибору немає», а не впасти на `.filter` нижче.
    activeModules: serializeActiveModules(row["active_modules"]),
    hubPrefs: serializeHubPrefs(row["hub_prefs"]),
    ...serializeNotificationPrefs(row),
    updatedAt: maybeIso(row["updated_at"] as Date | string | null | undefined),
  };
}

/**
 * DB → API для `active_modules`. Відсіює невідомі id (колонка має CHECK,
 * але він не діє на рядки, що приїхали до 116) і зберігає порядок, у
 * якому людина зробила вибір.
 */
function serializeActiveModules(value: unknown): DashboardModuleId[] | null {
  if (!Array.isArray(value)) return null;
  const known = new Set<string>(DASHBOARD_MODULE_IDS);
  return value.filter((id): id is DashboardModuleId =>
    typeof id === "string" ? known.has(id) : false,
  );
}

/**
 * DB → API для `hub_prefs`. `jsonb` приїжджає з `pg` уже розібраним, але
 * shape-guard тут не зайвий із трьох причин.
 *
 * 1. До міграції 137 колонки не існувало, тож старий рядок дасть
 *    `undefined`, і це має читатись як «серверних налаштувань немає».
 * 2. CHECK у БД гарантує лише `jsonb_typeof = 'object'`, а масив у JSONB —
 *    це НЕ object, тож масив відсіється тут, як і має.
 * 3. **Скаляри фільтруються поелементно, і це не перестраховка.** Тип
 *    відповіді обіцяє `Record<string, string | number | boolean>`, а БД
 *    цього не гарантує: Zod-межа стоїть на ВХОДІ, тож рядок, записаний до
 *    неї, вставлений вручну через SQL або вцілілий після майбутнього
 *    послаблення схеми, цілком може нести вкладений обʼєкт. Віддати його
 *    означало б збрехати типом — клієнт за контрактом має право покласти
 *    значення прямо в `boolean`-проп.
 *
 * Невідповідні ключі ВИКИДАЮТЬСЯ, а не валять запит: єдиний зіпсутий
 * прапорець не має класти всю сторінку налаштувань.
 */
function serializeHubPrefs(
  value: unknown,
): Record<string, string | number | boolean> | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "object" || Array.isArray(value)) return null;
  const out: Record<string, string | number | boolean> = {};
  for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
    if (typeof v === "boolean" || typeof v === "string") {
      out[key] = v;
    } else if (typeof v === "number" && Number.isFinite(v)) {
      out[key] = v;
    }
  }
  return out;
}

const SELECT_PREFERENCES = `SELECT analytics, ai_memory, push_notifications, sergeant_nudges,
            push_daily_cap, health_data_consent, ai_training_consent,
            active_modules, hub_prefs, time_zone, quiet_hours_enabled, quiet_hours_start_min,
            quiet_hours_end_min, push_mono_transactions, push_finyk_alerts,
            updated_at
       FROM user_preferences
      WHERE user_id = $1`;

export async function getUserPreferences(
  db: Queryable,
  userId: string,
  { forUpdate = false }: { forUpdate?: boolean } = {},
): Promise<UserPreferences> {
  const result = await db.query<Record<string, unknown>>(
    forUpdate ? `${SELECT_PREFERENCES} FOR UPDATE` : SELECT_PREFERENCES,
    [userId],
  );
  return serializePreferences(result.rows[0]);
}

/**
 * AI-DANGER: читання, запис і стирання фото йдуть ОДНІЄЮ транзакцією.
 *
 * - `FOR UPDATE` на читанні: два паралельні PATCH не гублять згоду одне
 *   одного (read-merge-write цілого рядка без лока давав lost update).
 * - DELETE фото в тій самій транзакції: якщо він упаде, прапорець згоди
 *   теж відкотиться. Раніше після збою повтор бачив `false` у БД, не бачив
 *   «відкликання» і фото лишалися в датасеті назавжди.
 */
export async function upsertUserPreferences(
  pool: Pool,
  userId: string,
  patch: UserPreferencesPatch,
): Promise<UserPreferences> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const saved = await upsertUserPreferencesTx(client, userId, patch);
    await client.query("COMMIT");
    return saved;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

async function upsertUserPreferencesTx(
  db: Queryable,
  userId: string,
  patch: UserPreferencesPatch,
): Promise<UserPreferences> {
  const current = await getUserPreferences(db, userId, { forUpdate: true });
  const next = {
    analytics: patch.analytics ?? current.analytics,
    aiMemory: patch.aiMemory ?? current.aiMemory,
    pushNotifications: patch.pushNotifications ?? current.pushNotifications,
    sergeantNudges: patch.sergeantNudges ?? current.sergeantNudges,
    pushDailyCap: patch.pushDailyCap ?? current.pushDailyCap,
    healthDataConsent: patch.healthDataConsent ?? current.healthDataConsent,
    aiTrainingConsent: patch.aiTrainingConsent ?? current.aiTrainingConsent,
    // AI-DANGER: тут `??` був би багом. Для булевих полів «поля нема в
    // патчі» і «поле = false» розрізняє сам `??`, бо `false` не nullish.
    // Для `activeModules` осмислене значення саме `null` («прибрати
    // серверний вибір»), і `??` мовчки перетворив би його на «не чіпай».
    // Розрізняємо явно за `undefined`.
    activeModules:
      patch.activeModules !== undefined
        ? patch.activeModules
        : current.activeModules,
    // Те саме розрізнення за `undefined`, що й для `activeModules` вище, і
    // з тієї ж причини: `null` тут — осмислене значення («прибери серверні
    // налаштування»), яке `??` мовчки перетворив би на «не чіпай».
    //
    // Мішок замінюється ЦІЛКОМ, а не зливається по ключах. Це і є
    // LWW-рішення 2026-09-14: пʼять тумблерів живуть на одному екрані й
    // їдуть одним патчем, тож частковий мерж лише створив би стан, якого
    // не бачив жоден пристрій.
    hubPrefs: patch.hubPrefs !== undefined ? patch.hubPrefs : current.hubPrefs,
    // `400` на невалідний пояс і однакові межі тихих годин - до запису.
    ...mergeNotificationPrefs(current, patch),
  };
  const result = await db.query<Record<string, unknown>>(
    `INSERT INTO user_preferences
        (user_id, analytics, ai_memory, push_notifications, sergeant_nudges,
         health_data_consent, active_modules, hub_prefs, push_daily_cap,
         time_zone, quiet_hours_enabled, quiet_hours_start_min,
         quiet_hours_end_min, push_mono_transactions, push_finyk_alerts,
         ai_training_consent, updated_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9,
              $10, $11, $12, $13, $14, $15, $16, NOW())
      ON CONFLICT (user_id) DO UPDATE SET
        analytics = EXCLUDED.analytics,
        ai_memory = EXCLUDED.ai_memory,
        push_notifications = EXCLUDED.push_notifications,
        sergeant_nudges = EXCLUDED.sergeant_nudges,
        health_data_consent = EXCLUDED.health_data_consent,
        active_modules = EXCLUDED.active_modules,
        hub_prefs = EXCLUDED.hub_prefs,
        push_daily_cap = EXCLUDED.push_daily_cap,
        time_zone = EXCLUDED.time_zone,
        quiet_hours_enabled = EXCLUDED.quiet_hours_enabled,
        quiet_hours_start_min = EXCLUDED.quiet_hours_start_min,
        quiet_hours_end_min = EXCLUDED.quiet_hours_end_min,
        push_mono_transactions = EXCLUDED.push_mono_transactions,
        push_finyk_alerts = EXCLUDED.push_finyk_alerts,
        ai_training_consent = EXCLUDED.ai_training_consent,
        updated_at = NOW()
      RETURNING analytics, ai_memory, push_notifications, sergeant_nudges,
                push_daily_cap, health_data_consent, active_modules,
                hub_prefs, time_zone, quiet_hours_enabled,
                quiet_hours_start_min, quiet_hours_end_min,
                push_mono_transactions, push_finyk_alerts,
                ai_training_consent, updated_at`,
    [
      userId,
      next.analytics,
      next.aiMemory,
      next.pushNotifications,
      next.sergeantNudges,
      next.healthDataConsent,
      next.activeModules,
      next.hubPrefs,
      next.pushDailyCap,
      next.timeZone,
      next.quietHoursEnabled,
      next.quietHoursStartMin,
      next.quietHoursEndMin,
      next.pushMonoTransactions,
      next.pushFinykAlerts,
      next.aiTrainingConsent,
    ],
  );
  // Відкликання згоди на навчання або на дані здоровʼя стирає вже зібрані фото
  // й виправлення: фото їжі це дані здоровʼя, тож без тієї згоди їх не тримаємо.
  const revokedTraining = current.aiTrainingConsent && !next.aiTrainingConsent;
  const revokedHealth = current.healthDataConsent && !next.healthDataConsent;
  if (revokedTraining || revokedHealth) {
    await db.query("DELETE FROM ai_photo_training_samples WHERE user_id = $1", [
      userId,
    ]);
  }
  return serializePreferences(result.rows[0]);
}

export async function buildMeExport(
  db: Queryable,
  user: MeResponse["user"],
): Promise<MeExportResponse> {
  // AI-NOTE: module_data was dropped by migration 046 (Stage 7 cleanup —
  // finyk/fizruk/routine/nutrition moved to per-row tables in Stage 4,
  // coach moved to coach_memory in migration 045). moduleData is kept in
  // the export schema for backward-compat with any client that expects the
  // key; it is always [] since the underlying table no longer exists.
  //
  // Справжні дані модулів їдуть у власних секціях `finyk` / `fizruk` /
  // `nutrition` / `routine` нижче. Старий ключ навмисно НЕ наповнюється:
  // споживач, який памʼятає його семантику (одна таблиця `module_data`),
  // прочитав би новий вміст неправильно (рішення власника, раунд 3).
  const [
    preferences,
    monoConnection,
    monoAccounts,
    monoTransactions,
    subscriptions,
    pushSubscriptions,
    pushDevices,
    finyk,
    fizruk,
    nutrition,
    routine,
    finykReceiptLinks,
    extra,
  ] = await Promise.all([
    getUserPreferences(db, user.id),
    db.query<Record<string, unknown>>(
      `SELECT status, token_fingerprint, webhook_registered_at,
              last_event_at, last_backfill_at, created_at, updated_at
         FROM mono_connection
        WHERE user_id = $1`,
      [user.id],
    ),
    db.query<Record<string, unknown>>(
      `SELECT mono_account_id, send_id, type, currency_code, cashback_type,
              masked_pan, iban, balance, credit_limit, last_seen_at
         FROM mono_account
        WHERE user_id = $1
        ORDER BY mono_account_id`,
      [user.id],
    ),
    db.query<Record<string, unknown>>(
      `SELECT mono_account_id, mono_tx_id, time, amount, operation_amount,
              currency_code, mcc, original_mcc, hold, description, comment,
              cashback_amount, commission_rate, balance, receipt_id, invoice_id,
              counter_edrpou, counter_iban, counter_name, raw, source, received_at
         FROM mono_transaction
        WHERE user_id = $1 AND deleted_at IS NULL
        ORDER BY time DESC`,
      [user.id],
    ),
    db.query<Record<string, unknown>>(
      `SELECT id, plan, status, provider, current_period_end,
              cancel_at_period_end, created_at, updated_at
         FROM subscriptions
        WHERE user_id = $1
        ORDER BY created_at DESC`,
      [user.id],
    ),
    db.query<Record<string, unknown>>(
      `SELECT endpoint, created_at, deleted_at
         FROM push_subscriptions
        WHERE user_id = $1
        ORDER BY created_at DESC`,
      [user.id],
    ),
    db.query<Record<string, unknown>>(
      `SELECT platform, endpoint, created_at, updated_at, deleted_at
         FROM push_devices
        WHERE user_id = $1
        ORDER BY updated_at DESC`,
      [user.id],
    ),
    fetchModuleTables(db, user.id, MODULE_EXPORT_TABLES.finyk),
    fetchModuleTables(db, user.id, MODULE_EXPORT_TABLES.fizruk),
    fetchModuleTables(db, user.id, MODULE_EXPORT_TABLES.nutrition),
    fetchModuleTables(db, user.id, MODULE_EXPORT_TABLES.routine),
    fetchFinykReceiptLinks(db, user.id),
    fetchExtraExportSections(db, user.id),
  ]);

  return {
    generatedAt: new Date().toISOString(),
    user,
    preferences,
    data: {
      moduleData: [],
      mono: {
        connection: monoConnection.rows[0]
          ? { ...monoConnection.rows[0] }
          : null,
        accounts: rowArray(monoAccounts.rows),
        transactions: rowArray(monoTransactions.rows),
        jars: extra.monoJars,
      },
      privat: extra.privat,
      silpo: extra.silpo,
      profile: extra.profile,
      avatar: extra.avatar,
      feedback: extra.feedback,
      emailUnsubscribes: extra.emailUnsubscribes,
      waitlist: extra.waitlist,
      chatReminders: extra.chatReminders,
      productContributions: extra.productContributions,
      billing: {
        subscriptions: rowArray(subscriptions.rows),
      },
      push: {
        webSubscriptions: rowArray(pushSubscriptions.rows),
        devices: rowArray(pushDevices.rows),
      },
      finyk: {
        ...finyk,
        finyk_tx_receipt_links: finykReceiptLinks,
        ...extra.finykRecords,
      },
      fizruk,
      nutrition,
      routine,
      excluded: EXPORT_EXCLUSIONS.map((item) => ({
        ...item,
        tables: [...item.tables],
      })),
    },
  };
}

/**
 * Прохання видалити акаунт. НЕ видаляє нічого незворотного: ставить мітку
 * `deletion_requested_at`, гасить сесії на всіх пристроях і зупиняє
 * списання. Незворотну частину через `ACCOUNT_DELETION_GRACE_DAYS` днів
 * виконує `purgeUserData` з добивача (`deletionPoller.ts`).
 *
 * Ідемпотентно: `AND deletion_requested_at IS NULL` не дає повторному
 * виклику зсунути дедлайн уперед, тобто нескінченно подовжити вікно.
 * Спека: docs/work/specs/user-deletion-grace-window.md, ADR-0098.
 */
export async function requestAccountDeletion(
  pool: Pool,
  userId: string,
): Promise<MeDeleteResponse> {
  // Підписка зупиняється в день прохання, а не в день добивання: людина не
  // платить за акаунт, який просила видалити (рішення 5 спеки). Наслідок,
  // про який UI попереджає ДО натискання: відновлення підписку не повертає.
  await notifyProvidersCancel(pool, userId);

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const marked = await client.query<{ deletion_requested_at: Date }>(
      `UPDATE "user"
          SET deletion_requested_at = NOW()
        WHERE id = $1
          AND deletion_requested_at IS NULL
        RETURNING deletion_requested_at`,
      [userId],
    );

    // Порожній RETURNING = або акаунт уже позначений, або рядка немає.
    // Перший випадок — очікуваний повтор, і тоді треба віддати ПЕРШУ
    // мітку, а не сьогоднішню дату, інакше відповідь показала б людині
    // зсунутий дедлайн, якого сервер не дотримається.
    let requestedAt = marked.rows[0]?.deletion_requested_at ?? null;
    if (!requestedAt) {
      const existing = await client.query<{
        deletion_requested_at: Date | null;
      }>(`SELECT deletion_requested_at FROM "user" WHERE id = $1`, [userId]);
      requestedAt = existing.rows[0]?.deletion_requested_at ?? null;
    }

    // Гасимо сесії на всіх пристроях: далі в акаунт можна лише ввійти
    // заново, і вхід упреться в гейт `requireSession` (рішення 3 спеки).
    // Колонка Better Auth-таблиці `session` — camelCase `"userId"` (див.
    // міграцію 003), а НЕ `user_id`, як у решті наших таблиць.
    await client.query(`DELETE FROM session WHERE "userId" = $1`, [userId]);

    // Сирий DELETE повз Better Auth не запускає `session.delete.after`
    // (`auth/pushSessionBinding.ts`), а рядок `user` живе до hard-delete, тож
    // без цього пуші (суми, мерчанти з Monobank) ішли б увесь grace-період.
    // Знімаємо ВСІ активні підписки, включно з легасі `session_id = NULL`.
    // Відновлення їх не повертає: людина знову вмикає тумблер (register
    // очищає `deleted_at`).
    await client.query(
      `UPDATE push_subscriptions
          SET deleted_at = NOW()
        WHERE user_id = $1 AND deleted_at IS NULL`,
      [userId],
    );
    await client.query(
      `UPDATE push_devices
          SET deleted_at = NOW(), updated_at = NOW()
        WHERE user_id = $1 AND deleted_at IS NULL`,
      [userId],
    );

    await client.query(
      `UPDATE subscriptions
          SET status = 'canceled',
              cancel_at_period_end = TRUE,
              updated_at = NOW()
        WHERE user_id = $1
          AND status IN ('active', 'trialing', 'past_due', 'incomplete')`,
      [userId],
    );

    await client.query("COMMIT");

    // Рядка користувача немає (видалений раніше, або тестові дані) —
    // відповідь лишається успішною та ідемпотентною, дедлайн рахуємо від
    // цього моменту, добивати вже нічого.
    const requested = requestedAt ?? new Date();
    return {
      ok: true,
      deletedAt: iso(requested),
      scheduledPurgeAt: iso(accountDeletionDeadline(requested)),
    };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Скасування прохання. Повертає `false`, якщо скасовувати не було чого
 * (акаунт активний або рядка немає) — хендлер мапить це у 404, щоб
 * «відновив неіснуюче» не виглядало як успіх.
 *
 * Підписку не відновлюємо навмисно (рішення 5 спеки): її скасували в день
 * прохання, і повернути її може лише нове оформлення.
 *
 * Окремий лок не потрібен: UPDATE сам чекає на `FOR UPDATE` добивача в
 * `purgeUserData` і після його COMMIT рядка вже не бачить (data-50).
 */
export async function restoreAccount(
  pool: Pool,
  userId: string,
): Promise<boolean> {
  const { rowCount } = await pool.query(
    `UPDATE "user"
        SET deletion_requested_at = NULL
      WHERE id = $1
        AND deletion_requested_at IS NOT NULL`,
    [userId],
  );
  return (rowCount ?? 0) > 0;
}

/** Стан вікна для екрана-блокера. */
export async function getAccountDeletionStatus(
  pool: Queryable,
  userId: string,
): Promise<MeDeletionStatusResponse> {
  const { rows } = await pool.query<{ deletion_requested_at: Date | null }>(
    `SELECT deletion_requested_at FROM "user" WHERE id = $1`,
    [userId],
  );
  const requestedAt = rows[0]?.deletion_requested_at ?? null;
  if (!requestedAt) return { pending: false };
  return {
    pending: true,
    requestedAt: iso(requestedAt),
    scheduledPurgeAt: iso(accountDeletionDeadline(new Date(requestedAt))),
  };
}

/**
 * Незворотна частина: рівно те, що `DELETE /api/me` робив синхронно до
 * появи вікна. Тепер її кличе лише добивач після кінця вікна, тож
 * `notifyProvidersCancel` тут немає — провайдерам сказали зупинитись ще в
 * день прохання.
 *
 * Повертає `null`, якщо видаляти нічого: акаунт уже відновлено, вікно ще
 * не минуло або рядка вже немає (data-50).
 */
export async function purgeUserData(
  pool: Pool,
  userId: string,
): Promise<MeDeleteResponse | null> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // RLS-контекст (spec rls-ai-tables-and-isolation-gate, A5): транзакція
    // вже є, тож `DELETE FROM ai_usage_daily` нижче виконується під
    // `app.user_id` цього користувача. Викликається і з роута, і з фонового
    // добивача `AccountDeletionPoller`; обидва передають конкретний userId.
    await client.query("SELECT set_config('app.user_id', $1, true)", [userId]);

    // AI-DANGER: (data-50) claim добивача комітиться окремо, тож між ним і
    // цим місцем людина могла натиснути «Скасувати видалення». Тому мітку
    // перечитуємо тут, під `FOR UPDATE` до самого COMMIT: відновлення, що
    // встигло раніше, робить рядок невидимим для цієї умови, а пізніше
    // чекає на лок і бачить уже видалений рядок (404). Друга репліка теж
    // чекає на лок і не ставить зовнішнє очищення в чергу вдруге.
    //
    // Snapshot email BEFORE any deletion, for the external-services cleanup
    // queue (ADR-0016 § ADR-6.3).
    const userRow = await client.query<{ email: string | null }>(
      `SELECT email FROM "user"
        WHERE id = $1
          AND deletion_requested_at IS NOT NULL
          AND deletion_requested_at < NOW() - ($2 || ' days')::interval
        FOR UPDATE`,
      [userId, String(ACCOUNT_DELETION_GRACE_DAYS)],
    );
    if (userRow.rows.length === 0) {
      await client.query("ROLLBACK");
      return null;
    }
    const stripeRow = await client.query<{
      provider_customer_id: string | null;
    }>(
      `SELECT provider_customer_id
         FROM subscriptions
        WHERE user_id = $1 AND provider = 'stripe'
        ORDER BY updated_at DESC
        LIMIT 1`,
      [userId],
    );
    await enqueueGdprCleanup(client, {
      userId,
      email: userRow.rows[0]!.email ?? `${userId}@deleted.sergeant.app`,
      stripeCustomerId: stripeRow.rows[0]?.provider_customer_id ?? null,
    });

    await client.query(
      `UPDATE subscriptions
          SET status = 'canceled',
              cancel_at_period_end = TRUE,
              updated_at = NOW()
        WHERE user_id = $1
          AND status IN ('active', 'trialing', 'past_due', 'incomplete')`,
      [userId],
    );

    // `ai_usage_daily.subject_key` is a bare TEXT ('u:<userId>' / 'ip:<addr>'),
    // never an FK — CASCADE from `DELETE FROM "user"` below cannot reach it
    // (ADR-0016 § ADR-6.2: "Tables WITHOUT FK CASCADE"). Left unpurged this
    // is exactly the PII orphan the ADR calls out: a synthetic-but-still
    // per-user token surviving account deletion forever.
    await client.query(`DELETE FROM ai_usage_daily WHERE subject_key = $1`, [
      `u:${userId}`,
    ]);

    // `ai_memory_ingest_failed.user_id` (міграція 069) — теж голий TEXT без
    // FK, а `payload_json` містить повний текст пам'яті (B11 аудиту
    // ai-pipeline-2026-08-05). Без явного purge DLQ-replay воскресив би
    // контент видаленого акаунта.
    await client.query(
      `DELETE FROM ai_memory_ingest_failed WHERE user_id = $1`,
      [userId],
    );

    // NOTE: no separate `ai_memories` soft-delete step here. `ai_memories.
    // user_id` has `ON DELETE CASCADE` (migration 025) straight to
    // `"user"(id)` — the hard `DELETE FROM "user"` below already removes
    // every row. A prior revision of this function soft-deleted
    // `ai_memories` first (`deleted_at = NOW()`) and then hard-deleted the
    // user two statements later, which destroyed the very rows the
    // soft-delete had just marked — a self-contradicting no-op write.
    // Canon: hard-delete via cascade, no separate soft-delete step.
    // priv-20 (рішення власника 2026-11-21): таблиці без каскаду від "user"
    // чистимо явно, до `DELETE FROM "user"`. `waitlist_entries.user_id` має
    // ON DELETE SET NULL (міграція 009), тож email лишився б; запис міг бути
    // зроблений і без акаунта, тому шукаємо ще й за email. `feedback_entries`,
    // `push_send_audit` і `email_campaigns_log` не мають FK узагалі.
    // `email_unsubscribes` свідомо НЕ чіпаємо: opt-out має пережити акаунт,
    // рішення за власником.
    const email = userRow.rows[0]!.email;
    await client.query(
      `DELETE FROM waitlist_entries
        WHERE user_id = $1
           OR ($2::text IS NOT NULL AND LOWER(email) = LOWER($2::text))`,
      [userId, email],
    );
    await client.query(`DELETE FROM feedback_entries WHERE user_id = $1`, [
      userId,
    ]);
    await client.query(
      `DELETE FROM push_send_audit WHERE target_user_id = $1`,
      [userId],
    );
    await client.query(
      `DELETE FROM email_campaigns_log WHERE recipient_id = $1`,
      [userId],
    );

    await client.query(
      `DELETE FROM "user"
        WHERE id = $1`,
      [userId],
    );
    await client.query("COMMIT");
    const purgedAt = new Date();
    // Акаунта вже немає, тож «заплановане» і «фактичне» збігаються — поле
    // лишається в контракті, щоб відповідь мала одну форму на обох шляхах.
    return {
      ok: true,
      deletedAt: iso(purgedAt),
      scheduledPurgeAt: iso(purgedAt),
    };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}
