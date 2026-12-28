import { z } from "zod";

import type { PaywallSurface } from "../billing/entitlements";
import { DASHBOARD_MODULE_IDS } from "../lib/dashboard";
import { SEARCH_QUERY_MAX_LEN } from "./bounds";

/**
 * Централізовані zod-схеми для AI/публічних endpoint-ів.
 * Обрізаємо довгі поля на сервері, щоб не платити Anthropic за
 * безконтрольні payload-и і не давати prompt injection-у розростатись.
 */

/** Локаль — вільний рядок, але не надто довгий (наприклад 'uk-UA'). */
const Locale = z.string().trim().min(2).max(16).optional();

// ────────────────────── User / /api/me ──────────────────────
/**
 * Публічний профіль користувача — повертається з `/api/me` і описує
 * мінімум, що бачить клієнт (web cookie-сесія або мобільний bearer-токен).
 *
 * Форма навмисно обрізана: без internal timestamps, id сесії чи інших
 * полів, що не повинні потрапляти в UI. Це єдине джерело правди для
 * `@sergeant/shared`, `@sergeant/api-client` та `apps/server`.
 */
export const UserSchema = z.object({
  id: z.string().min(1),
  email: z.string().email().nullable(),
  name: z.string().nullable(),
  image: z.string().nullable(),
  emailVerified: z.boolean(),
  // Better Auth's `user.createdAt` (час реєстрації акаунта) — ISO-8601
  // рядок. Потрібен PostHog `identify` для трейту `signup_date` і для
  // майбутніх "за днем життя акаунта" сегментацій. Nullable, бо для
  // legacy-юзерів, у яких поле відсутнє у БД, краще лишити null, ніж
  // валити `/api/v1/me` для всієї сесії.
  createdAt: z.string().datetime({ offset: true }).nullable(),
});
export type User = z.infer<typeof UserSchema>;

/** Response shape for `/api/me` (і `/api/v1/me`). */
export const MeResponseSchema = z.object({ user: UserSchema });
export type MeResponse = z.infer<typeof MeResponseSchema>;

// ────────────────────── Data rights / /api/me/* ──────────────────────
/**
 * Межі мішка `hubPrefs`, спільні для відповіді й патча.
 *
 * Мішок навмисно ВІДКРИТИЙ — `hubPrefs.schema.ts` на вебі прямо каже, що
 * власники фіч кладуть туди прапорці «without going through a central
 * registry», і закритий перелік зняв би саме цю властивість. Але те, що
 * годиться для localStorage, не годиться для колонки в чужій БД: відкритий
 * `z.record(z.string(), z.unknown())` на серверному ендпоінті означав би,
 * що будь-який клієнт із валідною сесією пише в `user_preferences`
 * довільний JSON довільного розміру.
 *
 * Тому межі такі: значення — лише СКАЛЯРИ (той самий словник, що описує
 * локальна схема: «booleans, layout strings, accent IDs»), без обʼєктів і
 * масивів; ключ — до 64 символів; ключів — до 32. Фактичних ключів на
 * 2026-09-14 пʼять, тож стеля з семикратним запасом і не тисне на
 * продуктову роботу.
 *
 * `.catchall`/`.strict` тут не застосовні — це `z.record`, і саме він
 * зберігає відкритість.
 */
const HUB_PREFS_MAX_KEYS = 32;
const HubPrefsBagSchema = z
  .record(
    z.string().min(1).max(64),
    z.union([z.boolean(), z.string().max(256), z.number().finite()]),
  )
  .refine((bag) => Object.keys(bag).length <= HUB_PREFS_MAX_KEYS, {
    message: `hubPrefs: не більше ${HUB_PREFS_MAX_KEYS} ключів`,
  });

/**
 * Стеля нагадувань на київську добу (міграція 148). Спільна для сервера,
 * який її застосовує, і клієнта, який малює перемикач: розбіжність тут
 * означала б, що UI пропонує значення, яке CHECK у БД відкине.
 */
export const PUSH_DAILY_CAP_DEFAULT = 2;
export const PUSH_DAILY_CAP_MAX = 4;

/**
 * Тихі години за замовчуванням, хвилина доби в поясі пристрою (міграція 168,
 * спека `notifications-quiet-hours-and-device-time.md`): [22:00, 08:00).
 * Числа ті самі, що до міграції стояли константами за Києвом у
 * `apps/server/src/lib/reminders/nudge.ts`, тож дефолт = сьогоднішня
 * поведінка. Спільні для сервера (дефолт без рядка `user_preferences`) і
 * клієнта (значення поля до відповіді сервера).
 */
export const QUIET_HOURS_DEFAULT_START_MIN = 22 * 60;
export const QUIET_HOURS_DEFAULT_END_MIN = 8 * 60;
/** Остання хвилина доби: межі тихих годин живуть у 0..1439. */
export const MINUTE_OF_DAY_MAX = 24 * 60 - 1;

export const UserPreferencesSchema = z.object({
  analytics: z.boolean(),
  aiMemory: z.boolean(),
  pushNotifications: z.boolean(),
  /**
   * Opt-in на проактивні повідомлення Сержанта (денний нудж від серверного
   * шедулера). Свідомо окремо від `pushNotifications`: той прапорець — згода
   * на пуші взагалі, цей — на конкретний канал. Дефолт `false` для всіх,
   * включно з новими акаунтами, тож деплой нікого не будить.
   *
   * `.default(false)`, а не просто `z.boolean()`: веб їде на Vercel, а сервер
   * на Coolify — окремими деплоями. У вікні між ними новий клієнт розмовляє зі
   * старим сервером, який поля ще не віддає; без дефолту `getPreferences()`
   * кидав би ZodError і клав усю сторінку налаштувань заради тумблера, який
   * усе одно вимкнений. Дефолт збігається з `DEFAULT` колонки в міграції 100,
   * тож «поля нема» і «поле false» означають рівно те саме.
   */
  sergeantNudges: z.boolean().default(false),
  /**
   * Скільки нагадувань на добу може надіслати сервер (спека
   * `reward-loop-and-reminders.md`). Приводи понад стелю не губляться, а
   * згортаються в одне сповіщення; `0` вимикає нагадування зовсім.
   *
   * `.default(...)` з тієї ж rolling-deploy причини, що й сусіди: новий
   * клієнт може розмовляти зі старим сервером, який поля ще не віддає.
   * Дефолт збігається з `DEFAULT` колонки, тож «поля нема» означає рівно
   * те, що сервер і так застосує.
   */
  pushDailyCap: z
    .number()
    .int()
    .min(0)
    .max(PUSH_DAILY_CAP_MAX)
    .default(PUSH_DAILY_CAP_DEFAULT),
  /**
   * Explicit consent for processing health-adjacent data (fizruk
   * workouts/wellbeing, nutrition logs) per GDPR Art. 9 — special category
   * personal data requires explicit opt-in, never inferred silence.
   * `.default(false)` for the same rolling-deploy reason as
   * `sergeantNudges`: web/server deploy independently (Vercel vs Coolify),
   * so an old server response missing the field must not throw ZodError
   * client-side. Matches the DB column DEFAULT (migration 111).
   */
  healthDataConsent: z.boolean().default(false),
  /**
   * Окрема згода: фото страв і виправлення людини зберігаються як датасет
   * для навчання моделі (міграція 189). Opt-out за рішенням власника
   * 2026-12-14: дефолт `true`, як у колонки, але збір іде лише з кадрів, які
   * й так пройшли гейт `healthDataConsent`. `.default(true)` з тієї ж
   * rolling-deploy причини, що й сусіди: збігається з DEFAULT колонки.
   */
  aiTrainingConsent: z.boolean().default(true),
  /**
   * Модулі, які людина лишила активними на хабі (браузерний аудит
   * 2026-08-05, знахідка B2 — частина 2). До міграції 116 цей вибір жив
   * ЛИШЕ в локальному KV (`hub_onboarding_vibes_v1` на web, MMKV на
   * mobile) і не входив у cloud-sync, тож на новому пристрої хаб
   * рендерився з фолбеком «усі чотири» замість справжнього вибору.
   *
   * Три стани, і всі три різні:
   *  - `null` — серверного вибору ще немає; клієнт лишає локальний як є
   *    (саме тому колонка nullable і без `DEFAULT '{}'` — див. 116);
   *  - `[]` — вибір є, і він порожній;
   *  - непорожній масив — власне вибір, у порядку, який людина зробила
   *    (`sanitizePicks` порядок зберігає, `TEXT[]` теж).
   *
   * `.default(null)` — з тієї ж rolling-deploy причини, що й
   * `sergeantNudges`/`healthDataConsent`: web (Vercel) і сервер
   * (Coolify) деплояться окремо, тож новий клієнт може розмовляти зі
   * старим сервером, який поля ще не віддає. «Поля нема» і «серверного
   * вибору нема» тут означають рівно те саме, тож дефолт безпечний.
   */
  activeModules: z
    .array(z.enum(DASHBOARD_MODULE_IDS))
    .max(DASHBOARD_MODULE_IDS.length)
    .nullable()
    .default(null),
  /**
   * Налаштування вигляду хаба — дзеркало локального `hub_prefs_v1`
   * (знахідка PR-S13 огляду 2026-09-13, рішення founder-а 2026-09-14).
   *
   * Три стани, і всі три різні — та сама трійця, що в `activeModules`
   * вище, і з тієї ж причини (nullable-колонка без `DEFAULT`, міграція 137):
   *  - `null` — серверних налаштувань ще немає; клієнт лишає локальні як є;
   *  - `{}` — налаштування є, і всі дефолтні;
   *  - непорожній обʼєкт — власне налаштування.
   *
   * `.default(null)` — з тієї ж rolling-deploy причини, що й у сусідів:
   * web (Vercel) і сервер (Coolify) деплояться окремо, тож новий клієнт
   * може розмовляти зі старим сервером, який поля ще не віддає. «Поля
   * нема» і «серверних налаштувань нема» означають тут рівно те саме.
   */
  hubPrefs: HubPrefsBagSchema.nullable().default(null),
  /**
   * Поля сповіщень із міграції 168 (спека
   * `notifications-quiet-hours-and-device-time.md`). Свідомо `.optional()`
   * БЕЗ `.default(...)`, на відміну від сусідів: новий сервер віддає їх
   * завжди, тож відсутність ключа у відповіді читання і є ознакою старого
   * сервера. `.default` заповнив би пропуск, і веб не відрізнив би старий
   * сервер від нового, а патч із цим полем старий сервер відхиляє `400`
   * (`UserPreferencesPatchSchema` має `.strict()`).
   *
   * `timeZone` - IANA-імʼя поясу пристрою; `null` = ще невідомо, сервер
   * читає як `Europe/Kyiv`.
   */
  timeZone: z.string().nullable().optional(),
  quietHoursEnabled: z.boolean().optional(),
  quietHoursStartMin: z.number().int().min(0).max(MINUTE_OF_DAY_MAX).optional(),
  quietHoursEndMin: z.number().int().min(0).max(MINUTE_OF_DAY_MAX).optional(),
  /** Push про нову операцію Monobank (вебхук); дефолт сервера `true`. */
  pushMonoTransactions: z.boolean().optional(),
  /**
   * Push Фініка: 80 % і 100 % ліміту та напередодні запланованого списання
   * (міграція 175, спека `finyk-limit-and-recurring-push.md`); дефолт
   * сервера `true`. `.optional()` без `.default` з тієї ж причини, що й
   * сусіди вище: відсутність ключа = старий сервер.
   */
  pushFinykAlerts: z.boolean().optional(),
  updatedAt: z.string().datetime({ offset: true }).nullable(),
});
export type UserPreferences = z.infer<typeof UserPreferencesSchema>;

export const UserPreferencesPatchSchema = z
  .object({
    analytics: z.boolean().optional(),
    aiMemory: z.boolean().optional(),
    pushNotifications: z.boolean().optional(),
    sergeantNudges: z.boolean().optional(),
    pushDailyCap: z.number().int().min(0).max(PUSH_DAILY_CAP_MAX).optional(),
    healthDataConsent: z.boolean().optional(),
    aiTrainingConsent: z.boolean().optional(),
    /**
     * Відсутнє поле = «не чіпай вибір»; `null` = «прибери серверний
     * вибір» (повернення до локального); масив = новий вибір.
     *
     * Дедуп робимо ТУТ, а не в БД: вираз `CHECK` не може містити
     * підзапит, тож `{finyk,finyk}` пройшов би констрейнт міграції 116.
     * `sanitizePicks` уже дедуплікує на клієнті — це друга лінія для
     * будь-якого іншого споживача API.
     */
    activeModules: z
      .array(z.enum(DASHBOARD_MODULE_IDS))
      .max(DASHBOARD_MODULE_IDS.length)
      .transform((ids) => [...new Set(ids)])
      .nullable()
      .optional(),
    /**
     * Відсутнє поле = «не чіпай налаштування»; `null` = «прибери серверні»
     * (повернення до локальних); обʼєкт = новий стан ЦІЛКОМ.
     *
     * Саме цілком, не по-ключово — і це головне, що тут треба знати.
     * Мішок їде як одне значення, тобто розвʼязання конфлікту між
     * пристроями — LWW по всьому мішку (рішення 2026-09-14). Пер-ключові
     * мітки часу були б над-інженерією для пʼяти тумблерів, які людина
     * перемикає на одному екрані.
     */
    hubPrefs: HubPrefsBagSchema.nullable().optional(),
    /**
     * Міграція 168. Валідність IANA-імені й «межі тихих годин різні» сервер
     * перевіряє після злиття патча з поточними значеннями (`400`), бо
     * список поясів залежить від ICU, а межу можна змінити поодинці.
     */
    timeZone: z.string().min(1).max(64).optional(),
    quietHoursEnabled: z.boolean().optional(),
    quietHoursStartMin: z
      .number()
      .int()
      .min(0)
      .max(MINUTE_OF_DAY_MAX)
      .optional(),
    quietHoursEndMin: z.number().int().min(0).max(MINUTE_OF_DAY_MAX).optional(),
    pushMonoTransactions: z.boolean().optional(),
    pushFinykAlerts: z.boolean().optional(),
  })
  .strict();
export type UserPreferencesPatch = z.infer<typeof UserPreferencesPatchSchema>;

const ExportRecordSchema = z.record(z.string(), z.unknown());

/** Таблиці одного продуктового модуля: ключ — імʼя таблиці як у базі. */
const ExportModuleSectionSchema = z.record(
  z.string(),
  z.array(ExportRecordSchema),
);

/** Що свідомо не потрапило у файл, із причиною для людини. */
const ExportExclusionSchema = z.object({
  group: z.string(),
  tables: z.array(z.string()),
  reason: z.string(),
});

export const MeExportResponseSchema = z.object({
  generatedAt: z.string().datetime({ offset: true }),
  user: UserSchema,
  preferences: UserPreferencesSchema,
  data: z.object({
    /**
     * @deprecated Завжди `[]`. Ключ лишається від таблиці `module_data`,
     * дропнутої міграцією 046; справжні дані модулів — у секціях `finyk`,
     * `fizruk`, `nutrition`, `routine` нижче. Не наповнюється навмисно,
     * щоб старий споживач не прочитав новий вміст за старою семантикою.
     */
    moduleData: z.array(ExportRecordSchema),
    finyk: ExportModuleSectionSchema,
    fizruk: ExportModuleSectionSchema,
    nutrition: ExportModuleSectionSchema,
    routine: ExportModuleSectionSchema,
    mono: z.object({
      connection: ExportRecordSchema.nullable(),
      accounts: z.array(ExportRecordSchema),
      transactions: z.array(ExportRecordSchema),
      /** Банки Mono (`mono_jar`). Відсутнє у відповіді старого сервера. */
      jars: z.array(ExportRecordSchema).default([]),
    }),
    /**
     * Первинні записи поза чотирма модулями (priv-12, аудит 2026-10-01).
     *
     * Нові ключі мають `.default`, а не обовʼязкові: фронт викочується раніше
     * за бекенд, і відповідь старого сервера без них не має ламати розбір
     * в `api-client`. Чеки (`receipts`, `receipt_items`) та `import_batches`
     * їдуть у секції `finyk` під іменами таблиць.
     *
     * Шифротекст і токени (`privat_connection`, `silpo_connection`) у файл не
     * потрапляють: явні списки колонок у `modules/me/exportBuilder.ts`.
     */
    profile: ExportRecordSchema.nullable().default(null),
    /**
     * Фото профілю (ux-14): `bytea` як base64 у JSON. `null`, коли аватара
     * немає або відповідь прийшла від старого сервера.
     */
    avatar: z
      .object({
        mimeType: z.string(),
        dataBase64: z.string(),
        updatedAt: z.string().datetime({ offset: true }),
      })
      .nullable()
      .default(null),
    feedback: z.array(ExportRecordSchema).default([]),
    emailUnsubscribes: z.array(ExportRecordSchema).default([]),
    waitlist: z.array(ExportRecordSchema).default([]),
    chatReminders: z.array(ExportRecordSchema).default([]),
    /** Спільна база продуктів: власні внески (з відкликаними) і скарги. */
    productContributions: z
      .object({
        contributions: z.array(ExportRecordSchema),
        reports: z.array(ExportRecordSchema),
      })
      .default({ contributions: [], reports: [] }),
    privat: z
      .object({ connection: ExportRecordSchema.nullable() })
      .default({ connection: null }),
    silpo: z
      .object({
        connection: ExportRecordSchema.nullable(),
        receipts: z.array(ExportRecordSchema),
        receiptItems: z.array(ExportRecordSchema),
        txReceiptLinks: z.array(ExportRecordSchema),
        txReceiptLinkRejections: z.array(ExportRecordSchema),
      })
      .default({
        connection: null,
        receipts: [],
        receiptItems: [],
        txReceiptLinks: [],
        txReceiptLinkRejections: [],
      }),
    billing: z.object({
      subscriptions: z.array(ExportRecordSchema),
    }),
    push: z.object({
      webSubscriptions: z.array(ExportRecordSchema),
      devices: z.array(ExportRecordSchema),
    }),
    excluded: z.array(ExportExclusionSchema),
  }),
});
export type MeExportResponse = z.infer<typeof MeExportResponseSchema>;

/**
 * Тіло `DELETE /api/me`. Пароль обовʼязковий для акаунтів із
 * credential-входом і безпредметний для тих, хто заходить лише через
 * OAuth (`modules/me/verifyAccountPassword.ts` робить цю розвилку).
 * До появи 30-денного вікна цю перевірку тримав Better Auth на
 * `POST /api/auth/delete-user`.
 */
export const MeDeleteBodySchema = z.object({
  password: z.string().min(1).max(128).optional(),
});
export type MeDeleteBody = z.infer<typeof MeDeleteBodySchema>;

/**
 * `DELETE /api/me` більше не видаляє одразу: воно ПОЗНАЧАЄ акаунт, і
 * незворотне видалення виконує добивач через `ACCOUNT_DELETION_GRACE_DAYS`
 * днів (спека docs/work/specs/user-deletion-grace-window.md, ADR-0098).
 *
 * `deletedAt` лишається під старим імʼям і старим змістом «коли сервер
 * прийняв прохання» — його читає наявний UI. Нове поле `scheduledPurgeAt`
 * несе дату, після якої акаунт зникне; саме його показує екран-блокер.
 */
export const MeDeleteResponseSchema = z.object({
  ok: z.literal(true),
  deletedAt: z.string().datetime({ offset: true }),
  scheduledPurgeAt: z.string().datetime({ offset: true }),
});
export type MeDeleteResponse = z.infer<typeof MeDeleteResponseSchema>;

/**
 * `GET /api/me/deletion-status` — те, чим екран-блокер малює себе.
 * `pending: false` означає активний акаунт, і тоді дат немає.
 */
export const MeDeletionStatusResponseSchema = z.discriminatedUnion("pending", [
  z.object({ pending: z.literal(false) }),
  z.object({
    pending: z.literal(true),
    requestedAt: z.string().datetime({ offset: true }),
    scheduledPurgeAt: z.string().datetime({ offset: true }),
  }),
]);
export type MeDeletionStatusResponse = z.infer<
  typeof MeDeletionStatusResponseSchema
>;

/** `POST /api/me/restore` — скасування прохання, акаунт знову активний. */
export const MeRestoreResponseSchema = z.object({
  ok: z.literal(true),
  restoredAt: z.string().datetime({ offset: true }),
});
export type MeRestoreResponse = z.infer<typeof MeRestoreResponseSchema>;

// ────────────────────── Avatar (/api/avatar, ux-14) ───────────────────────

/** Стеля тіла `PUT /api/avatar`, байт. Клієнт стискає до 384px webp/jpeg (≈15-45 КБ). */
export const AVATAR_MAX_BYTES = 50 * 1024;

/** MIME-типи, які приймає `PUT /api/avatar` (разом із перевіркою magic bytes). */
export const AVATAR_CONTENT_TYPES = [
  "image/webp",
  "image/png",
  "image/jpeg",
] as const;
export type AvatarContentType = (typeof AVATAR_CONTENT_TYPES)[number];

/**
 * `PUT /api/avatar` — аватар збережено. `image` — КОРОТКИЙ відносний URL
 * (`/api/avatar/<userId>?v=<epoch>`, ≤2 КБ), який сервер уже записав у
 * `user.image`; клієнт лише оновлює сесію й малює його через `apiUrl()`.
 */
export const AvatarPutResponseSchema = z.object({
  image: z.string().min(1).max(2048),
  updatedAt: z.string().datetime({ offset: true }),
});
export type AvatarPutResponse = z.infer<typeof AvatarPutResponseSchema>;

/** `DELETE /api/avatar` — рядок прибрано, `user.image` обнулено. Ідемпотентно. */
export const AvatarDeleteResponseSchema = z.object({ ok: z.literal(true) });
export type AvatarDeleteResponse = z.infer<typeof AvatarDeleteResponseSchema>;

// ────────────────────── Profile write-through (/api/me/profile) ───────────

/**
 * Serialized size cap for the profile blob (migration 115 `user_profile.
 * payload`). ~16KB — generous for a profile/biometrics blob (mirrors
 * `USER_PROFILE` + `HUB_BIOMETRICS` client-side shapes,
 * `packages/shared/src/sync/modules.ts`), tight enough that a `curl` can't
 * turn this write-through singleton into a free-form blob store.
 */
export const USER_PROFILE_MAX_BYTES = 16 * 1024;

/**
 * Max OBJECT property-nesting depth for the profile payload. The top-level
 * object itself counts as depth 1, so depth 3 allows e.g.
 * `{ biometrics: { history: [{ weightKg: 70 }] } }` (biometrics → history →
 * the array-element object = 3 levels of object nesting) but rejects a 4th
 * level. Arrays are transparent for this count — a list is a sibling
 * collection, not an extra hierarchy level, so `weightHistory: [...]`
 * (a very ordinary profile shape) doesn't get penalized just for being an
 * array. Guards against pathological recursive payloads (JSON-bomb style)
 * reaching JSONB storage unchecked — this is genuinely a write-through
 * blob (no column-level schema, migration 115's own comment), so depth is
 * the one structural invariant we DO enforce.
 */
export const USER_PROFILE_MAX_DEPTH = 3;

function isJsonContainer(
  value: unknown,
): value is Record<string, unknown> | unknown[] {
  return Array.isArray(value) || (value !== null && typeof value === "object");
}

/**
 * Чи перевищує OBJECT-вкладеність `maxDepth`. Масиви прозорі: їхні елементи
 * рахуються на глибині самого масиву, тож масив обʼєктів коштує рівно
 * стільки, скільки самі обʼєкти, без зайвого рівня за обгортку.
 *
 * Обхід ітеративний, з явним стеком, і зупиняється на першому обʼєкті понад
 * ліміт (rel-47): рекурсивна версія на тисячах вкладених масивів (вони в
 * ліміт не входять) падала з RangeError, і refine віддавав 500 замість 400.
 */
function exceedsJsonNestingDepth(value: unknown, maxDepth: number): boolean {
  const stack: Array<[unknown, number]> = [[value, 0]];
  while (stack.length > 0) {
    const [node, parentDepth] = stack.pop()!;
    if (Array.isArray(node)) {
      for (const item of node) {
        if (isJsonContainer(item)) stack.push([item, parentDepth]);
      }
    } else if (node !== null && typeof node === "object") {
      const depth = parentDepth + 1;
      if (depth > maxDepth) return true;
      for (const child of Object.values(node as Record<string, unknown>)) {
        if (isJsonContainer(child)) stack.push([child, depth]);
      }
    }
  }
  return false;
}

/**
 * The profile payload itself — an open-ended JSON object (no column-level
 * schema by design, migration 115), bounded by size and nesting depth.
 * `z.record` already rejects arrays/primitives at the top level (must be a
 * plain object).
 */
export const UserProfilePayloadSchema = z
  .record(z.string(), z.unknown())
  .refine(
    (value) => {
      try {
        // `String.length` counts UTF-16 code units, not bytes — Unicode text
        // (Cyrillic, emoji) that fits well under the 16KB cap by `.length`
        // can still exceed it once encoded as the UTF-8 bytes Postgres/JSONB
        // and the HTTP wire actually store/transmit (every non-Latin-1
        // codepoint costs 2-4 UTF-8 bytes but only 1-2 UTF-16 units).
        // CodeRabbit PR #627 review: measure real bytes via `TextEncoder`.
        return (
          new TextEncoder().encode(JSON.stringify(value)).byteLength <=
          USER_PROFILE_MAX_BYTES
        );
      } catch {
        return false;
      }
    },
    {
      message: `profile payload must be at most ${USER_PROFILE_MAX_BYTES} bytes`,
    },
  )
  .refine((value) => !exceedsJsonNestingDepth(value, USER_PROFILE_MAX_DEPTH), {
    message: `profile payload must not nest more than ${USER_PROFILE_MAX_DEPTH} levels deep`,
  });
export type UserProfilePayload = z.infer<typeof UserProfilePayloadSchema>;

/** Request body for `PUT /api/me/profile`. */
export const UserProfilePutBodySchema = z.object({
  profile: UserProfilePayloadSchema,
});
export type UserProfilePutBody = z.infer<typeof UserProfilePutBodySchema>;

/**
 * Response shape for both `GET /api/me/profile` and `PUT /api/me/profile`.
 * `profile: {}` / `updatedAt: null` is the default when no row exists yet
 * (first-ever read before any write) — same "defaults, not 404" pattern as
 * `UserPreferencesSchema`.
 */
export const UserProfileResponseSchema = z.object({
  profile: UserProfilePayloadSchema,
  updatedAt: z.string().datetime({ offset: true }).nullable(),
});
export type UserProfileResponse = z.infer<typeof UserProfileResponseSchema>;

/**
 * Схема чат-повідомлення: лише форма і довжина. Модерації змісту тут немає
 * (A8): межу тримають квота й гейти чату на сервері, а не ця схема.
 */
export const ChatMessage = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string().min(1).max(8000),
});

/** Результат виконання tool call-а на клієнті (повертається в chat). */
export const ToolResult = z.object({
  tool_use_id: z.string().min(1).max(200),
  content: z.union([z.string().max(8000), z.number(), z.boolean()]).optional(),
});

/**
 * rel-18 (`docs/work/specs/audits/2026-10-01-full-app-audit/reliability.md`) —
 * розмір серіалізованого JSON у байтах (UTF-8). `input`/`content` у блоках
 * `tool_calls_raw` — `z.unknown()` (чужа форма, echo назад незмінною), тож
 * єдиний спосіб обмежити їхній вплив на вхідні токени — міряти розмір.
 * `JSON.stringify` може кинути (BigInt/цикл) лише на об'єктах не з JSON-тіла;
 * тіло запиту вже розпарсене з JSON, тож `catch` — страховка: що не вдалося
 * виміряти, те не пропускаємо.
 */
function jsonByteSize(value: unknown): number {
  try {
    const json = JSON.stringify(value);
    return json === undefined ? 0 : new TextEncoder().encode(json).length;
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

/**
 * Ліміти розміру `tool_calls_raw`. Щедрі: найбільший легітимний `input` у
 * tool-eval-касетах — ~235 байт, результат tool search — кілька KB; 32 KB на
 * блок і 256 KB на весь масив дають ≥100× запасу, але відсікають ~900 KB
 * блоб, який інакше їхав би в synthesis-повідомлення повз `context.max(40000)`
 * і повз усічення `tool_results`.
 */
export const TOOL_CALLS_RAW_BLOCK_MAX_BYTES = 32 * 1024;
export const TOOL_CALLS_RAW_TOTAL_MAX_BYTES = 256 * 1024;

const toolBlockPayloadSchema = z
  .unknown()
  .refine((v) => jsonByteSize(v) <= TOOL_CALLS_RAW_BLOCK_MAX_BYTES, {
    message: `tool_calls_raw block payload exceeds ${TOOL_CALLS_RAW_BLOCK_MAX_BYTES} bytes`,
  });

/**
 * B32 (`docs/work/specs/audits/ai-testing-2026-08-25.md`) — блоки, дозволені
 * всередині `tool_calls_raw`. До 2026-08-25 поле було `z.array(z.unknown())`
 * — фактично unvalidated passthrough: `chat.ts` кладе його НАПРЯМУ в
 * `{ role: "assistant", content: tool_calls_raw }`, єдину роль без
 * `<user_data>`/`<tool_output>`-огорожі (`toolOutputWrapping.ts`). Клієнт
 * міг тому написати довільний assistant-текст, повністю обійшовши
 * injection-фенсинг, і отруїти `ai_memories` через `remember`.
 *
 * Type-allowlist сам по собі НЕ достатній, поки поля всередині блоку
 * лишаються `unknown` — тому кожен варіант нижче `.strict()` з явним
 * переліком полів (зайве поле → 400, не мовчазне перенесення).
 *
 * Навмисно НЕ у списку: `type: "text"`. Це той самий блок, що Anthropic
 * повертає як текстовий preamble перед `tool_use` (див. фікстуру
 * `textAndToolCall` у `contract-fixtures/chat.ts`) — і водночас РІВНО
 * вектор цієї знахідки: `text`-поле є вільним рядком незалежно від
 * `.strict()`-форми блоку, тож дозволити тип не закривши вміст означало б
 * залишити injection-поверхню відкритою. Наслідок: клієнт, що echo-ить
 * `tool_calls_raw` з text-preamble назад у другому турі, отримає 400 —
 * `apps/web` має відфільтрувати нетул-блоки перед replay (окремий фронтовий
 * фікс, поза скоупом цього серверного PR).
 *
 * Реальний whitelist ІМЕН інструментів (`TOOLS` з server-only
 * `modules/chat/tools.ts`) і provenance-звʼязок з `tool_results`
 * перевіряються ДАЛІ на сервері (`validateToolCallsRawProvenance` у
 * `chat.ts`) — сюди server-модулі імпортувати не можна: `@sergeant/shared`
 * лишається edge-runtime-friendly (той самий принцип, що й
 * `RECALL_MEMORY_SOURCES` вище).
 */
const ToolUseBlockSchema = z
  .object({
    type: z.literal("tool_use"),
    id: z.string().min(1).max(200),
    name: z.string().min(1).max(200),
    input: toolBlockPayloadSchema,
    /**
     * AI-1 (`docs/work/specs/audits/2026-09-01-product-audit/findings.md`) —
     * OpenRouter's `tool_use` blocks carry a `caller` field that Anthropic's
     * own API doesn't emit (provenance of which upstream hop issued the
     * call). `.strict()` below rejected the whole block for this one
     * known-but-unlisted field, so every tool round trip on
     * `CHAT_VIA_OPENROUTER=true` failed the second turn with 400
     * `CHAT_TOOL_ROUND_TRIP_INCOMPLETE` — no assistant text ever synthesised
     * after a tool call. Allowlisted explicitly (not `.passthrough()`) so
     * the B32 threat model — a genuinely unexpected field smuggled into the
     * one assistant-role message with no `<user_data>` fencing — still 400s;
     * `validateToolCallsRawProvenance` (`apps/server/src/modules/chat/
     * validateToolCallsRaw.ts`) never reads `caller`, so widening the schema
     * doesn't widen what the server trusts from this field.
     */
    caller: z.unknown().optional(),
  })
  .strict();

/**
 * Anthropic-hosted server tool call — наразі єдиний такий інструмент у нас
 * — `tool_search_tool_regex` (`modules/chat/toolSearch.ts`). Форма поля
 * ідентична `tool_use`; сервер додатково звіряє `name` з реальним
 * `TOOL_SEARCH_TOOL.name`.
 */
const ServerToolUseBlockSchema = z
  .object({
    type: z.literal("server_tool_use"),
    id: z.string().min(1).max(200),
    name: z.string().min(1).max(200),
    input: toolBlockPayloadSchema,
  })
  .strict();

/**
 * Результат серверного tool-search — Anthropic генерує це на своєму боці,
 * ми лише echo-имо назад НЕЗМІНЕНИМ (інакше 400 від upstream), тому
 * `content` навмисно `z.unknown()`: це не наша форма для валідації, і
 * Anthropic розширює її без узгодження з нами.
 */
const ToolSearchToolResultBlockSchema = z
  .object({
    type: z.literal("tool_search_tool_result"),
    tool_use_id: z.string().min(1).max(200),
    content: toolBlockPayloadSchema,
  })
  .strict();

export const ToolCallsRawBlockSchema = z.discriminatedUnion("type", [
  ToolUseBlockSchema,
  ServerToolUseBlockSchema,
  ToolSearchToolResultBlockSchema,
]);
export type ToolCallsRawBlock = z.infer<typeof ToolCallsRawBlockSchema>;

/**
 * Ідентифікатори серверних preset-ів системної інструкції для `/api/chat`.
 *
 * Клієнт шле ЛИШЕ ідентифікатор — сам текст інструкції живе на сервері
 * (`apps/server/src/modules/chat/chatPresets.ts`) і в клієнтський бандл не
 * потрапляє. Це навмисно: інструкція, яку шле клієнт, — це переписаний
 * системний промпт (та сама діра, що закрив v17 огорожею `<user_data>`
 * навколо `context`). Enum на вході означає, що зловмисний POST може лише
 * обрати один із двох наших сценаріїв, а не написати свій.
 *
 * Другий ефект — UX: інструкція більше не рендериться бульбашкою «від
 * користувача» і не сміттить в історії чату (`hub_chat_history`).
 *
 * - `profile_interview` — коротке інтервʼю на порожньому банку памʼяті
 *   (кнопка «Заповнити профіль» у секції «Памʼять ШІ»);
 * - `profile_add_info` — доповнення вже непорожнього банку («Додати інфо»).
 */
export const CHAT_PRESETS = ["profile_interview", "profile_add_info"] as const;
export type ChatPreset = (typeof CHAT_PRESETS)[number];

/** /api/chat */
export const ChatRequestSchema = z.object({
  context: z.string().max(40_000).optional().default(""),
  preset: z.enum(CHAT_PRESETS).optional(),
  messages: z.array(ChatMessage).max(50).optional().default([]),
  tool_results: z.array(ToolResult).max(20).optional(),
  // B32 — раніше `z.array(z.unknown())`; тепер кожен блок валідується проти
  // `ToolCallsRawBlockSchema` (див. докстрінг вище). `name`-allowlist проти
  // реального `TOOLS`-реєстру і provenance-звʼязок з `tool_results`
  // перевіряються далі на сервері (`chat.ts`), сюди їх заносити не можна.
  //
  // AI-CONTEXT: cap підняли 20 → 60 разом із tool search (2026-07-25). Тепер
  // у `content` крім `tool_use` приїжджають ще `server_tool_use` +
  // `tool_search_tool_result` на КОЖЕН пошук, і Anthropic вимагає повернути
  // їх назад НЕЗМІНЕНИМИ — інакше 400. Стеля на кількість самих `tool_use`
  // лишається `MAX_TOOL_ITERATIONS = 8` і перевіряється окремо в `chat.ts`,
  // тож це послаблення не розширює runaway-поверхню: воно лише перестає
  // рубати легітимний пошуковий трафік нашою ж валідацією.
  //
  // rel-18: окрім кількості, обмежено й сумарний розмір (`input`/`content` —
  // `z.unknown()`, тож без цього один блок міг важити до ліміту тіла запиту).
  tool_calls_raw: z
    .array(ToolCallsRawBlockSchema)
    .max(60)
    .refine(
      (blocks) => jsonByteSize(blocks) <= TOOL_CALLS_RAW_TOTAL_MAX_BYTES,
      {
        message: `tool_calls_raw exceeds ${TOOL_CALLS_RAW_TOTAL_MAX_BYTES} bytes`,
      },
    )
    .optional(),
  stream: z.boolean().optional(),
  /**
   * AI-5 рішення 1 (`docs/work/specs/audits/2026-09-01-product-audit/findings.md`)
   * — echo-иться назад із першого-турового `tool_calls`-відповіді на другому
   * (tool-result-синтезному) запиті того самого ходу. Сервер видає його лише
   * своєму ж юзеру (`chatRoundTripTicket.ts`), одноразово й короткоживуче;
   * невалідний/відсутній квиток просто НЕ звільняє від звичайного списання
   * квоти (safe default) — це не контракт довіри до клієнта, а суто
   * best-effort optimization, тож поле опційне й без додаткової семантики
   * тут, у схемі.
   */
  round_trip_ticket: z.string().max(200).optional(),
  /**
   * С-2 (б), спека `docs/work/specs/hubchat-second-tool-round.md`: клієнт
   * уміє виконати другий раунд інструментів, тобто на запит синтезу після
   * пошуку прийняти `tool_calls` замість тексту. Без поля (старий бандл PWA,
   * мобайл) сервер другого раунду не робить, поведінка як до 2026-11-19.
   */
  second_tool_round: z.boolean().optional(),
  /**
   * Модуль екрана, з якого відкрито чат (finyk|nutrition|fizruk|routine).
   * Лише підказка для вибіркового реєстру інструментів першого ходу
   * (`CHAT_TOOL_SCOPE=screen`, `chatToolScope.ts`): сервер ним нічого не
   * дозволяє й не забороняє, а інструменти інших модулів лишаються досяжними
   * через `more_tools`. З хаба / загального чату поля немає. Старий клієнт без
   * поля працює як раніше (повний реєстр).
   */
  active_module: z.enum(DASHBOARD_MODULE_IDS).optional(),
});

/**
 * Відповідь ПЕРШОГО ходу `/api/chat`: JSON-тіло без `stream` і вміст кадру
 * `final` зі `stream: true`. Одна форма на обидва шляхи, щоб клієнт ішов тим
 * самим кодом після відповіді. `round_trip_ticket` — лише коли є `tool_calls`.
 */
export const ChatFirstTurnResponseSchema = z.object({
  memory_ids: z.array(z.number().int().positive()).optional(),
  text: z.string().nullable().optional(),
  tool_calls: z
    .array(
      z
        .object({ id: z.string(), name: z.string(), input: z.unknown() })
        .loose(),
    )
    .optional(),
  tool_calls_raw: z.array(z.unknown()).optional(),
  round_trip_ticket: z.string().optional(),
});
export type ChatFirstTurnResponse = z.infer<typeof ChatFirstTurnResponseSchema>;

/**
 * Кадр SSE першого ходу зі `stream: true` (С-1 (а), спека
 * `docs/work/specs/hubchat-first-turn-stream.md`), рядок `data: <json>`:
 * - `{ t }` — шматок тексту, поки модель пише;
 * - `{ tool }` — модель почала виклик інструмента (ранній підпис кроку);
 * - `{ final }` — зібрана відповідь, дії на пристрої лише після нього;
 * - `{ err, code? }` — збій (після видимих кадрів написане лишається).
 * Потік закінчує `data: [DONE]`. Тур синтезу шле лише `{ t }` і `{ err }`.
 */
export const ChatStreamFrameSchema = z.union([
  z.object({ t: z.string() }).strict(),
  z.object({ tool: z.string().max(64) }).strict(),
  z.object({ final: ChatFirstTurnResponseSchema }).strict(),
  z.object({ err: z.string(), code: z.string().optional() }).strict(),
]);
export type ChatStreamFrame = z.infer<typeof ChatStreamFrameSchema>;

/**
 * GET /api/chat/usage (PR-42 chat counter). Тижневе відро `ai.actions`
 * реєстру доступу (`billing/entitlements.ts`); `limit`/`remaining` = `null`
 * для Premium (без ліміту).
 */
export const ChatUsageResponseSchema = z.object({
  plan: z.enum(["free", "pro"]),
  limit: z.number().int().nonnegative().nullable(),
  remaining: z.number().int().nonnegative().nullable(),
});
export type ChatUsageResponse = z.infer<typeof ChatUsageResponseSchema>;

/**
 * Допустимі `source`-фільтри для `POST /api/ai-memory/recall`. Дзеркалить
 * `ALLOWED_MEMORY_SOURCES` у server-side `types.ts`. Тримаємо строкові
 * літерали тут (а не enum-import з server-only модуля), щоб
 * `@sergeant/shared` лишився edge-runtime-friendly без deps на Postgres.
 *
 * Звужено до чотирьох живих значень ініціативою 0024, PR-3 (2026-09-19):
 * `chat`, `finyk`, `fizruk`, `nutrition`, `routine`, `journal` — шість
 * джерел без жодного продюсера в дереві — прибрані звідси разом зі
 * звуженням CHECK-констрейнта `ai_memories_source_check` (міграція 144).
 */
const RECALL_MEMORY_SOURCES = [
  "digest",
  "cofounder",
  // Migration 068 historically used `product` for PostHog → AI-memory sync.
  // The event-sync endpoint was removed on 2026-08-29 because telemetry added
  // noise to RAG; keep the value here only so existing rows remain readable in
  // list/recall filters.
  "product",
  // Migration 118 — L-8 (аудит Профілю/Налаштувань 2026-08-08). `profile` —
  // явно заявлені людиною факти про себе (банк памʼяті: інтервʼю з
  // асистентом або ручне введення). Дозволяємо у recall-фільтрі, бо саме
  // заради recall-у цей source і заводиться: `ai-memory/ragContext.ts`
  // автоматично вкидає top-K схожих записів у system prompt чату, тож
  // асистент враховує «не їм молочне» без явного виклику тула `my_profile`.
  "profile",
] as const;

/** POST /api/ai-memory/recall — semantic memory retrieval. */
export const RecallMemoryRequestSchema = z
  .object({
    query: z.string().min(1).max(1000),
    topK: z.number().int().min(1).max(50).optional(),
    sources: z.array(z.enum(RECALL_MEMORY_SOURCES)).max(10).optional(),
  })
  .strict();

/** Один результат у відповіді `/api/ai-memory/recall`. */
export const RecallMemoryResultSchema = z.object({
  /** ID запису. Number, не bigint (rule #1, AGENTS.md). */
  id: z.number().int(),
  source: z.enum(RECALL_MEMORY_SOURCES),
  sourceRef: z.string().nullable(),
  content: z.string(),
  /** Cosine similarity у [0, 1]. Більше — ближче. */
  score: z.number().min(0).max(1),
  /** ISO-8601 timestamp. */
  createdAt: z.string(),
  metadata: z.record(z.string(), z.unknown()),
});

/** Response для `POST /api/ai-memory/recall`. */
export const RecallMemoryResponseSchema = z.object({
  memories: z.array(RecallMemoryResultSchema),
});
export type RecallMemoryRequest = z.infer<typeof RecallMemoryRequestSchema>;
export type RecallMemoryResult = z.infer<typeof RecallMemoryResultSchema>;
export type RecallMemoryResponse = z.infer<typeof RecallMemoryResponseSchema>;

/** Response для `DELETE /api/ai-memory`. */
export const AiMemoryClearResponseSchema = z.object({
  ok: z.literal(true),
  deleted: z.number().int().nonnegative(),
});
export type AiMemoryClearResponse = z.infer<typeof AiMemoryClearResponseSchema>;

/**
 * Query для `GET /api/ai-memory/list`.
 *
 * `coerce`, бо це query-string: `?limit=20` приходить рядком. `cursor` —
 * keyset по `ai_memories.id` (не OFFSET: черга ingest-у дописує рядки
 * поки користувач гортає, і OFFSET між сторінками або дублює, або губить).
 */
export const AiMemoryListQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).optional(),
  cursor: z.coerce.number().int().positive().optional(),
});
export type AiMemoryListQuery = z.infer<typeof AiMemoryListQuerySchema>;

/**
 * Один факт AI-памʼяті у списку налаштувань.
 *
 * `id` — `number`: у Postgres це `BIGSERIAL`, і pg-драйвер віддає його
 * стрінгою. Коерція живе в серверному серіалізаторі (Hard Rule #1) — тут
 * контракт уже числовий, бо клієнт кладе id у RQ-ключ і в URL.
 */
export const AiMemoryListItemSchema = z.object({
  id: z.number().int().positive(),
  source: z.string().min(1),
  content: z.string(),
  topic: z.string().nullable(),
  createdAt: z.string().datetime({ offset: true }),
});
export type AiMemoryListItem = z.infer<typeof AiMemoryListItemSchema>;

/** Response для `GET /api/ai-memory/list`. */
export const AiMemoryListResponseSchema = z.object({
  items: z.array(AiMemoryListItemSchema),
  /** `null` — сторінок більше немає. */
  nextCursor: z.number().int().positive().nullable(),
});
export type AiMemoryListResponse = z.infer<typeof AiMemoryListResponseSchema>;

/**
 * Response для `DELETE /api/ai-memory/:id`.
 *
 * `deleted: false` — рядка вже не було. Це успіх, а не помилка: повторний
 * тап чи паралельна вкладка приводять систему в той самий бажаний стан.
 */
export const AiMemoryDeleteResponseSchema = z.object({
  ok: z.literal(true),
  deleted: z.boolean(),
});
export type AiMemoryDeleteResponse = z.infer<
  typeof AiMemoryDeleteResponseSchema
>;

/** /api/nutrition/analyze-photo */
export const AnalyzePhotoSchema = z.object({
  image_base64: z
    .string()
    .min(100, "Порожнє зображення")
    .max(7_000_000, "Зображення завелике"),
  mime_type: z
    .string()
    .regex(/^image\/[a-z+.-]+$/i)
    .max(64)
    .optional(),
  locale: Locale,
});

/**
 * Одна позиція в журналі, якою людина закрила фото-аналіз: назва, вага й КБЖВ
 * рівно такі, як збережено. Межі щедрі (сімейна каструля борщу), але скінченні.
 */
const PhotoFeedbackItemSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    grams: z.number().finite().nonnegative().max(20_000).nullable(),
    kcal: z.number().finite().nonnegative().max(50_000).nullable(),
    protein_g: z.number().finite().nonnegative().max(5_000).nullable(),
    fat_g: z.number().finite().nonnegative().max(5_000).nullable(),
    carbs_g: z.number().finite().nonnegative().max(5_000).nullable(),
  })
  .strict();

/**
 * /api/nutrition/photo-feedback: що людина зберегла в журнал після
 * фото-аналізу (спека `nutrition-photo-training-dataset.md`). Кадр
 * впізнається за SHA-256 рядка `image_base64.trim()`, тим самим виразом, що й
 * гранти refine (`photoRefineGrant.ts`), тож фото вдруге не їде.
 */
export const PhotoFeedbackSchema = z
  .object({
    image_sha256: z.string().regex(/^[0-9a-f]{64}$/),
    items: z.array(PhotoFeedbackItemSchema).min(1).max(20),
  })
  .strict();
export type PhotoFeedbackBody = z.infer<typeof PhotoFeedbackSchema>;

/**
 * B25: стеля серіалізованого `prior_result` у refine-photo, у БАЙТАХ UTF-8.
 * Поле потрапляє в промпт Anthropic як є (`safeJson(prior_result)`), а
 * `z.unknown()` пропускало будь-що до 10mb (ліміт тіла з фото) — тобто
 * токени на чужий рахунок. Реальний `prior_result` — це відповідь
 * analyze-photo (страва, макро, інгредієнти, питання) на 1–4 KB; 16 KB
 * лишає запас у 4×.
 */
export const REFINE_PRIOR_RESULT_MAX_BYTES = 16 * 1024;

/** /api/nutrition/refine-photo */
export const RefinePhotoSchema = z.object({
  image_base64: z
    .string()
    .min(100, "Порожнє зображення")
    .max(7_000_000, "Зображення завелике"),
  mime_type: z
    .string()
    .regex(/^image\/[a-z+.-]+$/i)
    .max(64)
    .optional(),
  // Форма — відповідь analyze-photo (вільний JSON-об'єкт без column-level
  // схеми), тому тип лишається `unknown`, а межа — за розміром (B25).
  prior_result: z
    .unknown()
    .refine(
      (v) => {
        try {
          const json = JSON.stringify(v);
          // `undefined`/функція → json === undefined → нема що вкладати.
          return (
            json === undefined ||
            new TextEncoder().encode(json).byteLength <=
              REFINE_PRIOR_RESULT_MAX_BYTES
          );
        } catch {
          return false;
        }
      },
      {
        message: `prior_result must be at most ${REFINE_PRIOR_RESULT_MAX_BYTES} bytes`,
      },
    )
    .optional(),
  portion_grams: z
    .number()
    .finite()
    .positive()
    .max(100_000)
    .optional()
    .nullable(),
  qna: z
    .array(
      z.object({
        question: z.string().max(500).optional(),
        answer: z.string().max(500).optional(),
      }),
    )
    .max(8)
    .optional(),
  locale: Locale,
});

/** /api/nutrition/parse-pantry */
export const ParsePantrySchema = z.object({
  text: z
    .string()
    .trim()
    .min(1, "text is required")
    .max(10_000, "Text too large"),
  locale: Locale,
});

/**
 * Межа розміру `data_b64` у БАЙТАХ (base64 - чистий ASCII, тож довжина
 * рядка = байти). Разом із рештою конверта вкладається в поріг хендлера
 * `backup-upload` (2,5 МБ на серіалізований JSON, перевіряється там у байтах).
 */
export const NUTRITION_BACKUP_DATA_B64_MAX = 2_500_000;

const Base64Chunk = z.string().regex(/^[A-Za-z0-9+/]+={0,2}$/, "base64");

/**
 * Зашифрований конверт бекапу Харчування. Клієнтський хмарний бекап видалено;
 * ендпоінт `backup-upload`/`backup-download` лишився для старих клієнтів, які
 * шлють конверт у форматі `encryptJsonToBlob`: PBKDF2-SHA256
 * + AES-256-GCM, 16-байтова сіль (24 символи base64), 12-байтовий iv (16
 * символів). `data_b64` не коротший за тег GCM (16 байт, 24 символи).
 * `.strict()`: зайві поля відхиляються, тож plaintext не пролізе поруч із
 * шифротекстом. Download схему не застосовує, наявні бекапи читаються як і
 * раніше.
 */
export const NutritionBackupBlobSchema = z
  .object({
    v: z.literal(1),
    alg: z.literal("PBKDF2-SHA256/AES-256-GCM"),
    salt_b64: Base64Chunk.max(64),
    iv_b64: Base64Chunk.max(32),
    data_b64: Base64Chunk.min(24).max(NUTRITION_BACKUP_DATA_B64_MAX),
  })
  .strict();

/** /api/nutrition/backup-upload */
export const BackupUploadSchema = z.object({
  blob: NutritionBackupBlobSchema,
});

/** Спільний формат елемента комори для nutrition-ендпойнтів. */
const PantryItem = z.union([
  z.string().max(200),
  z.object({
    name: z.string().max(120).optional(),
    qty: z
      .union([z.number().finite(), z.string().max(32)])
      .optional()
      .nullable(),
    unit: z.string().max(32).optional().nullable(),
    notes: z.string().max(200).optional().nullable(),
  }),
]);

/**
 * Як генератор має ставитись до комори. Спільний для рецептів, денного і
 * тижневого плану — користувач обирає режим один раз у «Меню», і всі три
 * генератори мусять його поважати (інакше вибір «ignore» тихо губиться).
 */
export const PantryModeSchema = z.enum(["prefer", "only", "ignore"]);
export type PantryMode = z.infer<typeof PantryModeSchema>;

/**
 * Тип прийому їжі — канон для трьох окремих оголошень (nutrition-domain
 * `MealTypeId`, api-client `NutritionMealType`, і цей файл), знайдених
 * unification-modules.md #2.25.
 */
export const MealTypeIdSchema = z.enum([
  "breakfast",
  "lunch",
  "dinner",
  "snack",
]);
export type MealTypeId = z.infer<typeof MealTypeIdSchema>;

/**
 * Кухонна техніка (спека nutrition-kitchen-equipment). ЄДИНЕ джерело списку
 * ідентифікаторів: `nutrition-domain` залежить від `shared`, не навпаки, тож
 * домен реекспортує цей список, а не оголошує свій.
 */
export const KitchenEquipmentIdSchema = z.enum([
  "stove",
  "oven",
  "microwave",
  "multicooker",
  "airfryer",
  "blender",
  "grill",
  "steamer",
  "toaster",
  "sandwich_maker",
  "bread_maker",
  "sous_vide",
  "food_processor",
]);
export type KitchenEquipmentId = z.infer<typeof KitchenEquipmentIdSchema>;
export const KITCHEN_EQUIPMENT_IDS: readonly KitchenEquipmentId[] =
  KitchenEquipmentIdSchema.options;

/** Скільки своїх приладів і яка довжина назви (нормалізація в домені). */
export const KITCHEN_EQUIPMENT_CUSTOM_MAX = 5;
export const KITCHEN_EQUIPMENT_CUSTOM_NAME_MAX = 40;
/** Стеля сирого рядка у запиті (далі нормалізація обрізає до 40). */
export const KITCHEN_EQUIPMENT_CUSTOM_RAW_MAX = 200;

/**
 * Техніка користувача для денного й тижневого плану: `owned` зі списку,
 * `custom` свої назви. Порожні обидва списки = «техніку не вказано».
 */
export const EquipmentInputSchema = z.object({
  /**
   * Невідомі id й дублікати тихо відкидаються, не 400: новий web може бути
   * новішим за бекенд у вікні деплою. `union` з `unknown` лишає в OpenAPI
   * перелік id, не звужуючи прийняте. Ліміт стоїть на сирому масиві.
   */
  owned: z
    .array(z.union([KitchenEquipmentIdSchema, z.unknown()]))
    .max(50)
    .transform((raw): KitchenEquipmentId[] => {
      const out: KitchenEquipmentId[] = [];
      for (const v of raw) {
        const r = KitchenEquipmentIdSchema.safeParse(v);
        if (r.success && !out.includes(r.data)) out.push(r.data);
      }
      return out;
    }),
  /**
   * Свої назви: сирий вхід до 50 елементів по 200 символів, далі сервер тихо
   * чистить, обрізає до 40 символів і лишає 5 (`canonicalizeEquipment`).
   * Назва, що збігається з id чи підписом зі списку, переходить в `owned`.
   */
  custom: z.array(z.string().max(KITCHEN_EQUIPMENT_CUSTOM_RAW_MAX)).max(50),
});
export type EquipmentInput = z.infer<typeof EquipmentInputSchema>;

/**
 * Те саме для рецептів + разовий вибір «сьогодні готую в…». `preferred`,
 * якого немає в `owned`/`custom`, сервер ігнорує (не 400).
 */
export const RecipeEquipmentInputSchema = z.object({
  owned: EquipmentInputSchema.shape.owned,
  custom: EquipmentInputSchema.shape.custom,
  preferred: z.string().max(KITCHEN_EQUIPMENT_CUSTOM_RAW_MAX).optional(),
});
export type RecipeEquipmentInput = z.infer<typeof RecipeEquipmentInputSchema>;

/** /api/nutrition/recommend-recipes */
export const RecommendRecipesSchema = z.object({
  pantry: z.array(PantryItem).max(200).optional(),
  preferences: z
    .object({
      goal: z.string().max(40).optional(),
      servings: z.number().finite().positive().optional(),
      timeMinutes: z.number().finite().positive().optional(),
      exclude: z.string().max(500).optional(),
      mealType: z
        .enum(["any", "breakfast", "lunch", "dinner", "snack"])
        .optional(),
      pantryMode: PantryModeSchema.optional(),
      equipment: RecipeEquipmentInputSchema.optional(),
      locale: Locale,
    })
    .partial()
    .optional(),
  count: z.number().finite().int().positive().max(10).optional(),
  locale: Locale,
});

/**
 * Цілі КБЖВ для /api/nutrition/day-plan, week-plan і shopping-list.
 * Приймаємо і короткі `kcal/protein_g/...`, і довгі
 * `dailyTargetKcal/dailyTargetProtein_g/...` — тому `passthrough()`.
 */
const NutritionTargets = z
  .object({
    kcal: z.number().finite().nonnegative().nullable().optional(),
    protein_g: z.number().finite().nonnegative().nullable().optional(),
    fat_g: z.number().finite().nonnegative().nullable().optional(),
    carbs_g: z.number().finite().nonnegative().nullable().optional(),
    dailyTargetKcal: z.number().finite().nonnegative().nullable().optional(),
    dailyTargetProtein_g: z
      .number()
      .finite()
      .nonnegative()
      .nullable()
      .optional(),
    dailyTargetFat_g: z.number().finite().nonnegative().nullable().optional(),
    dailyTargetCarbs_g: z.number().finite().nonnegative().nullable().optional(),
  })
  .passthrough();

export const DayPlanSchema = z.object({
  pantry: z.array(PantryItem).max(200).optional(),
  /** Дефолт — `prefer` (історична поведінка ендпоінта до появи поля). */
  pantryMode: PantryModeSchema.optional(),
  equipment: EquipmentInputSchema.optional(),
  targets: NutritionTargets.optional(),
  regenerateMealType: MealTypeIdSchema.optional(),
  /**
   * Назви страв, які вже є в плані (V1): при заміні однієї страви модель не
   * бачить решти плану й поверта дубль сусідньої. Лише назви, з лімітами.
   */
  existingMeals: z.array(z.string().max(200)).max(12).optional(),
  /**
   * Макро й ккал страви, яку замінюють (L4): нова має закрити приблизно те
   * саме, інакше заміна ламає баланс решти плану.
   */
  replaceMeal: z
    .object({
      kcal: z.number().finite().min(0).max(10_000).nullable().optional(),
      protein_g: z.number().finite().min(0).max(1000).nullable().optional(),
      fat_g: z.number().finite().min(0).max(1000).nullable().optional(),
      carbs_g: z.number().finite().min(0).max(1000).nullable().optional(),
    })
    .optional(),
  locale: Locale,
});

export const WeekPlanSchema = z.object({
  pantry: z.array(PantryItem).max(200).optional(),
  /** Дефолт — `prefer` (історична поведінка ендпоінта до появи поля). */
  pantryMode: PantryModeSchema.optional(),
  equipment: EquipmentInputSchema.optional(),
  preferences: z
    .object({
      goal: z.string().max(40).optional(),
    })
    .partial()
    .optional(),
  /** Цілі КБЖВ на день — та сама форма, що в `day-plan` (D4). */
  targets: NutritionTargets.optional(),
  locale: Locale,
});

/** Рецепт для shopping-list — довільна форма з клієнта, обмежуємо розміри. */
const ShoppingListRecipe = z.object({
  title: z.string().max(200).optional(),
  ingredients: z.array(z.string().max(200)).max(50).optional(),
});

const ShoppingListWeekPlan = z
  .object({
    days: z
      .array(
        z.object({
          label: z.string().max(80).optional(),
          meals: z.array(z.string().max(500)).max(10).optional(),
        }),
      )
      .max(7)
      .optional(),
  })
  .partial();

export const ShoppingListSchema = z.object({
  recipes: z.array(ShoppingListRecipe).max(20).optional(),
  weekPlan: ShoppingListWeekPlan.optional(),
  pantryItems: z.array(PantryItem).max(300).optional(),
  /**
   * Клієнт сам віднімає комору (`applyPantryToShoppingList`): модель віддає
   * ПОВНУ потребу без комори. Без прапорця (мобільний, старий бандл) сервер
   * лишає попередню поведінку, де комору віднімає модель.
   */
  pantryHandledByClient: z.boolean().optional(),
  locale: Locale,
});

// ────────────────────── Weekly digest / coach ──────────────────────
// Верхня межа рядків на аналітичних полях — захист від безконтрольного
// prompt-injection payload-у в Anthropic. Числа тримаємо скінченними, щоб
// Infinity/NaN не просочились у промт.
const Num = z.number().finite().optional().nullable();

const FinykDigestSchema = z
  .object({
    totalSpent: Num,
    totalIncome: Num,
    monthlyBudget: Num,
    txCount: Num,
    topCategories: z
      .array(z.object({ name: z.string().max(120), amount: Num }))
      .max(20)
      .optional(),
  })
  .partial();

const FizrukDigestSchema = z
  .object({
    workoutsCount: Num,
    totalVolume: Num,
    recoveryLabel: z.string().max(120).optional().nullable(),
    topExercises: z
      .array(z.object({ name: z.string().max(120), totalVolume: Num }))
      .max(20)
      .optional(),
  })
  .partial();

const NutritionDigestSchema = z
  .object({
    avgKcal: Num,
    targetKcal: Num,
    avgProtein: Num,
    avgFat: Num,
    avgCarbs: Num,
    daysLogged: Num,
    // Канон nutrition §5.2 (повні/неповні дні). Усі поля необовʼязкові: старі
    // клієнти їх не шлють, і тоді дайджест працює як раніше.
    // З 2026-12-26 промпт їх не читає (дефіцит не оцінюється взагалі); клієнт
    // шле далі, бо веб викочується раніше за API, а старий API без них
    // рахував би дефіцит за всіма днями.
    /** Дні із ≥ 3 типами прийомів. */
    completeDays: Num,
    /** Залоговані дні, що не дотягли до повних (наприклад, один перекус). */
    incompleteDays: Num,
    /** Середні ккал лише за повні дні; `null`, коли повних днів нема. */
    avgKcalCompleteDays: Num,
    /** Дні з ≥ 1 прийомом (підпис «записано N днів»). */
    daysWithMeals: Num,
  })
  .partial();

const RoutineDigestSchema = z
  .object({
    overallRate: Num,
    habitCount: Num,
    habits: z
      .array(
        z.object({
          name: z.string().max(120),
          completionRate: Num,
          done: Num,
          total: Num,
        }),
      )
      .max(50)
      .optional(),
  })
  .partial();

// Клієнтські агрегатори повертають `null`, коли у модулі немає даних за
// тиждень (див. `aggregateFizruk`/`aggregateNutrition`/`aggregateRoutine` у
// `src/core/insights/useWeeklyDigest.ts`). `.nullish()` приймає і `null`, і
// `undefined`, тож запит проходить валідацію незалежно від того, чи
// клієнт пропускає поле, чи надсилає його як `null`.
export const WeeklyDigestSchema = z.object({
  weekRange: z.string().max(80).optional(),
  // ISO-понеділок тижня (`YYYY-MM-DD`) — канонічний ключ тижня. Йде у
  // `ai_memories.source_ref` (контракт `MemoryWrite.sourceRef` завжди
  // обіцяв week_key, а фактично їхав display-рядок weekRange). Опційне з
  // тих самих причин, що `metricsVersion` нижче: старі PWA-бандли поля не
  // шлють — тоді сервер падає назад на weekRange.
  weekKey: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  // Версія МЕТОДИКИ підрахунку, якою клієнт порахував числа нижче — див.
  // `@sergeant/shared` → `METRICS_VERSION`. Опційне навмисно: старіші бандли
  // (PWA з service-worker-ом) поля не шлють, і їхні дайджести мають
  // прийматись, а не 400-ити. Відсутнє поле означає легасі-версію `0`, а НЕ
  // поточну — методика на момент запису невідома.
  //
  // AI-DANGER: споживач, що будує ТРЕНД (коуч по 8 тижнях із `coach_memory`,
  // тижневий графік, «порівняй тижні»), НЕ має права порівнювати записи
  // різних версій — інакше стрибок визначення читається як зміна поведінки
  // користувача. Перевірка — `comparableAsTrend` у `@sergeant/shared`.
  metricsVersion: z.number().int().min(0).optional(),
  // «Згенеруй, лише якщо звіту за `weekKey` ще немає» (С-3 (а), 2026-11-18).
  // Шле лише автогенерація: сервер спершу читає памʼять коуча і, якщо звіт
  // тижня там уже є (згенерував інший пристрій), віддає його в тій самій
  // формі `{ report, generatedAt }` без виклику моделі. Без поля (ручне
  // «Оновити звіт», старі бандли) звіт генерується заново, як і раніше.
  ifAbsent: z.boolean().optional(),
  finyk: FinykDigestSchema.nullish(),
  fizruk: FizrukDigestSchema.nullish(),
  nutrition: NutritionDigestSchema.nullish(),
  routine: RoutineDigestSchema.nullish(),
});
/**
 * Request payload type for `POST /api/weekly-digest`. Both the server handler
 * and the api-client derive their types from `WeeklyDigestSchema` per Hard
 * Rule #3 — the api-client's historical `WeeklyDigestPayload` typed every
 * field as `unknown`, which was only a way to silence TypeScript rather than
 * describe the contract.
 */
export type WeeklyDigestRequest = z.infer<typeof WeeklyDigestSchema>;

// ── Weekly digest response ─────────────────────────────────────────────
//
// Response from `POST /api/weekly-digest`. The server prompts Claude for a
// JSON blob with four module-specific analysis blocks + an overall
// recommendations array (see the prompt template in
// `apps/server/src/modules/digest/weekly-digest.ts`). The blob is the
// contract with Claude; after `extractJsonObject` succeeds, we validate it
// against `WeeklyDigestReportSchema` so a shape drift from the LLM becomes
// a 502 `ANTHROPIC_PARSE_ERROR` at the edge rather than a typed lie going
// all the way to the UI.
//
// Each module block is `.partial()` — Claude is explicitly instructed to
// return `null` for modules with no input data, and `.nullable()` captures
// that. `recommendations` is always an array of strings (the prompt asks
// for it; an empty array is the "no recommendation" encoding).

const DigestModuleBlockSchema = z
  .object({
    summary: z.string().max(500),
    comment: z.string().max(2000),
    recommendations: z.array(z.string().max(500)).max(20),
  })
  .nullable();

/**
 * The AI-generated digest body. Lives under `report` in the HTTP response.
 * Shape is fixed by the system prompt in the server handler; if the prompt
 * changes, update this schema in the same PR (Hard Rule #3).
 */
export const WeeklyDigestReportSchema = z.object({
  finyk: DigestModuleBlockSchema,
  fizruk: DigestModuleBlockSchema,
  nutrition: DigestModuleBlockSchema,
  routine: DigestModuleBlockSchema,
  overallRecommendations: z.array(z.string().max(500)).max(30),
});
export type WeeklyDigestReport = z.infer<typeof WeeklyDigestReportSchema>;

/**
 * Success envelope: the parsed `report` plus an ISO timestamp used by the
 * client as a "when was this generated" marker (persisted to localStorage
 * alongside the report so the UI can show a relative time like "6h ago").
 */
export const WeeklyDigestSuccessSchema = z.object({
  report: WeeklyDigestReportSchema,
  generatedAt: z.string().min(1),
});
export type WeeklyDigestSuccess = z.infer<typeof WeeklyDigestSuccessSchema>;

/** Error envelope — validation / Anthropic upstream / parse failures. */
export const WeeklyDigestErrorSchema = z.object({
  error: z.string().min(1),
});
export type WeeklyDigestErrorResponse = z.infer<typeof WeeklyDigestErrorSchema>;

/**
 * Discriminated response. Same `{ data } | { error }` shape as the other
 * AI-backed endpoints in this file.
 */
export const WeeklyDigestResponseSchema = z.union([
  WeeklyDigestSuccessSchema,
  WeeklyDigestErrorSchema,
]);
export type WeeklyDigestResponse = z.infer<typeof WeeklyDigestResponseSchema>;

// AI-NOTE: `dateContext` обовʼязковий для адекватного темпорального
// обрамлення інсайту (без нього модель імпровізує "середина тижня" в неділю).
// Поля: `todayKey` — Kyiv-time `YYYY-MM-DD`; `weekDayUk` — день тижня
// українською ("понеділок"…"неділя"); `dayOfWeekIso` — 1 (пн)…7 (нд);
// `daysIntoWeek` — скільки днів тижня вже пройшло (= `dayOfWeekIso`);
// `weekRange` — людиночитабельний діапазон тижня для контексту.
const CoachDateContextSchema = z
  .object({
    todayKey: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
    weekDayUk: z.string().max(20).optional(),
    dayOfWeekIso: z.number().int().min(1).max(7).optional(),
    daysIntoWeek: z.number().int().min(1).max(7).optional(),
    weekRange: z.string().max(80).optional(),
  })
  .partial();

const CoachSnapshotSchema = z
  .object({
    dateContext: CoachDateContextSchema.nullish(),
    finyk: FinykDigestSchema.nullish(),
    fizruk: FizrukDigestSchema.nullish(),
    nutrition: NutritionDigestSchema.nullish(),
    routine: RoutineDigestSchema.nullish(),
  })
  .partial();

// Памʼять coach-а зберігається сервером і повертається назад клієнтом —
// не валідуємо глибоко, лише обмежуємо кількість digest-ів.
const CoachMemoryEchoSchema = z
  .object({
    weeklyDigests: z.array(z.unknown()).max(24).optional(),
    lastInsightDate: z.string().max(80).optional().nullable(),
    lastInsightText: z.string().max(4000).optional().nullable(),
  })
  .partial();

// `snapshot` і `memory` можуть надходити як `null` (нема даних / перший
// сеанс без збереженої памʼяті), тому приймаємо `nullish`, а handler уже
// коректно обробляє обидва випадки через `snapshot?.finyk` / `memory || null`.
export const CoachInsightSchema = z.object({
  snapshot: CoachSnapshotSchema.nullish(),
  memory: CoachMemoryEchoSchema.nullish(),
});

// rel-18: загальний blob-size check у `coachMemoryPost` (`MAX_BLOB_SIZE`, 5 MB)
// — не ліміт на вхід у LLM: `correlations` (до 3 найсвіжіших) їдуть у system
// prompt `/api/chat` на кожному першому турі. Тому рядки й кількість
// обмежені тут. Числа звірені з генераторами: кореляції — ≤3 one-liner-и
// (`digestCorrelations.ts`, `MAX_LINES`), `overallRecommendations` —
// `WeeklyDigestReportSchema` (≤30 рядків по ≤500 символів).
export const COACH_MEMORY_STRING_MAX = 500;
export const COACH_MEMORY_WEEK_LABEL_MAX = 80;
export const COACH_MEMORY_CORRELATIONS_MAX = 20;
export const COACH_MEMORY_RECOMMENDATIONS_MAX = 30;
export const CoachMemoryPostSchema = z.object({
  weeklyDigest: z
    .object({
      // `weekRange || weekKey` підписує блок кореляцій у system prompt чату
      // (`getCoachCorrelationsBlock`), тож без ліміту обходили б ліміти нижче.
      weekKey: z.string().max(COACH_MEMORY_WEEK_LABEL_MAX),
      weekRange: z.string().max(COACH_MEMORY_WEEK_LABEL_MAX).optional(),
      generatedAt: z.string().optional(),
      finyk: z.unknown().optional(),
      fizruk: z.unknown().optional(),
      nutrition: z.unknown().optional(),
      routine: z.unknown().optional(),
      overallRecommendations: z
        .array(z.string().max(COACH_MEMORY_STRING_MAX))
        .max(COACH_MEMORY_RECOMMENDATIONS_MAX)
        .optional(),
      correlations: z
        .array(z.string().max(COACH_MEMORY_STRING_MAX))
        .max(COACH_MEMORY_CORRELATIONS_MAX)
        .optional(),
    })
    .optional(),
});

// ────────────────────── Sync v2 (op-log) ──────────────────────
//
// V1 module-data sync schemas (`SyncPushSchema` / `SyncPullSchema` /
// `SyncPushAllSchema` + `SyncModuleEnum` + `ClientUpdatedAtSchema`)
// were dropped together with their OpenAPI registrations in PR #076
// (storage-roadmap Stage 13). The corresponding routes return 410
// Gone since 2026-05-06 (T₀ in ADR-0047) and the schemas had no
// other callers, so the sunset middleware no longer needs them for
// payload validation.
//
// Stage 2 / PR #021 із `https://github.com/Skords-01/Sergeant/blob/d068c73a2f21881d5c1305544fe99f3ea8be81f4/docs/90-work/planning/archive/storage-roadmap.md`. v2 — per-row
// op-log замість whole-blob LWW v1. Ці схеми валідують HTTP-payload
// до того, як handler звертається до `sync_op_log`. Серверний whitelist
// дозволених `table` живе в `apps/server/src/modules/sync/syncV2.ts`
// (`OP_LOG_TABLE_REGISTRY`); тут перевіряється тільки формат.

/** Hard cap на op-payload, узгоджений із документацією PR #021. */
export const SYNC_V2_MAX_OPS_PER_PUSH = 200;
export const SYNC_V2_MAX_ROW_BYTES = 256 * 1024;
export const SYNC_V2_MAX_TABLE_NAME_LEN = 64;
export const SYNC_V2_MAX_IDEMPOTENCY_KEY_LEN = 64;
export const SYNC_V2_PULL_DEFAULT_LIMIT = 100;
export const SYNC_V2_PULL_MAX_LIMIT = 500;

/**
 * Допустимі op-kind на per-row рівні.
 *
 * `insert` / `update` / `delete` — LWW-протокол від PR #021. `increment`
 * — додатковий PN-counter primitive, переданий у Stage 5 PR #042a як
 * protocol-only заділ під PR #042b (`routine_streaks` PN-counter,
 * `delta`-payload, atomic `UPDATE … SET counter = counter + delta`).
 *
 * **Важливо:** після PR #042a server-side apply-шлях відхиляє кожний
 * `op='increment'` engine-level причиною `op_not_supported` —
 * ні одна apply-fn його не обробляє. Whitelist підтримуваних таблиць
 * вмикається у PR #042b разом із самою counter-семантикою.
 */
const SyncV2OpKindEnum = z.enum(["insert", "update", "delete", "increment"]);

/**
 * Один запис op-log-а. `row` — JSON-payload (PK + поля); серверний
 * apply-шлях знає shape per-table і не валідує тут. Розмір payload-а
 * обмежено окремим refine-ом (256 KB), щоб не платити за safeParse-инг
 * мегабайтних обʼєктів.
 *
 * `client_ts` приймається як ISO-8601 рядок з offset-ом; пізніше
 * сервер відхилить значення з clock skew > 1 година.
 */
const SyncV2OpSchema = z.object({
  table: z.string().trim().min(1).max(SYNC_V2_MAX_TABLE_NAME_LEN),
  op: SyncV2OpKindEnum,
  row: z.record(z.string(), z.unknown()).refine(
    (v) => {
      // Обмежуємо розмір per-row payload-а на серверному boundary.
      // 256 KB — щедро для UI-row-у і захищає від PG `data too large`
      // помилок усередині транзакції.
      try {
        return JSON.stringify(v).length <= SYNC_V2_MAX_ROW_BYTES;
      } catch {
        return false;
      }
    },
    { message: "row_too_large" },
  ),
  client_ts: z.string().datetime({ offset: true }),
  idempotency_key: z
    .string()
    .min(1)
    .max(SYNC_V2_MAX_IDEMPOTENCY_KEY_LEN)
    // ULID/UUID — alphanum + `-`/`_`. Тримаємо мінімально-вузький
    // pattern, щоб клієнти могли використовувати власну схему ключів,
    // але не leak-али шлях для smuggle через NULL/keep-alive.
    .regex(/^[A-Za-z0-9_-]+$/, "invalid_idempotency_key"),
});

export const SyncV2PushSchema = z.object({
  ops: z.array(SyncV2OpSchema).min(1).max(SYNC_V2_MAX_OPS_PER_PUSH),
});
export type SyncV2PushRequest = z.infer<typeof SyncV2PushSchema>;
export type SyncV2Op = z.infer<typeof SyncV2OpSchema>;

/**
 * Pull — cursor-based по `id`. `since=0` означає "з самого початку";
 * `limit` за замовчуванням 100, до 500.
 *
 * Query-парам-и приходять як рядки, тож використовуємо `z.coerce.number`
 * — `.int().nonnegative()` і `.min(1).max(500)` уже після coerce,
 * щоб `?since=foo` падав 400-кою на schema-етапі.
 */
export const SyncV2PullSchema = z.object({
  since: z.coerce.number().int().nonnegative().optional().default(0),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(SYNC_V2_PULL_MAX_LIMIT)
    .optional()
    .default(SYNC_V2_PULL_DEFAULT_LIMIT),
});
export type SyncV2PullRequest = z.infer<typeof SyncV2PullSchema>;

// ────────────────────── Bank proxies (query validation) ──────────────────────
// `path` перевіряється ще raw-regex-ом в handler-ах (whitelist), тут тільки
// формат: починається з `/`, без CRLF і розумна довжина.
const BankApiPath = z
  .string()
  .trim()
  .min(1)
  .max(256)
  .regex(/^\/[A-Za-z0-9\-_/]+$/, "Некоректний шлях API");

export const PrivatQuerySchema = z
  .object({
    path: BankApiPath.optional(),
  })
  .passthrough();

// ────────────────────── Web-push ──────────────────────
// PushSubscription.endpoint — URL, але браузери видають доволі довгі
// (FCM/Apple > 300 символів), тому лише розумна верхня межа.
const PushKeys = z.object({
  p256dh: z.string().min(1).max(256),
  auth: z.string().min(1).max(256),
});

/**
 * `/api/v1/push/register` — уніфікована реєстрація push-пристрою.
 *
 * `platform: "web"` — web-push: `token` несемо як endpoint URL, `keys`
 * обовʼязкові (див. RFC 8030). `platform: "ios"|"android"` — native push:
 * `token` — opaque APNs/FCM device token, `endpoint`/`keys` відсутні.
 *
 * Валідатор нижче приймає обидва shape-и; handler сам маршрутизує у
 * правильну таблицю (`push_subscriptions` для web vs `push_devices` для
 * native). Довжини полів підібрані під реальні ліміти: FCM registration
 * token — до ~4KB, APNs — 64 hex (32 bytes), endpoint URL — до 2KB.
 */
export const PushRegisterSchema = z.discriminatedUnion("platform", [
  z.object({
    platform: z.literal("web"),
    token: z.string().url().max(2048),
    keys: PushKeys,
  }),
  z.object({
    platform: z.enum(["ios", "android"]),
    token: z.string().min(1).max(4096),
  }),
]);

/**
 * `/api/v1/push/unregister` — уніфіковане видалення push-пристрою.
 *
 * Web — знімаємо підписку за `endpoint` (запис у `push_subscriptions`
 * soft-delete-иться). Для native (ios/android) — soft-delete у
 * `push_devices` за opaque `token`. Форма поля — дзеркало
 * `PushRegisterSchema`, але для web ідентифікатор іменується `endpoint`
 * (як у `PushSubscription.endpoint`), а не `token`, щоб бек/фронт
 * не плутали payload реєстрації та анрегу при читанні логів.
 */
export const PushUnregisterSchema = z.discriminatedUnion("platform", [
  z.object({
    platform: z.literal("web"),
    endpoint: z.string().url().max(2048),
  }),
  z.object({
    platform: z.enum(["ios", "android"]),
    token: z.string().min(1).max(4096),
  }),
]);

// `.nullable()` на необовʼязкових полях — для back-compat із воркерами, які
// історично слали `null` замість відсутнього поля.
export const PushSendSchema = z.object({
  userId: z.string().min(1).max(200),
  title: z.string().min(1).max(200),
  body: z.string().max(2000).optional().nullable(),
  module: z.string().max(40).optional().nullable(),
  tag: z.string().max(120).optional().nullable(),
});

/**
 * `POST /api/v1/push/test` — ручка для відправки тестового пуша на всі
 * зареєстровані пристрої поточного користувача. Auth обовʼязкова; сервер
 * пропускає body через `sendToUser` (див. `apps/server/src/push/send.ts`)
 * і повертає агрегований summary.
 *
 * `data` — довільні key/value-рядки, що APNs/FCM передадуть у payload
 * без інтерпретації (дозволяє debug-payload без зміни schema).
 */
export const PushTestRequestSchema = z.object({
  title: z.string().min(1).max(200),
  body: z.string().min(1).max(2000),
  data: z.record(z.string().max(200), z.string().max(2000)).optional(),
  /**
   * Deep-link, що клієнт відкриє по тапу. Сервер прокине у `data.url` для
   * всіх трьох каналів; native/web handler читають з одного ключа.
   * URL-валідацію навмисно робимо мʼякою (`.url()` без `.startsWith`), щоб
   * поза-HTTPS кастом-схеми (`sergeant://finyk/tx/123`) теж проходили.
   */
  url: z.string().trim().min(1).max(2048).optional(),
  /**
   * Background/silent push. `true` → iOS `content-available=1` без banner,
   * Android/FCM data-only. Web-push гілка ігнорує (див. `PushPayload`).
   */
  silent: z.boolean().optional(),
});

/**
 * Уніфікований summary-результат `sendToUser`. `delivered` — скільки
 * пристроїв по кожній платформі отримали push; `cleaned` — скільки dead
 * tokens сервер soft-deleted у цьому ж виклику; `errors` — список
 * платформо-специфічних помилок (per-device, не per-виклик).
 */
export const PushSendPlatformSchema = z.enum(["ios", "android", "web"]);
export const PushSendErrorSchema = z.object({
  platform: PushSendPlatformSchema,
  reason: z.string(),
});
export const PushTestResponseSchema = z.object({
  delivered: z.object({
    ios: z.number().int().nonnegative(),
    android: z.number().int().nonnegative(),
    web: z.number().int().nonnegative(),
  }),
  cleaned: z.number().int().nonnegative(),
  errors: z.array(PushSendErrorSchema),
});

// `/api/push/send` (worker fan-out) повертає той самий summary, що й
// `/api/push/test`. OpenAPI registry віддає їх як окремі іменовані схеми
// `PushSendSummary` / `PushTestResponse`, тож тримаємо явний alias —
// рефактор може розщепити їх у майбутньому без зміни контракту.
export const PushSendSummarySchema = PushTestResponseSchema;

// ────────────────────── Pagination ──────────────────────
// Переused у будь-якому endpoint-і, що повертає список. Query-params завжди
// приходять рядками — `z.coerce.number()` конвертує "8" → 8 автоматично.
export const PaginationSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});

// ────────────────────── Food-search / barcode ──────────────────────
export const FoodSearchQuerySchema = z.object({
  q: z.string().trim().min(2).max(SEARCH_QUERY_MAX_LEN),
  // `limit` — скільки результатів повернути (1–20, default 8). Query-param
  // приходить рядком — coerce конвертує автоматично.
  limit: z.coerce.number().int().min(1).max(20).default(8),
});

export const BarcodeQuerySchema = z.object({
  // клієнт може присилати з пробілами/знаками — нормалізуємо у handler-і,
  // тут лише обмежуємо довжину й склад.
  barcode: z.string().trim().min(1, "Штрихкод не може бути порожнім").max(32),
});

// ────────────────────── Pantry category cache (фаза Б) ──────────────────────
//
// Спільний кеш рішень моделі про категорію товару комори. Спека
// `docs/work/specs/pantry-categorization-ai.md` § Фаза Б. У тілі запиту лише
// НАЗВИ (§7): ані користувача, ані чека, ані кількості.

/** Скільки назв клієнт може спитати одним запитом резолву. */
export const PANTRY_CATEGORY_RESOLVE_MAX_NAMES = 30;
/** Довша за це назва товару не їжа, а сміття (і не влізе в `name_norm`). */
export const PANTRY_CATEGORY_NAME_MAX_LEN = 120;
/** POST /api/nutrition/category-cache/resolve */
export const PantryCategoryResolveSchema = z.object({
  names: z
    .array(z.string().trim().min(1).max(PANTRY_CATEGORY_NAME_MAX_LEN))
    .min(1)
    .max(PANTRY_CATEGORY_RESOLVE_MAX_NAMES),
  /**
   * `true` для повторного опитування назв, що вже повернулись `pending`:
   * лічильник зустрічей не росте, бо це та сама зустріч (§3 спеки).
   */
  poll: z.boolean().optional(),
});

// ────────────────────── Mono webhook integration (Track A/B/C) ──────────────
//
// SSOT for the `/api/mono/*` HTTP contract per AGENTS.md Hard Rule #3.
// Server handlers in `apps/server/src/modules/mono/{connection,read,backfill}`
// derive their response shapes from these schemas, validate via `.parse()`
// before `res.json()`, and the api-client (`packages/api-client/src/endpoints/
// mono.ts`) re-exports `z.infer<>` so the three artefacts (server, client
// types, tests) cannot drift again silently.

export const MonoTransactionsQuerySchema = z.object({
  from: z.string().optional(),
  to: z.string().optional(),
  accountId: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: z.string().min(3).optional(),
});

/**
 * Lifecycle of the per-user `mono_connection` row. Webhook flips
 * `active`→`invalid` when Monobank rejects a delivery (e.g. token revoked);
 * UI then prompts the user to reconnect. `pending` exists for a short
 * window between `connect` and the first webhook delivery / accounts
 * upsert (currently unused — `connect` immediately sets `active`).
 */
export const MonoConnectionStatusSchema = z.enum([
  "pending",
  "active",
  "invalid",
  "disconnected",
]);
export type MonoConnectionStatus = z.infer<typeof MonoConnectionStatusSchema>;

/**
 * `transaction.source` — `'webhook'` for live deliveries from Monobank,
 * `'backfill'` for rows ingested by `POST /api/mono/backfill` (last 31d
 * statement window). Used by the upsert-conflict CASE so a webhook row
 * never gets its `received_at` overwritten by a later backfill.
 */
export const MonoTransactionSourceSchema = z.enum(["webhook", "backfill"]);
export type MonoTransactionSource = z.infer<typeof MonoTransactionSourceSchema>;

/** Official NBU rate: UAH per unit, and the date the rate is set for. */
const MonoFxRateSchema = z.object({
  uahPerUnit: z.number().positive(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

/**
 * Row from `GET /api/mono/accounts`. Mirrors the columns of `mono_account`
 * after `normalizeMonoAccount()` coerces `bigint`→`number` (Hard Rule #1)
 * and `Date`→ISO-8601 string. `lastSeenAt` is always present — DB column
 * is `NOT NULL` and the normalizer renders `null` to a string only via
 * `.toISOString()`, never null.
 */
export const MonoAccountDtoSchema = z.object({
  userId: z.string().min(1),
  monoAccountId: z.string().min(1),
  sendId: z.string().nullable(),
  type: z.string().nullable(),
  currencyCode: z.number().int(),
  cashbackType: z.string().nullable(),
  // Monobank can return up to 4 PANs per account (multi-card). Empty array
  // is the "no cards" encoding (e.g. FOP accounts).
  maskedPan: z.array(z.string()).max(8),
  iban: z.string().nullable(),
  // bigint columns coerced to number by `normalizeMonoAccount`; `null` when
  // Monobank hadn't reported a balance yet.
  balance: z.number().nullable(),
  creditLimit: z.number().nullable(),
  lastSeenAt: z.string().min(1),
  /**
   * Current NBU rate for a non-UAH account: the client values `balance` in
   * UAH with it (net worth). Absent for UAH accounts, for currencies that are
   * not converted, on older servers, and while no rate of the last week is
   * known; such an account stays out of net worth.
   */
  fxRate: MonoFxRateSchema.nullable().optional(),
});
export type MonoAccountDto = z.infer<typeof MonoAccountDtoSchema>;

/** Response of `GET /api/mono/accounts` — array of accounts, no envelope. */
export const MonoAccountsResponseSchema = z.array(MonoAccountDtoSchema);
export type MonoAccountsResponse = z.infer<typeof MonoAccountsResponseSchema>;

/**
 * Row from `GET /api/mono/jars`. Mirrors the columns of `mono_jar` after
 * `normalizeMonoJar()` coerces `bigint`→`number` (Hard Rule #1) and
 * `Date`→ISO-8601 string. Jars ("банки") are Monobank's named savings
 * sub-accounts — `goal` is the user-set target amount in the jar itself
 * (nullable when the user never set one in the Monobank app), used as the
 * default target when a Фінік goal links to this jar
 * (docs/work/specs/goal-progress-auto.md).
 */
export const MonoJarDtoSchema = z.object({
  userId: z.string().min(1),
  monoJarId: z.string().min(1),
  sendId: z.string().nullable(),
  title: z.string().nullable(),
  description: z.string().nullable(),
  currencyCode: z.number().int(),
  // bigint columns coerced to number by `normalizeMonoJar`; `null` when
  // Monobank hadn't reported a balance/goal yet.
  balance: z.number().nullable(),
  goal: z.number().nullable(),
  lastSeenAt: z.string().min(1),
  /** Current NBU rate for a non-UAH jar; same contract as on an account. */
  fxRate: MonoFxRateSchema.nullable().optional(),
});
export type MonoJarDto = z.infer<typeof MonoJarDtoSchema>;

/** Response of `GET /api/mono/jars` — array of jars, no envelope. */
export const MonoJarsResponseSchema = z.array(MonoJarDtoSchema);
export type MonoJarsResponse = z.infer<typeof MonoJarsResponseSchema>;

/**
 * Row from `GET /api/mono/transactions`. Mirrors the columns of
 * `mono_transaction` after `normalizeMonoTransaction()`. Bigint money
 * columns (`amount`, `operationAmount`, `cashbackAmount`,
 * `commissionRate`, `balance`) are coerced to `number`; `time` and
 * `receivedAt` are ISO-8601 strings.
 */
export const MonoTransactionDtoSchema = z.object({
  userId: z.string().min(1),
  monoAccountId: z.string().min(1),
  monoTxId: z.string().min(1),
  time: z.string().min(1),
  // Monobank denominates in the smallest currency unit (kopecks for UAH);
  // negative values are debits, positive are credits.
  amount: z.number(),
  operationAmount: z.number(),
  currencyCode: z.number().int(),
  // MCC / original-MCC / hold are missing for jar-to-jar internal transfers
  // and a few legacy rows; UI must handle null.
  mcc: z.number().int().nullable(),
  originalMcc: z.number().int().nullable(),
  hold: z.boolean().nullable(),
  description: z.string().nullable(),
  comment: z.string().nullable(),
  cashbackAmount: z.number().nullable(),
  commissionRate: z.number().nullable(),
  balance: z.number().nullable(),
  receiptId: z.string().nullable(),
  invoiceId: z.string().nullable(),
  counterEdrpou: z.string().nullable(),
  counterIban: z.string().nullable(),
  counterName: z.string().nullable(),
  /**
   * Server-resolved expense-category slug derived from `mcc` via the
   * `MCC_CATEGORIES` map in `@sergeant/finyk-domain/constants`. `null` when
   * the MCC is unknown / 0 / missing — UI then falls back to its own
   * client-side categorisation (description keywords, user override).
   */
  categorySlug: z.string().nullable(),
  /**
   * Sticky latch set by the (forthcoming) `PATCH /api/mono/transactions/:id/
   * category` endpoint and the data-migrations. Once `true`, subsequent
   * webhook deliveries (e.g. Monobank refunds with a different MCC) do not
   * silently undo the user's manual correction.
   */
  categoryOverridden: z.boolean(),
  source: MonoTransactionSourceSchema,
  receivedAt: z.string().min(1),
  /**
   * Currency of the ACCOUNT (`mono_account.currency_code`); `amount` is
   * denominated in it. Optional: absent on older servers. Spec
   * `docs/work/specs/finyk-fx-nbu.md`.
   */
  accountCurrencyCode: z.number().int().optional(),
  /**
   * UAH equivalent in kopecks for a non-UAH account: `operationAmount` when
   * the operation itself is in UAH, otherwise `amount` × the official NBU
   * rate on the Kyiv date of the operation. `null` for UAH accounts and
   * while the rate is not fetched yet (such rows stay out of totals).
   */
  amountUah: z.number().nullable().optional(),
  /** NBU rate used for `amountUah` (UAH per unit, date the rate is set for). */
  fxRate: MonoFxRateSchema.nullable().optional(),
});
export type MonoTransactionDto = z.infer<typeof MonoTransactionDtoSchema>;

/**
 * Cursor-paginated response from `GET /api/mono/transactions`. Server
 * returns up to `limit` items (default 50, max 200) ordered by
 * `(time DESC, monoTxId DESC)`; `nextCursor` is non-null when more rows
 * are available and is consumed by `fetchAllMonoTransactions`.
 *
 * `deletedIds` (опційне, надгробки): `monoTxId` операцій, soft-deleted
 * (скасований холд) у ключовому інтервалі ЦІЄЇ сторінки (див. `read.ts`
 * `loadDeletedIds`). Відсутнє поле = немає надгробків. Інтервали сторінок не
 * перетинаються, тож клієнт, що догорнув до `nextCursor = null`, збирає повний
 * набір. Клієнт видаляє ці id зі свого дзеркала. Старі клієнти поле ігнорують.
 */
export const MonoTransactionsPageSchema = z.object({
  data: z.array(MonoTransactionDtoSchema),
  nextCursor: z.string().nullable(),
  deletedIds: z.array(z.string()).optional(),
});
export type MonoTransactionsPage = z.infer<typeof MonoTransactionsPageSchema>;

/**
 * Response of `GET /api/mono/sync-state`. UI uses this to decide whether
 * to render the "Connect Monobank" form or the connected dashboard.
 * `webhookActive=true` means the row is `active` and Monobank has
 * confirmed registration (`webhook_registered_at != NULL`).
 */
export const MonoSyncStateSchema = z.object({
  status: MonoConnectionStatusSchema,
  webhookActive: z.boolean(),
  lastEventAt: z.string().nullable(),
  lastBackfillAt: z.string().nullable(),
  accountsCount: z.number().int().nonnegative(),
  /**
   * ISO-момент ПОТОЧНОГО підключення (`mono_connection.created_at`);
   * `null` = підключення немає. Повторний `connect` без відключення його не
   * зсуває (upsert не чіпає `created_at`), а `disconnect` видаляє рядок, тож
   * після відключення й нового підключення це момент нового підключення.
   * Опційне: сервер до 2026-11-18 поля не віддає (фронт їде раніше).
   */
  connectedAt: z.string().nullable().optional(),
  /**
   * Чи лишилась у БД збережена банківська історія (рахунки, банки або
   * операції `mono_*`), незалежно від того, чи підключення активне. Дозволяє
   * відрізнити «відключено, історія є» (`status: "disconnected"` +
   * `true`) від «відключено, історії немає» (`false`) і показати кнопку
   * видалення старої історії. Опційне: старий сервер поля не віддає, клієнт
   * тоді трактує його як невідоме.
   */
  hasStoredHistory: z.boolean().optional(),
});
export type MonoSyncState = z.infer<typeof MonoSyncStateSchema>;

/**
 * Response of `POST /api/mono/connect`. After token validation +
 * webhook registration with Monobank succeeded, the connection is
 * persisted as `active` and the response carries the count of accounts
 * upserted from `client-info` (used by UI to confirm "X accounts
 * connected").
 */
export const MonoConnectResponseSchema = z.object({
  status: z.literal("active"),
  accountsCount: z.number().int().nonnegative(),
});
export type MonoConnectResponse = z.infer<typeof MonoConnectResponseSchema>;

/**
 * Response of `POST /api/mono/disconnect`. Server best-efforts deregister
 * the webhook with Monobank, then deletes `mono_connection`. The `ok:
 * true` envelope mirrors the rest of the boolean-result write endpoints
 * in this codebase.
 */
export const MonoDisconnectResponseSchema = z.object({
  ok: z.literal(true),
});
export type MonoDisconnectResponse = z.infer<
  typeof MonoDisconnectResponseSchema
>;

/**
 * Response of `DELETE /api/mono/data`: явне видалення збереженої банківської
 * історії (рішення власника 2026-11-29: при відключенні людину питають,
 * лишити історію чи видалити). Усі лічильники це `number` (Hard Rule #1).
 * `accountsDeleted` рахує лише картки/рахунки, які людина бачила (без
 * заглушок під банки); `jarsDeleted` це рядки `mono_jar`. Помилки:
 * 409 `MONO_STILL_CONNECTED` (спершу `POST /api/mono/disconnect`).
 */
export const MonoDeleteDataResponseSchema = z.object({
  ok: z.literal(true),
  accountsDeleted: z.number().int().nonnegative(),
  transactionsDeleted: z.number().int().nonnegative(),
  jarsDeleted: z.number().int().nonnegative(),
});
export type MonoDeleteDataResponse = z.infer<
  typeof MonoDeleteDataResponseSchema
>;

/**
 * Response of `POST /api/mono/backfill`. The handler returns `started`
 * synchronously and runs the per-account 31-day statement pull in the
 * background; clients poll `sync-state.lastBackfillAt` to detect
 * completion.
 */
export const MonoBackfillResponseSchema = z.object({
  status: z.literal("started"),
  accountsCount: z.number().int().nonnegative(),
});
export type MonoBackfillResponse = z.infer<typeof MonoBackfillResponseSchema>;

/**
 * Response of `GET /api/mono/backfill-progress`. Reports the current state
 * of the per-user backfill job started by `POST /api/mono/backfill`.
 *
 * - `idle`: no backfill ever started (or the in-memory record was cleared
 *   by a server restart). Counters are zero, `startedAt`/`completedAt` are null.
 * - `running`: backfill is in flight. UI should poll while in this state.
 * - `completed`: last backfill finished successfully. `completedAt` is set
 *   and `accountsProcessed === accountsTotal`. UI may show a toast then drop
 *   the polling.
 * - `failed`: last backfill threw. `lastError` carries a short message.
 *
 * Numbers are coerced from internal counters via `Number()` per Hard Rule #1
 * even though they originate as JS numbers, to keep the contract explicit.
 */
export const MonoBackfillProgressSchema = z.object({
  status: z.enum(["idle", "running", "completed", "failed"]),
  startedAt: z.string().nullable(),
  completedAt: z.string().nullable(),
  accountsTotal: z.number().int().nonnegative(),
  accountsProcessed: z.number().int().nonnegative(),
  currentAccountId: z.string().nullable(),
  transactionsProcessed: z.number().int().nonnegative(),
  lastError: z.string().nullable(),
});
export type MonoBackfillProgress = z.infer<typeof MonoBackfillProgressSchema>;

// ────────────────────── Waitlist (Phase 0 monetization rails) ───────────────
// Простий sign-up для майбутнього Pro-тіру. Валідується тут, щоб і клієнт
// (через `@sergeant/api-client`) і сервер (через `validateBody`) мали одне
// джерело правди. Tier-и навмисно матчать `docs/work/specs/launch/business/01-monetization-and-pricing.md`.

export const WaitlistTierSchema = z.enum(["free", "plus", "pro", "unsure"]);
export type WaitlistTier = z.infer<typeof WaitlistTierSchema>;

export const WaitlistSourceSchema = z.enum([
  "pricing_page",
  "landing",
  "paywall",
  "settings",
  "onboarding",
]);
export type WaitlistSource = z.infer<typeof WaitlistSourceSchema>;

export const WaitlistSubmitSchema = z.object({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .email("Некоректна email-адреса")
    .max(254),
  tier_interest: WaitlistTierSchema.default("unsure"),
  source: WaitlistSourceSchema.default("pricing_page"),
  // ISO-639-1, два символи: "uk", "en". Опційний — UI може не знати.
  locale: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z]{2}$/, "locale має бути 2-літерний ISO-639-1")
    .optional(),
});
export type WaitlistSubmitPayload = z.infer<typeof WaitlistSubmitSchema>;

export const WaitlistSubmitResponseSchema = z.object({
  ok: z.literal(true),
  // `created` — true якщо це новий запис; false якщо email уже був у списку.
  // Дозволяє UI показати «ми памʼятаємо твій інтерес» замість «дякуємо що
  // підписався». Це СВІДОМО розкриває членство у вейтлисті (і нічого
  // більше — таблиця окрема від акаунтів); повний розбір інваріанта — у
  // doc-string `apps/server/src/routes/waitlist.ts`.
  created: z.boolean(),
});
export type WaitlistSubmitResponse = z.infer<
  typeof WaitlistSubmitResponseSchema
>;

// ────────────────────── In-app feedback ─────────────────────────────────────
// Головний багрепорт-канал закритої бети. Одне джерело правди для клієнта
// (`@sergeant/api-client`) і сервера (`parseBody`).
//
// Чому взагалі є серверний endpoint, якщо подія вже летить у PostHog:
// PostHog — аналітика (воронка opened → submitted), і її домен блокують
// розширення. Текст фідбеку мусить пережити блокувальник, офлайн і будь-який
// збій транспорту, тому джерело істини для нього — власна БД, а клієнт
// показує «надіслано» лише після 200. Розбір — feedback-loop.md § 2a.

export const FeedbackCategorySchema = z.enum(["idea", "bug", "other"]);
export type FeedbackCategory = z.infer<typeof FeedbackCategorySchema>;

/** Дзеркалить `MAX_MESSAGE_LENGTH` у `FeedbackDialog.tsx` і CHECK у міграції 093. */
export const FEEDBACK_MESSAGE_MAX_LENGTH = 2000;

export const FeedbackSubmitSchema = z.object({
  category: FeedbackCategorySchema,
  message: z.string().trim().min(1).max(FEEDBACK_MESSAGE_MAX_LENGTH),
  // Контекст сторінки — опційний: `buildPageContext()` повертає null поза DOM.
  // `page` уже пройшов `sanitizeUrl()` на клієнті, але сервер не довіряє
  // цьому й ріже довжину сам (trust boundary).
  page: z.string().trim().max(2048).optional(),
  viewport: z
    .string()
    .trim()
    .regex(/^\d{1,5}x\d{1,5}$/, "viewport має бути у форматі WxH")
    .optional(),
});
export type FeedbackSubmitPayload = z.infer<typeof FeedbackSubmitSchema>;

export const FeedbackSubmitResponseSchema = z.object({
  ok: z.literal(true),
  // `id` рядка у `feedback_entries`. BIGSERIAL у pg приїжджає рядком —
  // серіалізатор коерсить у number (Hard Rule #1). Віддаємо, щоб людина
  // могла назвати номер у Telegram, і щоб підтвердження було доказовим,
  // а не просто «ok: true».
  id: z.number().int().positive(),
});
export type FeedbackSubmitResponse = z.infer<
  typeof FeedbackSubmitResponseSchema
>;

// ────────────────────── Billing (Stripe checkout MVP) ──────────────────────
// SSOT for authenticated billing endpoints. The server validates request
// bodies with these schemas, and api-client parses responses from the same
// contract.

export const BillingPlanSchema = z.enum(["plus", "pro"]);
export type BillingPlan = z.infer<typeof BillingPlanSchema>;

// Web payment providers (Phase 7 UA billing) — те, що юзер може ОБРАТИ на
// checkout. `stripe` — dormant (пропонується лише за `STRIPE_ENABLED`);
// `liqpay` (ПриватБанк) + `plata` (monobank) — live UA.
export const BillingProviderIdSchema = z.enum(["stripe", "liqpay", "plata"]);
export type BillingProviderId = z.infer<typeof BillingProviderIdSchema>;

// Provider, що може бути ЗАПИСАНИЙ у subscriptions.provider — ширший за
// checkout-набір: включає `manual` (founder/comp-акаунти через
// /api/internal/billing/upgrade, DB DEFAULT з m056). Read-side (status)
// мусить серіалізувати такі рядки, тож окрема схема від checkout-enum.
export const BillingSubscriptionProviderSchema = z.enum([
  "stripe",
  "liqpay",
  "plata",
  "manual",
]);
export type BillingSubscriptionProvider = z.infer<
  typeof BillingSubscriptionProviderSchema
>;

export const BillingCheckoutRequestSchema = z.object({
  plan: BillingPlanSchema,
  // Optional для back-compat зі старими `{plan}`-only Stripe-викликами: коли
  // не передано, server бере перший enabled-provider для країни юзера.
  provider: BillingProviderIdSchema.optional(),
});
export type BillingCheckoutRequest = z.infer<
  typeof BillingCheckoutRequestSchema
>;

export const BillingCheckoutResponseSchema = z.object({
  ok: z.literal(true),
  mode: z.enum(["test", "live"]),
  sessionId: z.string().min(1),
  url: z.string().url(),
});
export type BillingCheckoutResponse = z.infer<
  typeof BillingCheckoutResponseSchema
>;

// `POST /api/billing/checkout` відхиляється ДО звернення до провайдера
// (аудит 2026-10-01, data-21), коли друга сторінка оплати дала б подвійне
// списання. Помилка йде стандартною формою `{error, code, requestId}`:
//   - `409 ALREADY_SUBSCRIBED` - у користувача вже є діючий платний
//     ентайтлмент (reverse trial / ручний грант не рахуються);
//   - `409 CHECKOUT_PENDING` - є непідтверджений Plata-checkout, молодший за
//     годину (час життя `pageUrl`): його ще можуть оплатити в іншій вкладці.
// Інші коди checkout-у: `400 PROVIDER_UNAVAILABLE`, `503 BILLING_UNAVAILABLE`.
export const BillingCheckoutConflictCodeSchema = z.enum([
  "ALREADY_SUBSCRIBED",
  "CHECKOUT_PENDING",
]);
export type BillingCheckoutConflictCode = z.infer<
  typeof BillingCheckoutConflictCodeSchema
>;

export const BillingSubscriptionSchema = z.object({
  id: z.number().int().positive().nullable(),
  provider: BillingSubscriptionProviderSchema.nullable(),
  plan: BillingPlanSchema.nullable(),
  status: z.string().nullable(),
  active: z.boolean(),
  currentPeriodEnd: z.string().nullable(),
  /**
   * Підписку скасовано, але доступ діє до `currentPeriodEnd` (колонка
   * `subscriptions.cancel_at_period_end`). Статус рядка при цьому лишається
   * `active`, тож без цього поля UI не відрізнив би «скасовано» від «діє»:
   * кнопка «Скасувати» не зникала, а «Наступне списання» брехало.
   *
   * `.default(false)`, а не просто `z.boolean()`: веб (Vercel) і сервер
   * (Coolify) деплояться окремо, тож у вікні між деплоями новий клієнт читає
   * відповідь старого сервера, який поля ще не віддає. «Поля нема» тут
   * означає рівно те саме, що `false`: старий сервер скасування не показував.
   */
  cancelAtPeriodEnd: z.boolean().default(false),
});
export type BillingSubscription = z.infer<typeof BillingSubscriptionSchema>;

/** Відповідь провайдера білінгу: лише рядок підписки, без знімка доступу. */
export const BillingSubscriptionStatusSchema = z.object({
  subscription: BillingSubscriptionSchema,
});
export type BillingSubscriptionStatus = z.infer<
  typeof BillingSubscriptionStatusSchema
>;

const BillingMeterSchema = z.object({
  used: z.number().int().nonnegative(),
  limit: z.number().int().nonnegative().nullable(),
  resetsAt: z.string(),
});
export type BillingMeter = z.infer<typeof BillingMeterSchema>;

// Знімок доступу (`docs/work/specs/access-tiers.md`). Сервер обчислює стан і
// лічильники сам, web нічого не виводить із `plan`: під час trial і grace два
// місця обчислення розійшлися б.
// ── Ручний Premium за запитом із пейволу (спека manual-premium-request.md) ──
// До запуску оплати людина з пейволу просить Premium, founder видає його
// кнопкою в Telegram на 30 днів.

/** Пейвол-поверхня; дзеркалить тип `PaywallSurface` з `billing/entitlements`. */
export const PaywallSurfaceSchema = z.enum([
  "ai_chat_limit",
  "csv_export",
  "unlimited_ai_photo",
  "week_plan",
  "finyk_vision",
  "chat_attachments",
]);
// Компіляційна звірка з `PaywallSurface`: новий пейвол без рядка тут не збереться.
type _PaywallSurfaceParity = [z.infer<typeof PaywallSurfaceSchema>] extends [
  PaywallSurface,
]
  ? [PaywallSurface] extends [z.infer<typeof PaywallSurfaceSchema>]
    ? true
    : never
  : never;
const _paywallSurfaceParity: _PaywallSurfaceParity = true;
void _paywallSurfaceParity;

/**
 * Стан запиту в знімку доступу. `available` = механізм відкритий (оплата не
 * увімкнена і Telegram-бот налаштований повністю), `requestedAt` = коли цей
 * акаунт уже попросив (один запит за весь час, П-26).
 */
export const BillingManualAccessSchema = z.object({
  available: z.boolean(),
  requestedAt: z.string().nullable(),
});
export type BillingManualAccess = z.infer<typeof BillingManualAccessSchema>;

/**
 * `POST /api/billing/manual-access`. `page`/`viewport` - контекст сторінки з
 * тими самими межами, що в `FeedbackSubmitSchema`: рядок пишеться в ту саму
 * таблицю `feedback_entries`.
 */
export const ManualAccessRequestSchema = z.object({
  surface: PaywallSurfaceSchema,
  page: z.string().trim().max(2048).optional(),
  viewport: z
    .string()
    .trim()
    .regex(/^\d{1,5}x\d{1,5}$/, "viewport має бути у форматі WxH")
    .optional(),
});
export type ManualAccessRequest = z.infer<typeof ManualAccessRequestSchema>;

export const ManualAccessResponseSchema = z.object({
  ok: z.literal(true),
  requestedAt: z.string(),
});
export type ManualAccessResponse = z.infer<typeof ManualAccessResponseSchema>;

// Значення `code` у 409 `POST /api/billing/manual-access`:
//   - `MANUAL_ACCESS_ALREADY_REQUESTED` - цей акаунт уже просив;
//   - `MANUAL_ACCESS_NOT_NEEDED` - стан доступу не `free`;
//   - `MANUAL_ACCESS_CLOSED` - оплату увімкнено або Telegram не налаштовано.
export const ManualAccessConflictCodeSchema = z.enum([
  "MANUAL_ACCESS_ALREADY_REQUESTED",
  "MANUAL_ACCESS_NOT_NEEDED",
  "MANUAL_ACCESS_CLOSED",
]);
export type ManualAccessConflictCode = z.infer<
  typeof ManualAccessConflictCodeSchema
>;

export const BillingAccessSchema = z.object({
  state: z.enum(["free", "trial", "pro", "grace"]),
  trialEndsAt: z.string().nullable(),
  graceEndsAt: z.string().nullable(),
  features: z.record(z.string(), z.boolean()),
  meters: z.object({
    aiActions: BillingMeterSchema,
    aiPhoto: BillingMeterSchema,
    finykVision: BillingMeterSchema,
    attachments: BillingMeterSchema,
  }),
  /**
   * `.optional()`: веб (Vercel) їде раніше за бекенд, і старий сервер поля
   * не віддає. Немає поля = кнопки «Попросити доступ» немає.
   */
  manualAccess: BillingManualAccessSchema.optional(),
});
export type BillingAccess = z.infer<typeof BillingAccessSchema>;

export const BillingStatusResponseSchema =
  BillingSubscriptionStatusSchema.extend({
    access: BillingAccessSchema,
  });
export type BillingStatusResponse = z.infer<typeof BillingStatusResponseSchema>;

// `POST /api/billing/portal` — створює manage-session і повертає
// короткоживучий redirect-URL. Stripe legacy → Customer Portal; LiqPay/Plata →
// same-origin `/settings?billing=manage`. Endpoint доступний для користувачів
// з active/trialing/past_due підпискою; інакше — `409 NO_BILLING_CUSTOMER`.
// Якщо billing не сконфігурований — `503 BILLING_UNAVAILABLE` (як у `/checkout`).
export const BillingPortalResponseSchema = z.object({
  ok: z.literal(true),
  url: z.string().url(),
});
export type BillingPortalResponse = z.infer<typeof BillingPortalResponseSchema>;

// `POST /api/billing/cancel` (Phase 7 UA billing) — власна кнопка «Скасувати
// Pro» замість Customer Portal (якого немає в LiqPay/Plata). Тіла запиту
// немає (діє над поточним юзером). Доступ лишається до кінця оплаченого
// періоду (`cancel_at_period_end`, у `/api/billing/status` це
// `subscription.cancelAtPeriodEnd`).
//
// `200 {ok:true}` означає, що скасування підтверджено провайдером АБО вже було
// заплановане раніше (повторний виклик ідемпотентний і провайдера не смикає).
// Помилки йдуть стандартною формою `{error, code}`:
//   - `409 NO_ACTIVE_SUBSCRIPTION` — жоден провайдер не має що скасовувати
//     (немає підписки, founder-байпас або `provider='manual'`);
//   - `502 PROVIDER_CANCEL_FAILED` — провайдер (LiqPay, Plata/monobank або
//     Stripe) відмовив, не відповів чи мережа впала: `cancel_at_period_end`
//     НЕ виставлено, підписка лишається активною, можна повторити.
export const BillingCancelResponseSchema = z.object({
  ok: z.literal(true),
});
export type BillingCancelResponse = z.infer<typeof BillingCancelResponseSchema>;

// `GET /api/billing/providers` — список payment-provider-ів, доступних
// поточному юзеру (для кнопок на /pricing). Список один для всіх, країну не
// враховуємо (sec-33): `liqpay` і `plata` кожен за своїм прапорцем, `stripe`
// лише за `STRIPE_ENABLED=true`. Порядок фіксований: LiqPay, Plata, Stripe.
export const BillingProvidersResponseSchema = z.object({
  providers: z.array(BillingProviderIdSchema),
});
export type BillingProvidersResponse = z.infer<
  typeof BillingProvidersResponseSchema
>;

// ────────────────────── Transcribe (Groq Whisper proxy) ─────────────────────
// `POST /api/transcribe` приймає сире audio-тіло (Content-Type: `audio/*`),
// query визначає мову/prompt. Schema тут — SSOT і для server-side
// `validateQuery`, і для `@sergeant/api-client` (типізує query + response).

const TRANSCRIBE_MAX_PROMPT_LENGTH = 1024;

/**
 * Модулі, з яких клієнт декларує голосовий запит (`?module=`).
 *
 * AI-NOTE: тег ДЕКЛАРАТИВНИЙ. Сервер не бачить, з якого екрана справді
 * пішов запит, тож клієнт може збрехати або не передати тег зовсім. Це
 * осмислений компроміс (рішення власника 2026-09-30): гейт згоди ловить
 * чесний клієнт і не ламає старі, а не захищає від зловмисника з власним
 * акаунтом (він і так може сам надиктувати що завгодно).
 */
export const TRANSCRIBE_MODULES = [
  "finyk",
  "fizruk",
  "nutrition",
  "routine",
  "hub",
] as const;
export type TranscribeModule = (typeof TRANSCRIBE_MODULES)[number];

/** Модулі, чий голос — дані про здоровʼя (GDPR Art. 9): потрібна `healthDataConsent`. */
export const TRANSCRIBE_HEALTH_MODULES: readonly string[] = [
  "nutrition",
  "fizruk",
];

export const TranscribeQuerySchema = z.object({
  language: z
    .string()
    .trim()
    .min(2)
    .max(8)
    .optional()
    .describe("ISO-код мови, напр. uk або en. Якщо порожньо — auto-detect."),
  prompt: z
    .string()
    .trim()
    .max(TRANSCRIBE_MAX_PROMPT_LENGTH)
    .optional()
    .describe("Доменна підказка (списки вправ, продуктів тощо)."),
  // Навмисно `string`, а не enum: невідомий тег має поводитись як відсутній
  // (відкрито), а не давати 400 старому/новішому клієнту.
  module: z
    .string()
    .trim()
    .max(32)
    .optional()
    .describe(
      "Модуль-виклик: nutrition | fizruk | finyk | routine | hub. Для nutrition/fizruk без згоди на дані про здоровʼя — 403 HEALTH_CONSENT_REQUIRED. Відсутній або невідомий — без гейту.",
    ),
});
export type TranscribeQuery = z.infer<typeof TranscribeQuerySchema>;

export const TranscribeResponseSchema = z.object({
  text: z.string(),
  durationSec: z.number().nonnegative(),
  model: z.string(),
});
export type TranscribeResponse = z.infer<typeof TranscribeResponseSchema>;

// ────────────────────── Speech (озвучка відповідей чату) ───────────────────
// `POST /api/speech`: текст відповіді чату → mp3 голосом ElevenLabs. Успішна
// відповідь бінарна (`audio/mpeg`), тому схеми відповіді немає.

/** Стеля моделей ElevenLabs Flash і Turbo на один запит (документація ElevenLabs). */
export const SPEECH_MAX_TEXT_LENGTH = 40_000;

/** Провайдери озвучки, яких уміє сервер (`apps/server/src/modules/speech`). */
export const SPEECH_PROVIDER_IDS = ["elevenlabs", "gemini", "soniox"] as const;
export type SpeechProviderId = (typeof SPEECH_PROVIDER_IDS)[number];

export const SpeechRequestSchema = z.object({
  text: z
    .string()
    .trim()
    .min(1)
    .max(SPEECH_MAX_TEXT_LENGTH)
    .describe("Текст для озвучки, уже без markdown-розмітки."),
  provider: z
    .enum(SPEECH_PROVIDER_IDS)
    .optional()
    .describe(
      "Тимчасово, на час порівняння провайдерів: хто озвучує. Без поля сервер бере типового (`SPEECH_PROVIDER`).",
    ),
});
export type SpeechRequest = z.infer<typeof SpeechRequestSchema>;

// ────────────────────── Web Vitals ingestion ────────────────────────────────
// `POST /api/metrics/web-vitals` — анонімний beacon-endpoint, приймає батч
// Core Web Vitals замірів. Server завжди відповідає 204 No Content.

export const WebVitalsMetricNameSchema = z.enum([
  "LCP",
  "INP",
  "FCP",
  "TTFB",
  "CLS",
]);
export type WebVitalsMetricName = z.infer<typeof WebVitalsMetricNameSchema>;

export const WebVitalsMetricRatingSchema = z.enum([
  "good",
  "needs-improvement",
  "poor",
]);
export type WebVitalsMetricRating = z.infer<typeof WebVitalsMetricRatingSchema>;

// CLS — безрозмірний (0..1+, 0.25 = "poor"). Таймінги (LCP/INP/FCP/TTFB) —
// мс, upper-bound 120_000 (2 хв — будь-що більше це зламаний клієнтський
// таймер). Окремий upper-bound для CLS не дає анонімному endpoint-у інфлейтити
// `web_vitals_cls_sum`, що зробило б `avg = _sum / _count` беззмістовним.
//
// Розбито на дискримінований union по `name` замість `.refine()` так, щоб межі
// `value` для CLS (≤10) і таймінгів (≤120_000) переживали серіалізацію в
// OpenAPI: кастомні `.refine()`-предикати у `docs/api/openapi.json` не
// потрапляють, і генерований контракт мовчки втрачав би верхні межі.
const WebVitalsClsMetricSchema = z.object({
  name: z.literal("CLS"),
  value: z.number().finite().min(0).max(10),
  rating: WebVitalsMetricRatingSchema,
});

const WebVitalsTimingMetricSchema = z.object({
  name: z.enum(["LCP", "INP", "FCP", "TTFB"]),
  value: z.number().finite().min(0).max(120_000),
  rating: WebVitalsMetricRatingSchema,
});

export const WebVitalsMetricSchema = z.discriminatedUnion("name", [
  WebVitalsClsMetricSchema,
  WebVitalsTimingMetricSchema,
]);
export type WebVitalsMetric = z.infer<typeof WebVitalsMetricSchema>;

export const WebVitalsPayloadSchema = z.object({
  metrics: z.array(WebVitalsMetricSchema).min(1).max(10),
});
export type WebVitalsPayload = z.infer<typeof WebVitalsPayloadSchema>;

// ────────────────────── /api/auth/get-session ──────────────────────
/**
 * Wire shape of Better Auth's `GET /api/auth/get-session`. Mounted by
 * `apps/server/src/routes/auth.ts` via `toNodeHandler(auth)`; the upstream
 * type lives at `node_modules/@better-auth/core/dist/db/schema/session.d.mts`
 * (`sessionSchema`) but is private to better-auth — we mirror only the fields
 * the Sergeant clients actually depend on plus the small set required to
 * keep `H3 — session fingerprint drift detection`
 * (`apps/server/src/auth/sessionFingerprint.ts`) honest.
 *
 * The endpoint returns `null` (no active session) or a `{ user, session }`
 * envelope. JSON serialisation flattens Better Auth's internal `Date` fields
 * into ISO-8601 strings — we lock that here so any future schema change
 * (e.g. moving `expiresAt` to a numeric epoch) fails the contract test
 * before it hits the web/mobile clients.
 *
 * Closes audit `docs/audits/2026-05-13-security-observability-roast.md` § S7
 * (carry-over from `2026-05-03-web-deep-dive/04-security-observability-testing-devx.md` §7.4).
 */
export const AuthSessionUserSchema = z.object({
  id: z.string().min(1),
  email: z.string().email().nullable(),
  name: z.string().nullable(),
  image: z.string().nullable(),
  emailVerified: z.boolean(),
  createdAt: z.string().datetime({ offset: true }).nullable(),
});
export type AuthSessionUser = z.infer<typeof AuthSessionUserSchema>;

/**
 * Mirror of Better Auth's `sessionSchema`. `ipAddress` is *truncated to /24
 * IPv4 prefix or /48 IPv6 prefix* by the `session.create.before` hook in
 * `apps/server/src/auth.ts` (Hardening H3) — the wire format still carries a
 * `string | null`, so the schema keeps the same shape and the fixture pins
 * the truncated representation.
 *
 * `token` is the rotating opaque cookie/bearer token; never logged, never
 * surfaced to the UI, but present in the wire response — leaving it
 * un-validated would let a regression that drops it slip past contract CI.
 */
export const AuthSessionSessionSchema = z.object({
  id: z.string().min(1),
  userId: z.string().min(1),
  token: z.string().min(1),
  expiresAt: z.string().datetime({ offset: true }),
  createdAt: z.string().datetime({ offset: true }),
  updatedAt: z.string().datetime({ offset: true }),
  ipAddress: z.string().nullable().optional(),
  userAgent: z.string().nullable().optional(),
});
export type AuthSessionSession = z.infer<typeof AuthSessionSessionSchema>;

/** Active envelope returned by `/api/auth/get-session` when authenticated. */
export const AuthSessionActiveSchema = z.object({
  user: AuthSessionUserSchema,
  session: AuthSessionSessionSchema,
});
export type AuthSessionActive = z.infer<typeof AuthSessionActiveSchema>;

/**
 * Better Auth's `/api/auth/get-session` emits `null` when there's no active
 * session (HTTP 200 with body `null`). Modelling both arms in one schema
 * means the api-client / consumer test can `safeParse()` the body without
 * branching on status code.
 */
export const AuthSessionResponseSchema = z.union([
  z.null(),
  AuthSessionActiveSchema,
]);
export type AuthSessionResponse = z.infer<typeof AuthSessionResponseSchema>;

// ────────────────────── /api/csp-report (request body) ──────────────────────
/**
 * Wire shape of `POST /api/csp-report` request bodies.
 *
 * Browsers POST in two formats — see the producer module documentation at
 * `apps/server/src/modules/observability/csp-report.ts` for the full
 * rationale. Both wire formats are loosely typed by spec (every field is
 * effectively optional and `unknown`-shaped) so the schema only locks the
 * envelope — the inner `body` is `z.record()` to mirror the producer's
 * actual permissiveness. A *stricter* inner schema would reject legitimate
 * browser variants (Firefox, older Safari, Chromium reports-API drafts)
 * that all need to keep working through this sink.
 *
 * Audit reference: `docs/work/specs/security-hardening/C2-frontend-csp.md`.
 */
export const CspViolationDetailsSchema = z.record(z.string(), z.unknown());
export type CspViolationDetails = z.infer<typeof CspViolationDetailsSchema>;

/**
 * Legacy `application/csp-report` envelope (Firefox + Chromium pre-Reporting-API).
 */
export const CspReportLegacyEnvelopeSchema = z
  .object({
    "csp-report": CspViolationDetailsSchema,
  })
  .strict();
export type CspReportLegacyEnvelope = z.infer<
  typeof CspReportLegacyEnvelopeSchema
>;

/**
 * Modern Reporting-API entry inside an `application/reports+json` array.
 * `type` is `"csp-violation"` per the W3C Reporting spec; we also accept
 * the older `"csp"` value some Chromium builds emitted during the draft.
 */
export const CspReportingApiEntrySchema = z.object({
  type: z.string(),
  body: CspViolationDetailsSchema.optional(),
  url: z.string().optional(),
  age: z.number().optional(),
  user_agent: z.string().optional(),
});
export type CspReportingApiEntry = z.infer<typeof CspReportingApiEntrySchema>;

/** Modern Reporting-API top-level payload. */
export const CspReportingApiArraySchema = z
  .array(CspReportingApiEntrySchema)
  .min(1);
export type CspReportingApiArray = z.infer<typeof CspReportingApiArraySchema>;

/**
 * Union of every wire shape the handler accepts. The "bare" arm is the
 * Safari quirk where the browser drops the `csp-report` envelope and posts
 * the violation fields at the top level (`{"violated-directive": "..."}`
 * with no outer key). The handler treats it as a violation iff one of the
 * directive keys is present.
 */
export const CspReportBareSchema = CspViolationDetailsSchema.refine(
  (body) =>
    "violated-directive" in body ||
    "violatedDirective" in body ||
    "effective-directive" in body ||
    "effectiveDirective" in body,
  { message: "bare CSP report must carry a directive field" },
);
export type CspReportBare = z.infer<typeof CspReportBareSchema>;

export const CspReportBodySchema = z.union([
  CspReportLegacyEnvelopeSchema,
  CspReportingApiArraySchema,
  CspReportBareSchema,
]);
export type CspReportBody = z.infer<typeof CspReportBodySchema>;

export { z };
