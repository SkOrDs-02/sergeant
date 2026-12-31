import { z } from "zod";
import type { ZodOpenApiPathsObject } from "zod-openapi";

import { namedSchemas } from "./registry";

/**
 * Каталог public-API endpoint-ів Sergeant.
 *
 * Single source of truth для `docs/api/openapi.json`. Mapping витягнуто
 * статично зі списку `validateBody(...)` викликів у
 * `apps/server/src/modules/**` + `routes/*.ts`-роутингу. Якщо додаєш новий
 * route — реєструй його тут і у server-route файлі одночасно. CI-freshness
 * gate (`.github/workflows/openapi-freshness.yml`) падає, якщо
 * `docs/api/openapi.json` не співпадає з результатом генератора.
 *
 * Auth-стратегії:
 *   - `cookieAuth` — better-auth session cookie (web).
 *   - `bearerAuth` — better-auth bearer token (mobile, Expo).
 */

const cookieOrBearer: Array<Record<string, string[]>> = [
  { cookieAuth: [] },
  { bearerAuth: [] },
];

/** Стандартна 400-відповідь для validateBody. */
const validationError = {
  description: "Bad request — payload не пройшов zod-валідацію.",
  content: {
    "application/json": { schema: namedSchemas.ApiError },
  },
} as const;

const unauthorized = {
  description: "Unauthorized — потрібна активна сесія.",
  content: {
    "application/json": { schema: namedSchemas.ApiError },
  },
} as const;

const tooManyRequests = {
  description: "Too many requests — rate-limit перевищено.",
  content: {
    "application/json": { schema: namedSchemas.ApiError },
  },
} as const;

/**
 * 502 AI_BAD_OUTPUT: модель відповіла не-JSON, обірвано чи порожньо (AI-
 * ендпоінти Харчування). Спільний конверт `ApiError`; квота повертається, але
 * не більше 3 разів на добу на користувача (решта 5xx повертаються завжди).
 */
const aiBadOutput = {
  description:
    "Bad gateway — `code: AI_BAD_OUTPUT`: модель віддала не-JSON, обірваний або порожній результат. Квота повертається (не більше 3 разів на добу на користувача).",
  content: {
    "application/json": { schema: namedSchemas.ApiError },
  },
} as const;

/**
 * Більшість endpoint-ів повертають довільний JSON (поки що response-схеми
 * є лише на частині — Phase 2). Документуємо як `200 OK` з `object` shape.
 */
const okEmpty = {
  description: "OK",
  content: {
    "application/json": {
      schema: z.object({}).loose(),
    },
  },
} as const;

export const paths: ZodOpenApiPathsObject = {
  // ────────────────────── /api/me ──────────────────────
  "/api/me": {
    get: {
      summary: "Поточний публічний профіль користувача",
      tags: ["auth"],
      security: cookieOrBearer,
      responses: {
        "200": {
          description: "User profile",
          content: {
            "application/json": { schema: namedSchemas.MeResponse },
          },
        },
        "401": unauthorized,
      },
    },
    delete: {
      summary: "Попросити видалити акаунт (30-денне вікно на скасування)",
      description:
        "НЕ видаляє одразу: позначає акаунт, гасить сесії на всіх пристроях і скасовує підписку. Незворотне видалення виконує добивач через 30 днів; до того дня працює POST /api/me/restore. Повторний виклик ідемпотентний і не зсуває дату.",
      tags: ["auth"],
      security: cookieOrBearer,
      requestBody: {
        required: false,
        content: {
          "application/json": { schema: namedSchemas.MeDeleteBody },
        },
      },
      responses: {
        "200": {
          description:
            "Прохання прийняте; `scheduledPurgeAt` — дата видалення.",
          content: {
            "application/json": { schema: namedSchemas.MeDeleteResponse },
          },
        },
        "400": validationError,
        "401": unauthorized,
      },
    },
  },

  // ────────────────────── /api/me/deletion-status ──────────────────────
  // Проходить повз гейт вікна: інакше екран-блокер не мав би чим
  // намалювати себе.
  "/api/me/deletion-status": {
    get: {
      summary: "Стан вікна на скасування видалення",
      tags: ["auth"],
      security: cookieOrBearer,
      responses: {
        "200": {
          description: "Стан акаунта; `pending: false` — активний.",
          content: {
            "application/json": {
              schema: namedSchemas.MeDeletionStatusResponse,
            },
          },
        },
        "401": unauthorized,
      },
    },
  },

  // ────────────────────── /api/me/restore ──────────────────────
  "/api/me/restore": {
    post: {
      summary: "Скасувати прохання видалити акаунт",
      description:
        "Знімає позначку, поки вікно не закрилось. Підписку не повертає: її скасовано в день прохання, і потрібне нове оформлення.",
      tags: ["auth"],
      security: cookieOrBearer,
      responses: {
        "200": {
          description: "Прохання скасоване, акаунт знову активний.",
          content: {
            "application/json": { schema: namedSchemas.MeRestoreResponse },
          },
        },
        "401": unauthorized,
        "404": {
          description: "Активного прохання видалити акаунт немає.",
        },
      },
    },
  },

  // ────────────────────── /api/avatar (ux-14) ──────────────────────
  // Байти аватара живуть у Postgres (`user_avatars`, migration 160), без
  // S3/CDN. `user.image` = короткий відносний URL на GET нижче.
  "/api/avatar": {
    put: {
      summary: "Завантажити аватар (сирі байти image/webp | png | jpeg)",
      description:
        "Body — сире зображення, не JSON; ліміт 50 КБ, magic bytes мусять збігатися із `Content-Type`. " +
        "Upsert по користувачу; після успіху `user.image` = `/api/avatar/<userId>?v=<epoch>`.",
      tags: ["auth"],
      security: cookieOrBearer,
      requestBody: {
        required: true,
        content: {
          "image/webp": { schema: { type: "string", format: "binary" } },
          "image/png": { schema: { type: "string", format: "binary" } },
          "image/jpeg": { schema: { type: "string", format: "binary" } },
        },
      },
      responses: {
        "200": {
          description: "Аватар збережено.",
          content: {
            "application/json": { schema: namedSchemas.AvatarPutResponse },
          },
        },
        "400": validationError,
        "401": unauthorized,
        "413": {
          description: "Payload завеликий (>50 КБ).",
          content: { "application/json": { schema: namedSchemas.ApiError } },
        },
        "415": {
          description:
            "Непідтримуваний Content-Type або байти не збігаються з ним.",
          content: { "application/json": { schema: namedSchemas.ApiError } },
        },
        "429": {
          description: "Перевищено ліміт завантажень.",
          content: { "application/json": { schema: namedSchemas.ApiError } },
        },
      },
    },
    delete: {
      summary: "Видалити аватар",
      tags: ["auth"],
      security: cookieOrBearer,
      responses: {
        "200": {
          description: "Аватар прибрано (або його й не було).",
          content: {
            "application/json": { schema: namedSchemas.AvatarDeleteResponse },
          },
        },
        "401": unauthorized,
      },
    },
  },
  "/api/avatar/{userId}": {
    get: {
      summary: "Байти аватара власника сесії",
      description:
        "Лише власник (сесія): чужий `userId` або відсутній аватар - 404. " +
        "Відповідь `image/*` з `Cache-Control: private, max-age=31536000, immutable` " +
        "(версія в `?v=`), `X-Content-Type-Options: nosniff`.",
      tags: ["auth"],
      security: cookieOrBearer,
      requestParams: {
        path: z.object({ userId: z.string() }),
        query: z.object({ v: z.string().optional() }),
      },
      responses: {
        "200": {
          description: "Байти зображення.",
          content: {
            "image/webp": { schema: { type: "string", format: "binary" } },
            "image/png": { schema: { type: "string", format: "binary" } },
            "image/jpeg": { schema: { type: "string", format: "binary" } },
          },
        },
        "401": unauthorized,
        "404": { description: "Аватара немає (або він не твій)." },
      },
    },
  },

  // ────────────────────── /api/me/profile ──────────────────────
  // Write-through сховище профілю/біометрії (migration 115) — НЕ oplog-sync.
  "/api/me/profile": {
    get: {
      summary: "Профіль/біометрія користувача (write-through блоб)",
      tags: ["auth"],
      security: cookieOrBearer,
      responses: {
        "200": {
          description:
            "Profile blob; { profile: {}, updatedAt: null } коли рядка ще немає.",
          content: {
            "application/json": { schema: namedSchemas.UserProfileResponse },
          },
        },
        "401": unauthorized,
      },
    },
    put: {
      summary: "Перезаписати профіль/біометрію (upsert по user_id)",
      tags: ["auth"],
      security: cookieOrBearer,
      requestBody: {
        // OpenAPI 3 defaults `requestBody.required` to `false` when omitted
        // — misleading here since `UserProfilePutBodySchema` requires a
        // `profile` field with no default; a client generated straight off
        // the spec could omit the body entirely and only find out it's
        // mandatory from the 400 (CodeRabbit PR #627 review).
        required: true,
        content: {
          "application/json": { schema: namedSchemas.UserProfilePutBody },
        },
      },
      responses: {
        "200": {
          description: "Оновлений profile blob.",
          content: {
            "application/json": { schema: namedSchemas.UserProfileResponse },
          },
        },
        "400": validationError,
        "401": unauthorized,
      },
    },
  },

  // ────────────────────── /api/me/export ──────────────────────
  "/api/me/export": {
    get: {
      summary: "Експорт усіх даних користувача (GDPR)",
      description:
        "Свіжа сесія (`requireFreshSession`), ліміт 5/год на людину; один активний експорт на акаунт.",
      tags: ["auth"],
      security: cookieOrBearer,
      responses: {
        "200": {
          description: "Повний зріз даних користувача.",
          content: {
            "application/json": { schema: namedSchemas.MeExportResponse },
          },
        },
        "401": unauthorized,
        "409": {
          description: "`export_in_flight` — попередній експорт ще готується.",
          content: { "application/json": { schema: namedSchemas.ApiError } },
        },
        "429": {
          description: "Перевищено ліміт експортів.",
          content: { "application/json": { schema: namedSchemas.ApiError } },
        },
      },
    },
  },

  // ────────────────────── /api/me/preferences ──────────────────────
  "/api/me/preferences": {
    get: {
      summary: "Налаштування користувача",
      tags: ["auth"],
      security: cookieOrBearer,
      responses: {
        "200": {
          description: "Поточні налаштування (з дефолтами).",
          content: {
            "application/json": { schema: namedSchemas.UserPreferences },
          },
        },
        "401": unauthorized,
      },
    },
    patch: {
      summary: "Часткове оновлення налаштувань користувача",
      tags: ["auth"],
      security: cookieOrBearer,
      requestBody: {
        required: true,
        content: {
          "application/json": { schema: namedSchemas.UserPreferencesPatch },
        },
      },
      responses: {
        "200": {
          description: "Оновлені налаштування.",
          content: {
            "application/json": { schema: namedSchemas.UserPreferences },
          },
        },
        "400": validationError,
        "401": unauthorized,
      },
    },
  },

  // ────────────────────── /api/status ──────────────────────
  // Публічний, без автентифікації; завжди 200 (HTTP-статус відв'язаний від
  // `body.status`). Shape — TS-інтерфейс `StatusResponse` у `http/status.ts`,
  // спільної Zod-схеми немає, тож описано тут inline.
  "/api/status": {
    get: {
      summary: "Публічний статус компонентів (status page)",
      tags: ["ops"],
      responses: {
        "200": {
          description: "Зведений статус; завжди 200, навіть при `down`.",
          content: {
            "application/json": {
              schema: z.object({
                status: z.enum(["operational", "degraded", "down"]),
                timestamp: z.string(),
                components: z.array(
                  z.object({
                    id: z.enum(["server", "database", "n8n"]),
                    label: z.string(),
                    status: z.enum(["operational", "degraded", "down"]),
                  }),
                ),
                lastIncident: z
                  .object({
                    at: z.string(),
                    component: z.enum(["server", "database", "n8n"]),
                  })
                  .nullable(),
              }),
            },
          },
        },
      },
    },
  },

  // ────────────────────── /api/sync/audit ──────────────────────
  "/api/sync/audit": {
    get: {
      summary: "Аудит-лог sync (self або admin-перегляд)",
      description:
        "Query: `user_id`, `before_id`, `limit`, `op_type`, `outcome`, `module`. Чужий `user_id` — лише для admin (інакше 403). `id` у рядках — number (BIGSERIAL, Hard Rule #1).",
      tags: ["sync"],
      security: cookieOrBearer,
      responses: {
        "200": {
          description: "Сторінка рядків аудиту + keyset-курсор.",
          content: {
            "application/json": {
              schema: z.object({
                ok: z.literal(true),
                userId: z.string(),
                isAdminView: z.boolean(),
                rows: z.array(
                  z.object({
                    id: z.number().int(),
                    userId: z.string(),
                    opType: z.string(),
                    module: z.string(),
                    outcome: z.string(),
                    conflict: z.boolean(),
                    payloadSizeBytes: z.number().nullable(),
                    durationMs: z.number().nullable(),
                    createdAt: z.string(),
                  }),
                ),
                nextBeforeId: z.number().int().nullable(),
              }),
            },
          },
        },
        "400": validationError,
        "401": unauthorized,
        "403": {
          description: "Не admin запитав чужий `user_id`.",
          content: { "application/json": { schema: namedSchemas.ApiError } },
        },
      },
    },
  },

  // ────────────────────── /api/v2/sync/* ──────────────────────
  // Per-row op-log sync (заміна v1). Заголовок `x-origin-device-id`
  // (опційно) виключає власні op-и клієнта з pull/stream.
  "/api/v2/sync/push": {
    post: {
      summary: "Надіслати пачку op-ів (insert/update/delete)",
      tags: ["sync"],
      security: cookieOrBearer,
      requestBody: {
        required: true,
        content: {
          "application/json": { schema: namedSchemas.SyncV2PushRequest },
        },
      },
      responses: {
        "200": {
          description:
            "Результат по кожному op-у (`applied` / `duplicate` / `rejected` / `retry` + `reason`; `retry` - транзієнтна помилка БД, оп не в журналі, повтори його; `client_ts` на `applied` - записана обрізана мітка). `last_op_id` — number; `server_now` — годинник сервера для виміру clock skew.",
          content: {
            "application/json": {
              schema: z.object({
                accepted: z.number().int(),
                last_op_id: z.number().int(),
                results: z.array(
                  z.object({
                    idempotency_key: z.string(),
                    status: z.enum([
                      "applied",
                      "duplicate",
                      "rejected",
                      "retry",
                    ]),
                    reason: z.string().optional(),
                    client_ts: z.string().optional().meta({
                      description:
                        "Лише на `applied`: мітка, яку сервер записав, якщо вона відрізняється від надісланого `client_ts` (годинник пристрою обрізано до `server_now`). Клієнт переписує на неї локальний `updated_at` рядка.",
                    }),
                  }),
                ),
                server_now: z.string(),
              }),
            },
          },
        },
        "400": validationError,
        "401": unauthorized,
      },
    },
  },
  "/api/v2/sync/pull": {
    get: {
      summary: "Отримати op-и інших пристроїв (cursor по id)",
      tags: ["sync"],
      security: cookieOrBearer,
      requestParams: { query: namedSchemas.SyncV2PullQuery },
      responses: {
        "200": {
          description:
            "Op-и з `id > since`; `next_cursor` = null лише коли більше нічого немає (сторінку, обрізану байтовим бюджетом, теж продовжуй). `held_back: true` на останній сторінці: вотермарк видимості притримав рядки, початковий pull ще не завершено.",
          content: {
            "application/json": {
              schema: z.object({
                ops: z.array(
                  z.object({
                    id: z.number().int(),
                    table: z.string(),
                    op: z.string(),
                    row: z.record(z.string(), z.unknown()),
                    client_ts: z.string(),
                    server_ts: z.string(),
                    origin_device_id: z.string().nullable(),
                  }),
                ),
                next_cursor: z.number().int().nullable(),
                held_back: z.boolean().optional(),
              }),
            },
          },
        },
        "400": validationError,
        "401": unauthorized,
        "410": {
          description:
            "Курсор `since` нижчий за нижню межу журналу (`code: sync_cursor_expired`, `details: [{ floor_id }]`, ADR-0105): оп-и до межі видалено retention-ом, візьми `GET /api/v2/sync/snapshot` і продовж pull з `as_of_op_id`.",
          content: { "application/json": { schema: namedSchemas.ApiError } },
        },
      },
    },
  },
  "/api/v2/sync/snapshot": {
    get: {
      summary: "Знімок поточного стану sync-таблиць (bootstrap після 410)",
      description:
        "Поточні рядки користувача з модульних sync-таблиць як pull-оп-и `op: insert` (`row` у формі колонок, tombstone-и з `deleted_at` включно), сторінками за байтовим бюджетом pull (`SYNC_V2_PULL_MAX_BYTES`) і `limit`. `as_of_op_id` знімається на першій сторінці в REPEATABLE READ транзакції разом із рядками і повертається на кожній; після останньої сторінки (`next_cursor: null`) клієнт ставить курсор pull на `as_of_op_id`. Маршрут закритий прапорцем `SYNC_SNAPSHOT_ENABLED` (дефолт вимкнено → 404). ADR-0105 §3.",
      tags: ["sync"],
      security: cookieOrBearer,
      requestParams: { query: namedSchemas.SyncV2SnapshotQuery },
      responses: {
        "200": {
          description:
            "Сторінка знімка; `next_cursor` - непрозорий рядок або null (кінець).",
          content: {
            "application/json": {
              schema: z.object({
                ops: z.array(
                  z.object({
                    id: z.number().int(),
                    table: z.string(),
                    op: z.literal("insert"),
                    row: z.record(z.string(), z.unknown()),
                    client_ts: z.string(),
                    server_ts: z.string(),
                    origin_device_id: z.null(),
                  }),
                ),
                as_of_op_id: z.number().int(),
                next_cursor: z.string().nullable(),
              }),
            },
          },
        },
        "400": validationError,
        "401": unauthorized,
        "404": {
          description:
            "Знімок вимкнено (`SYNC_SNAPSHOT_ENABLED=false`, дефолт); віддається і без сесії.",
        },
      },
    },
  },
  "/api/v2/sync/stream": {
    get: {
      summary: "SSE-стрім op-ів (hello / op / caught_up / heartbeat)",
      description:
        "`text/event-stream`. Курсор — `?since=` або `Last-Event-ID` (останній перемагає). Backlog обмежений replay-лімітом: після `caught_up.truncated` клієнт перепідключається з новим `since`. Маршрут закритий серверним прапорцем `SYNC_V2_STREAM_ENABLED` (дефолт вимкнено → 404). Коли ввімкнено: сервер перевіряє сесію на кожному heartbeat і закриває стрім без неї, зʼєднання живе не довше 15 хв, одночасних стрімів на юзера не більше 3 (новий витісняє найстаріший); перед серверним закриттям летить `event: closed` із `reason` (`max_age` / `session_revoked` / `session_check_failed` / `evicted` / `backpressure`); `backpressure` - клієнт не читає потік (у сокеті понад 1 МБ непереданих байтів або `write()` без `drain` до наступної події), стрім закрито, клієнт перепідключається з `Last-Event-ID`.",
      tags: ["sync"],
      security: cookieOrBearer,
      requestParams: { query: namedSchemas.SyncV2PullQuery },
      responses: {
        "200": {
          description: "Потік SSE-подій.",
          content: { "text/event-stream": { schema: { type: "string" } } },
        },
        "400": validationError,
        "401": unauthorized,
        "404": {
          description:
            "Стрім вимкнено (`SYNC_V2_STREAM_ENABLED=false`, дефолт); віддається і без сесії.",
        },
      },
    },
  },
  "/api/v2/sync/state-hash": {
    get: {
      summary: "Хеш стану sync-таблиці користувача (ADR-0106)",
      description:
        "Хеш `(pk, updated_at_ms, deleted_at_ms)` рядків однієї таблиці Фізрука/Рутини поточного користувача, порахований спільним канонізатором `computeStateHash` (`@sergeant/shared`), плюс 16 кошиків за першим півбайтом SHA-256 від `pk`. `as_of_op_id` (max id застосованого оп-у) знято в тій самій REPEATABLE READ транзакції. Маршрут закритий прапорцем `SYNC_STATE_HASH_ENABLED` (дефолт вимкнено → 404, віддається і без сесії); rate-limit 6/хв на користувача.",
      tags: ["sync"],
      security: cookieOrBearer,
      requestParams: {
        query: z.object({
          table: z.string().meta({
            description: "Таблиця з allowlist `SYNC_STATE_HASH_TABLE_PKS`.",
          }),
        }),
      },
      responses: {
        "200": {
          description:
            "Хеш стану таблиці; `as_of_op_id` — number (0, якщо оп-ів немає); `buckets` — рівно 16, за зростанням `bucket`.",
          content: {
            "application/json": {
              schema: z.object({
                table: z.string(),
                as_of_op_id: z.number().int(),
                total: z.object({
                  hash: z.string(),
                  count: z.number().int(),
                }),
                buckets: z.array(
                  z.object({
                    bucket: z.number().int(),
                    hash: z.string(),
                    count: z.number().int(),
                  }),
                ),
              }),
            },
          },
        },
        "400": {
          description:
            "Таблиця поза allowlist (`code: STATE_HASH_TABLE_NOT_ALLOWED`).",
          content: { "application/json": { schema: namedSchemas.ApiError } },
        },
        "401": unauthorized,
        "404": {
          description:
            "Ендпоінт вимкнено (`SYNC_STATE_HASH_ENABLED=false`, дефолт); віддається і без сесії.",
        },
        "429": {
          description: "Перевищено ліміт 6 запитів на хвилину на користувача.",
          content: { "application/json": { schema: namedSchemas.ApiError } },
        },
      },
    },
  },

  // ────────────────────── /api/chat ──────────────────────
  "/api/chat": {
    post: {
      summary: "Anthropic-чат: streaming SSE або JSON",
      tags: ["chat"],
      security: cookieOrBearer,
      requestBody: {
        content: {
          "application/json": { schema: namedSchemas.ChatRequest },
        },
      },
      responses: {
        "200": {
          description:
            "Без `stream`: перший хід — `ChatFirstTurnResponse`, тур синтезу — `{ text }`. Зі `stream: true`: `text/event-stream`, кожен рядок `data:` несе `ChatStreamFrame` (перший хід: `t` / `tool` / `final` / `err`; синтез: `t` / `err`), кінець — `data: [DONE]`.",
          content: {
            "application/json": {
              schema: namedSchemas.ChatFirstTurnResponse,
            },
            "text/event-stream": {
              schema: namedSchemas.ChatStreamFrame,
            },
          },
        },
        "400": validationError,
        "401": unauthorized,
      },
    },
  },
  "/api/chat/usage": {
    get: {
      summary: "Денний Free-tier ліміт AI-чату (PR-42 chat counter)",
      tags: ["chat"],
      security: cookieOrBearer,
      responses: {
        "200": {
          description:
            "Плюс/Pro → limit/remaining=null (unlimited); Free → поточний денний рахунок.",
          content: {
            "application/json": { schema: namedSchemas.ChatUsageResponse },
          },
        },
        "401": unauthorized,
      },
    },
  },

  "/api/chat/attachments/recognize": {
    post: {
      summary: "Розпізнати вкладення чату — записи-чернетки БЕЗ запису в БД",
      description:
        "Потрібна згода на дані про здоровʼя. Квота Free списується після " +
        "розпізнавання по 1 з відра кожного знайденого типу; запис із " +
        "вичерпаним відром приходить зі `status: quota_exceeded` і `data: null`.",
      tags: ["chat"],
      security: cookieOrBearer,
      requestBody: {
        required: true,
        content: {
          "application/json": {
            schema: namedSchemas.AttachmentRecognizeRequest,
          },
        },
      },
      responses: {
        "200": {
          description: "Записи пачки.",
          content: {
            "application/json": {
              schema: namedSchemas.AttachmentRecognizeResponse,
            },
          },
        },
        "400": validationError,
        "401": unauthorized,
        "403": {
          description: "HEALTH_CONSENT_REQUIRED.",
          content: { "application/json": { schema: namedSchemas.ApiError } },
        },
        "413": {
          description:
            "TOO_LARGE (з `fileIndex`) | BATCH_TOO_LARGE — НЕ канонічний ApiError envelope.",
          content: { "application/json": { schema: namedSchemas.ApiError } },
        },
        "415": {
          description:
            "INVALID_BASE64 | TRUNCATED | MAGIC_MISMATCH (з `fileIndex`) — НЕ канонічний ApiError envelope.",
          content: { "application/json": { schema: namedSchemas.ApiError } },
        },
        "429": {
          description:
            "AI_ATTACHMENTS_QUOTA (вичерпані всі три тижневі відра Free) | AI_ATTACHMENTS_DAILY_QUOTA (Pro, 60/добу).",
          content: { "application/json": { schema: namedSchemas.ApiError } },
        },
        "502": {
          description: "AI_BAD_OUTPUT або збій моделі; квота не списується.",
          content: { "application/json": { schema: namedSchemas.ApiError } },
        },
        "503": {
          description:
            "ATTACHMENTS_DISABLED (вимикач) | ATTACHMENTS_VISION_UNAVAILABLE | AI_QUOTA_DB_DOWN.",
          content: { "application/json": { schema: namedSchemas.ApiError } },
        },
      },
    },
  },

  "/api/chat/attachments/table": {
    post: {
      summary:
        "Таблиця тренувань із чату: сітка й мапа колонок БЕЗ запису в БД",
      description:
        "Потрібна згода на дані про здоровʼя. Експорт Strong мапиться за " +
        "шапкою без моделі й без квоти; іншу таблицю мапить модель за шапкою " +
        "й першими 10 рядками і списує 1 з відра `week:attachments`.",
      tags: ["chat"],
      security: cookieOrBearer,
      requestBody: {
        required: true,
        content: {
          "application/json": {
            schema: namedSchemas.AttachmentTableRequest,
          },
        },
      },
      responses: {
        "200": {
          description: "Шапка, рядки й мапа колонок.",
          content: {
            "application/json": {
              schema: namedSchemas.AttachmentTableResponse,
            },
          },
        },
        "400": {
          description: "Невалідне тіло | TABLE_EMPTY | TABLE_UNREADABLE.",
          content: { "application/json": { schema: namedSchemas.ApiError } },
        },
        "401": unauthorized,
        "403": {
          description: "HEALTH_CONSENT_REQUIRED.",
          content: { "application/json": { schema: namedSchemas.ApiError } },
        },
        "413": {
          description: "TOO_LARGE | TABLE_TOO_MANY_ROWS.",
          content: { "application/json": { schema: namedSchemas.ApiError } },
        },
        "415": {
          description: "INVALID_BASE64 | TABLE_UNREADABLE | TABLE_LEGACY_XLS.",
          content: { "application/json": { schema: namedSchemas.ApiError } },
        },
        "422": {
          description:
            "TABLE_NOT_WORKOUTS: модель не знайшла журналу тренувань.",
          content: { "application/json": { schema: namedSchemas.ApiError } },
        },
        "429": {
          description:
            "AI_ATTACHMENTS_QUOTA | AI_ATTACHMENTS_DAILY_QUOTA (лише для таблиць через модель).",
          content: { "application/json": { schema: namedSchemas.ApiError } },
        },
        "502": {
          description: "AI_BAD_OUTPUT або збій моделі.",
          content: { "application/json": { schema: namedSchemas.ApiError } },
        },
        "503": {
          description:
            "ATTACHMENTS_DISABLED | ATTACHMENTS_VISION_UNAVAILABLE | AI_QUOTA_DB_DOWN.",
          content: { "application/json": { schema: namedSchemas.ApiError } },
        },
      },
    },
  },

  // ────────────────────── /api/ai-memory/* ──────────────────────
  "/api/ai-memory": {
    delete: {
      summary: "Очистити серверну памʼять AI поточного користувача.",
      tags: ["ai-memory"],
      security: cookieOrBearer,
      responses: {
        "200": {
          description: "Памʼять очищено.",
          content: {
            "application/json": {
              schema: namedSchemas.AiMemoryClearResponse,
            },
          },
        },
        "401": unauthorized,
      },
    },
  },
  "/api/ai-memory/list": {
    get: {
      summary: "Список збережених фактів AI-памʼяті поточного користувача.",
      tags: ["ai-memory"],
      security: cookieOrBearer,
      parameters: [
        {
          name: "limit",
          in: "query",
          required: false,
          schema: { type: "integer", minimum: 1, maximum: 100, default: 20 },
          description: "Розмір сторінки.",
        },
        {
          name: "cursor",
          in: "query",
          required: false,
          schema: { type: "integer", minimum: 1 },
          description:
            "Keyset-курсор: `nextCursor` попередньої сторінки (повертає рядки з меншим id).",
        },
      ],
      responses: {
        "200": {
          description: "Сторінка фактів (масив може бути порожнім).",
          content: {
            "application/json": {
              schema: namedSchemas.AiMemoryListResponse,
            },
          },
        },
        "400": validationError,
        "401": unauthorized,
      },
    },
  },
  "/api/ai-memory/{id}": {
    delete: {
      summary: "Видалити один факт AI-памʼяті. Назавжди, без відновлення.",
      tags: ["ai-memory"],
      security: cookieOrBearer,
      parameters: [
        {
          name: "id",
          in: "path",
          required: true,
          schema: { type: "integer", minimum: 1 },
          description: "`ai_memories.id` з відповіді `/api/ai-memory/list`.",
        },
      ],
      responses: {
        "200": {
          description:
            "Ідемпотентний успіх. `deleted:false` — рядка вже не було.",
          content: {
            "application/json": {
              schema: namedSchemas.AiMemoryDeleteResponse,
            },
          },
        },
        "400": validationError,
        "401": unauthorized,
      },
    },
  },
  "/api/ai-memory/recall": {
    post: {
      summary:
        "Semantic-пошук у ai_memories за query (Voyage embed → pgvector ANN).",
      tags: ["ai-memory"],
      security: cookieOrBearer,
      requestBody: {
        content: {
          "application/json": {
            schema: namedSchemas.RecallMemoryRequest,
          },
        },
      },
      responses: {
        "200": {
          description: "Recall hits (масив може бути порожнім).",
          content: {
            "application/json": {
              schema: namedSchemas.RecallMemoryResponse,
            },
          },
        },
        "400": validationError,
        "401": unauthorized,
        "503": {
          description:
            "AI memory вимкнено (`AI_MEMORY_ENABLED=false`) або провайдер ембеддингів недоступний.",
          content: {
            "application/json": { schema: namedSchemas.ApiError },
          },
        },
      },
    },
  },

  // ────────────────────── /api/coach/* ──────────────────────
  "/api/coach/memory": {
    get: {
      summary: "Зчитати збережений coach memory blob",
      tags: ["coach"],
      security: cookieOrBearer,
      responses: { "200": okEmpty, "401": unauthorized },
    },
    post: {
      summary: "Записати coach memory (weekly digest snapshot)",
      tags: ["coach"],
      security: cookieOrBearer,
      requestBody: {
        content: {
          "application/json": { schema: namedSchemas.CoachMemoryPost },
        },
      },
      responses: {
        "200": okEmpty,
        "400": validationError,
        "401": unauthorized,
      },
    },
  },
  "/api/coach/insight": {
    post: {
      summary:
        "Згенерувати coach insight (Anthropic) на основі snapshot + memory",
      tags: ["coach"],
      security: cookieOrBearer,
      requestBody: {
        content: {
          "application/json": { schema: namedSchemas.CoachInsight },
        },
      },
      responses: {
        "200": okEmpty,
        "400": validationError,
        "401": unauthorized,
      },
    },
  },

  // ────────────────────── /api/weekly-digest ──────────────────────
  "/api/weekly-digest": {
    post: {
      summary: "Згенерувати тижневий digest по агрегатах модулів",
      tags: ["digest"],
      security: cookieOrBearer,
      requestBody: {
        content: {
          "application/json": { schema: namedSchemas.WeeklyDigest },
        },
      },
      responses: {
        "200": okEmpty,
        "400": validationError,
        "401": unauthorized,
      },
    },
  },

  // ────────────────────── /api/nutrition/* ──────────────────────
  "/api/nutrition/analyze-photo": {
    post: {
      summary: "Аналіз фото страви: КБЖВ + ingredient-список",
      tags: ["nutrition"],
      security: cookieOrBearer,
      requestBody: {
        content: {
          "application/json": { schema: namedSchemas.AnalyzePhoto },
        },
      },
      responses: {
        "200": okEmpty,
        "400": validationError,
        "401": unauthorized,
        "502": aiBadOutput,
      },
    },
  },
  "/api/nutrition/analyze-label": {
    post: {
      summary:
        "Прочитати таблицю харчової цінності з фото етикетки (Free 10 на тиждень)",
      tags: ["nutrition"],
      security: cookieOrBearer,
      requestBody: {
        content: {
          "application/json": { schema: namedSchemas.AnalyzePhoto },
        },
      },
      responses: {
        "200": {
          description: "Значення на 100 г або `isLabel: false`.",
          content: {
            "application/json": { schema: namedSchemas.AnalyzeLabelResponse },
          },
        },
        "400": validationError,
        "401": unauthorized,
        "429": tooManyRequests,
        "502": aiBadOutput,
      },
    },
  },
  "/api/nutrition/contributions/{barcode}": {
    put: {
      summary: "Поділитися продуктом зі штрихкодом у спільній базі",
      tags: ["nutrition"],
      security: cookieOrBearer,
      requestParams: { path: z.object({ barcode: z.string() }) },
      requestBody: {
        required: true,
        content: {
          "application/json": {
            schema: namedSchemas.ProductContributionInput,
          },
        },
      },
      responses: {
        "200": {
          description: "Внесок збережено й видно всім.",
          content: {
            "application/json": {
              schema: namedSchemas.ProductContributionSaved,
            },
          },
        },
        "400": validationError,
        "401": unauthorized,
        "422": {
          description:
            "Автоперевірка не пройдена: немає жодного макроса (`CONTRIBUTION_NO_MACROS`) або калорії не сходяться з макросами (`CONTRIBUTION_ATWATER`).",
        },
      },
    },
    delete: {
      summary: "Відкликати свій внесок",
      tags: ["nutrition"],
      security: cookieOrBearer,
      requestParams: { path: z.object({ barcode: z.string() }) },
      responses: {
        "200": okEmpty,
        "400": validationError,
        "401": unauthorized,
      },
    },
  },
  "/api/nutrition/contributions/{barcode}/report": {
    post: {
      summary: "Поскаржитись на дані продукту зі спільної бази",
      tags: ["nutrition"],
      security: cookieOrBearer,
      requestParams: { path: z.object({ barcode: z.string() }) },
      responses: {
        "200": {
          description: "Скаргу записано.",
          content: {
            "application/json": {
              schema: namedSchemas.ProductContributionReported,
            },
          },
        },
        "400": validationError,
        "401": unauthorized,
        "404": {
          description: "Для коду немає продукту зі спільної бази.",
        },
      },
    },
  },
  "/api/nutrition/refine-photo": {
    post: {
      summary: "Уточнити аналіз фото (Q&A + portion override)",
      tags: ["nutrition"],
      security: cookieOrBearer,
      requestBody: {
        content: {
          "application/json": { schema: namedSchemas.RefinePhoto },
        },
      },
      responses: {
        "200": okEmpty,
        "400": validationError,
        "401": unauthorized,
        "502": aiBadOutput,
      },
    },
  },
  "/api/nutrition/photo-feedback": {
    post: {
      summary: "Записати збережену версію страви для датасету фото",
      tags: ["nutrition"],
      security: cookieOrBearer,
      requestBody: {
        content: {
          "application/json": { schema: namedSchemas.PhotoFeedback },
        },
      },
      responses: {
        "200": okEmpty,
        "400": validationError,
        "401": unauthorized,
      },
    },
  },
  "/api/nutrition/parse-pantry": {
    post: {
      summary: "Розпарсити вільнорядковий список комори у структурний",
      tags: ["nutrition"],
      security: cookieOrBearer,
      requestBody: {
        content: {
          "application/json": { schema: namedSchemas.ParsePantry },
        },
      },
      responses: {
        "200": okEmpty,
        "400": validationError,
        "401": unauthorized,
        "502": aiBadOutput,
      },
    },
  },
  "/api/nutrition/category-cache/resolve": {
    post: {
      summary:
        "Спитати спільний кеш категорій про назви товарів комори (без списання AI-квоти)",
      tags: ["nutrition"],
      security: cookieOrBearer,
      requestBody: {
        required: true,
        content: {
          "application/json": { schema: namedSchemas.PantryCategoryResolve },
        },
      },
      responses: {
        "200": {
          description:
            "Рішення кешу в порядку запиту; `pending` означає, що модель ще питаємо у фоні.",
          content: {
            "application/json": {
              schema: namedSchemas.PantryCategoryResolveResponse,
            },
          },
        },
        "400": validationError,
        "401": unauthorized,
      },
    },
  },
  "/api/nutrition/recommend-recipes": {
    post: {
      summary: "Рекомендувати рецепти за коморою + preferences",
      tags: ["nutrition"],
      security: cookieOrBearer,
      requestBody: {
        content: {
          "application/json": { schema: namedSchemas.RecommendRecipes },
        },
      },
      responses: {
        "200": okEmpty,
        "400": validationError,
        "401": unauthorized,
        "502": aiBadOutput,
      },
    },
  },
  "/api/nutrition/day-plan": {
    post: {
      summary: "Згенерувати/перегенерувати план прийомів їжі на день",
      tags: ["nutrition"],
      security: cookieOrBearer,
      requestBody: {
        content: { "application/json": { schema: namedSchemas.DayPlan } },
      },
      responses: {
        "200": okEmpty,
        "400": validationError,
        "401": unauthorized,
        "502": aiBadOutput,
      },
    },
  },
  "/api/nutrition/week-plan": {
    post: {
      summary: "Згенерувати тижневий план меню",
      tags: ["nutrition"],
      security: cookieOrBearer,
      requestBody: {
        content: { "application/json": { schema: namedSchemas.WeekPlan } },
      },
      responses: {
        "200": okEmpty,
        "400": validationError,
        "401": unauthorized,
        "502": aiBadOutput,
      },
    },
  },
  "/api/nutrition/shopping-list": {
    post: {
      summary: "Зібрати shopping-list з рецептів + week-plan",
      tags: ["nutrition"],
      security: cookieOrBearer,
      requestBody: {
        content: {
          "application/json": { schema: namedSchemas.ShoppingList },
        },
      },
      responses: {
        "200": okEmpty,
        "400": validationError,
        "401": unauthorized,
        "502": aiBadOutput,
      },
    },
  },
  "/api/nutrition/backup-upload": {
    post: {
      summary: "Завантажити зашифрований backup nutrition-blob",
      tags: ["nutrition"],
      security: cookieOrBearer,
      requestBody: {
        content: {
          "application/json": { schema: namedSchemas.BackupUpload },
        },
      },
      responses: {
        "200": okEmpty,
        "400": validationError,
        "401": unauthorized,
      },
    },
  },
  "/api/nutrition/backup-download": {
    post: {
      summary: "Отримати останній зашифрований backup nutrition-blob",
      description:
        "Роут під `requireSession()` — потрібна активна сесія або " +
        "Bearer-токен. Storage key bind-иться до `req.user.id` через " +
        "HMAC-SHA256(`NUTRITION_BACKUP_KEY_SECRET`, `userId|x-token`), " +
        "тому `x-token` лише namespace-ить кілька бекапів одного юзера " +
        "(наприклад, по пристроях) і НЕ використовується для авторизації. " +
        "Повертає 404, якщо для пари (userId, x-token) бекапів ще немає.",
      tags: ["nutrition"],
      security: cookieOrBearer,
      requestParams: {
        // `x-token` формує namespace для бекап-файлу в межах одного юзера
        // (див. `apps/server/src/lib/backupKey.ts:safeBackupKeyFromToken`).
        // Без цього хедера в контракті generated-клієнти і люди-читачі не можуть
        // виявити який вхід потрібен для отримання бекапу.
        header: z.object({
          "x-token": z
            .string()
            .min(1)
            .describe(
              "Опаковий namespace-токен для розрізнення кількох бекапів " +
                "одного юзера (наприклад, per device).",
            ),
        }),
      },
      responses: {
        "200": okEmpty,
        "401": unauthorized,
        "404": {
          description: "Backup для наданого x-token не знайдено.",
          content: {
            "application/json": { schema: namedSchemas.ApiError },
          },
        },
      },
    },
  },

  // ────────────────────── /api/sync/* (v1 sunset) ──────────────────────
  // Removed in PR #076 (storage-roadmap Stage 13). The legacy v1 endpoints
  // `/api/sync/{push,pull,pull-all,push-all}` return 410 Gone since
  // 2026-05-06 (T₀ in ADR-0047) — advertising them in the OpenAPI spec
  // misled api-client codegen + dashboards. Final route + middleware
  // removal is tracked in Initiative 0003 Phase 7.

  // ────────────────────── /api/push/* ──────────────────────
  "/api/push/vapid-public": {
    get: {
      summary: "Публічний VAPID-ключ для web-push subscribe",
      tags: ["push"],
      responses: { "200": okEmpty },
    },
  },
  "/api/push/register": {
    post: {
      summary: "Зареєструвати push-пристрій (web/ios/android)",
      tags: ["push"],
      security: cookieOrBearer,
      requestBody: {
        content: {
          "application/json": { schema: namedSchemas.PushRegister },
        },
      },
      responses: {
        "200": okEmpty,
        "400": validationError,
        "401": unauthorized,
      },
    },
  },
  "/api/push/unregister": {
    post: {
      summary: "Зняти push-пристрій",
      tags: ["push"],
      security: cookieOrBearer,
      requestBody: {
        content: {
          "application/json": { schema: namedSchemas.PushUnregister },
        },
      },
      responses: {
        "200": okEmpty,
        "400": validationError,
        "401": unauthorized,
      },
    },
  },
  "/api/push/send": {
    post: {
      summary: "Internal-only fan-out push (worker → cron job)",
      tags: ["push"],
      requestBody: {
        content: { "application/json": { schema: namedSchemas.PushSend } },
      },
      responses: {
        "200": {
          description: "Send summary",
          content: {
            "application/json": { schema: namedSchemas.PushSendSummary },
          },
        },
        "400": validationError,
      },
    },
  },
  "/api/push/test": {
    post: {
      summary: "Надіслати тестовий push поточному користувачеві",
      tags: ["push"],
      security: cookieOrBearer,
      requestBody: {
        content: {
          "application/json": { schema: namedSchemas.PushTestRequest },
        },
      },
      responses: {
        "200": {
          description: "Send summary",
          content: {
            "application/json": { schema: namedSchemas.PushTestResponse },
          },
        },
        "400": validationError,
        "401": unauthorized,
      },
    },
  },

  // ────────────────────── Bank proxies ──────────────────────
  // Monobank moved to a server-side webhook flow in roadmap-A —
  // `/api/mono/connect`, `/api/mono/transactions` etc. live in their own
  // OpenAPI section below. The legacy `/api/mono` token-passthrough proxy was
  // removed when the polling pipeline was retired.
  // Креденшели ПриватБанку живуть зашифрованими в `privat_connection` і
  // резолвляться за сесією. Раніше вони приходили в заголовках
  // `X-Privat-Id`/`X-Privat-Token`, через що клієнт мусив тримати
  // merchant-токен у браузері, а проксі був анонімним — спека
  // `docs/work/specs/beta-security-readiness.md` (F1/F3).
  "/api/privat": {
    get: {
      summary: "PrivatBank API proxy (credentials resolved from session)",
      tags: ["banks"],
      security: cookieOrBearer,
      requestParams: { query: namedSchemas.PrivatQuery },
      responses: {
        "200": okEmpty,
        "400": validationError,
        "401": unauthorized,
      },
    },
  },
  "/api/privat/connect": {
    post: {
      summary: "Store PrivatBank merchant credentials (validated upstream)",
      tags: ["banks"],
      security: cookieOrBearer,
      requestBody: {
        content: {
          "application/json": {
            schema: z.object({
              merchantId: z.string().describe("Merchant ID з Приват24 Бізнес."),
              token: z
                .string()
                .describe(
                  "Merchant-токен. Передається рівно один раз; на сервері зберігається під AES-256-GCM і клієнту вже не повертається.",
                ),
            }),
          },
        },
      },
      responses: {
        "200": okEmpty,
        "400": validationError,
        "401": unauthorized,
      },
    },
  },
  "/api/privat/disconnect": {
    post: {
      summary: "Delete stored PrivatBank credentials",
      tags: ["banks"],
      security: cookieOrBearer,
      responses: { "200": okEmpty, "401": unauthorized },
    },
  },
  "/api/privat/status": {
    get: {
      summary: "PrivatBank connection status (never returns the token)",
      tags: ["banks"],
      security: cookieOrBearer,
      responses: { "200": okEmpty, "401": unauthorized },
    },
  },

  // ────────────────────── Mono webhook integration ──────────────────────
  // C1 — `docs/security/hardening/C1-mono-webhook-secret-in-url.md`.
  // Path-based маршрут — це транспорт, який реально вміє Monobank
  // (`/personal/webhook` приймає лише `webHookUrl`). Header-based маршрут —
  // defense-in-depth для майбутнього edge-proxy; Monobank його не шле.
  "/api/mono/webhook": {
    get: {
      summary:
        "Mono webhook URL validation (GET/HEAD) — Monobank чекає строго 200; без секрету, без побічних ефектів",
      tags: ["mono"],
      responses: { "200": okEmpty },
    },
    post: {
      summary: "Mono webhook (X-Mono-Webhook-Secret header — edge-proxy only)",
      tags: ["mono"],
      requestParams: {
        header: z.object({
          "x-mono-webhook-secret": z
            .string()
            .describe(
              "Per-user webhook secret у header-і. Використовується лише коли edge-proxy перекладає path-secret у header; Monobank сам шле через path-маршрут. Не потрапляє в access-логи.",
            ),
        }),
      },
      responses: { "200": okEmpty, "429": tooManyRequests },
    },
  },
  "/api/mono/webhook/{secret}": {
    get: {
      summary:
        "Mono webhook URL validation (GET/HEAD): завжди 200, секрет НЕ перевіряється й не читається (він ще не збережений на момент реєстрації)",
      tags: ["mono"],
      requestParams: {
        path: z.object({ secret: z.string() }),
      },
      responses: { "200": okEmpty },
    },
    post: {
      summary:
        "Mono webhook (per-user secret у URL — транспорт Monobank; secret редагується в логах + ротується 90d, C1)",
      tags: ["mono"],
      requestParams: {
        path: z.object({ secret: z.string() }),
      },
      responses: { "200": okEmpty, "429": tooManyRequests },
    },
  },
  "/api/mono/connect": {
    post: {
      summary: "Підключити Mono-token та зареєструвати webhook",
      tags: ["mono"],
      security: cookieOrBearer,
      responses: {
        "200": {
          description: "Mono integration активовано.",
          content: {
            "application/json": { schema: namedSchemas.MonoConnectResponse },
          },
        },
        "401": unauthorized,
        "409": {
          description:
            "`MONO_HISTORY_FROM_OTHER_CLIENT`: на акаунті лишилась історія іншого " +
            "підключення Monobank (рахунки нового токена не перетинаються зі " +
            "збереженими). Нічого не записано й вебхук не зареєстровано; " +
            "видали історію (DELETE /api/mono/data) або підключи той самий банк.",
          content: { "application/json": { schema: namedSchemas.ApiError } },
        },
        "429": tooManyRequests,
      },
    },
  },
  "/api/mono/disconnect": {
    post: {
      summary: "Відключити Mono-token + забути webhook secret",
      tags: ["mono"],
      security: cookieOrBearer,
      responses: {
        "200": {
          description: "Mono integration вимкнено.",
          content: {
            "application/json": { schema: namedSchemas.MonoDisconnectResponse },
          },
        },
        "401": unauthorized,
        "429": tooManyRequests,
      },
    },
  },
  "/api/mono/data": {
    delete: {
      summary:
        "Видалити збережену банківську історію Mono (рахунки, операції, банки)",
      description:
        "Явна дія людини (рішення власника 2026-11-29): лише коли підключення " +
        "вже відключено. Ручні витрати, чеки й клієнтські оверлеї не чіпає.",
      tags: ["mono"],
      security: cookieOrBearer,
      responses: {
        "200": {
          description: "Історію видалено; лічильники видалених рядків.",
          content: {
            "application/json": { schema: namedSchemas.MonoDeleteDataResponse },
          },
        },
        "401": unauthorized,
        "409": {
          description:
            "`MONO_STILL_CONNECTED`: підключення ще є, спершу POST /api/mono/disconnect.",
          content: { "application/json": { schema: namedSchemas.ApiError } },
        },
        "429": tooManyRequests,
      },
    },
  },
  "/api/mono/sync-state": {
    get: {
      summary: "Статус Mono-інтеграції + лічильники webhook events",
      tags: ["mono"],
      security: cookieOrBearer,
      responses: {
        "200": {
          description: "Поточний стан синхронізації.",
          content: {
            "application/json": { schema: namedSchemas.MonoSyncState },
          },
        },
        "401": unauthorized,
        "429": tooManyRequests,
      },
    },
  },
  "/api/mono/accounts": {
    get: {
      summary: "Список Mono-рахунків поточного користувача",
      tags: ["mono"],
      security: cookieOrBearer,
      responses: {
        "200": {
          description: "Нормалізовані рядки `mono_accounts`.",
          content: {
            "application/json": { schema: namedSchemas.MonoAccountsResponse },
          },
        },
        "401": unauthorized,
        "429": tooManyRequests,
      },
    },
  },
  "/api/mono/jars": {
    get: {
      summary: "Список Mono-банок (jars) поточного користувача",
      tags: ["mono"],
      security: cookieOrBearer,
      responses: {
        "200": {
          description: "Нормалізовані рядки `mono_jar` (bigint → number).",
          content: {
            "application/json": { schema: namedSchemas.MonoJarsResponse },
          },
        },
        "401": unauthorized,
        "429": tooManyRequests,
      },
    },
  },
  "/api/mono/transactions": {
    get: {
      summary: "Cursor-paginated історія Mono-транзакцій",
      tags: ["mono"],
      security: cookieOrBearer,
      requestParams: { query: namedSchemas.MonoTransactionsQuery },
      responses: {
        "200": {
          description: "Сторінка транзакцій + nextCursor.",
          content: {
            "application/json": { schema: namedSchemas.MonoTransactionsPage },
          },
        },
        "400": validationError,
        "401": unauthorized,
        "429": tooManyRequests,
      },
    },
  },
  "/api/mono/backfill": {
    post: {
      summary: "Бекфіл історії транзакцій у Mono integration",
      tags: ["mono"],
      security: cookieOrBearer,
      responses: {
        "200": {
          description:
            "Бекфіл запущено синхронно — виконується в фоновому режимі.",
          content: {
            "application/json": { schema: namedSchemas.MonoBackfillResponse },
          },
        },
        "401": unauthorized,
        "429": tooManyRequests,
      },
    },
  },
  "/api/mono/backfill-progress": {
    get: {
      summary: "Поточний стан per-user backfill job-а (для UI індикатора)",
      tags: ["mono"],
      security: cookieOrBearer,
      responses: {
        "200": {
          description:
            "Snapshot поточного стану backfill-у (idle/running/completed/failed).",
          content: {
            "application/json": { schema: namedSchemas.MonoBackfillProgress },
          },
        },
        "401": unauthorized,
        "429": tooManyRequests,
      },
    },
  },

  // ────────────────────── Чек-скан v1 (/api/finyk/receipts/*) ───────────────
  // Спека: `docs/work/specs/receipt-scan.md` § API-контракт.
  // 413/415 на `/analyze` — НЕ канонічний `ApiError`-envelope (жодного
  // `error`/`message`/`requestId`) — сервер віддає
  // `{code, detail, declared_mime?, detected_mime?}` напряму з
  // `validateImageBase64()` (`apps/server/src/lib/imageMagic.ts`), без
  // `.parse()` проти shared-схеми. Документуємо як `ApiError` (той самий
  // placeholder, що вже прийнятий для `/api/transcribe` 413/415, теж
  // image/audio-magic-byte guard) — точна форма живе в
  // `@sergeant/api-client` (`ImageValidationErrorBody`, hand-written, не
  // з shared, саме тому що сервер тут нічого не `.parse()`-ить).
  "/api/finyk/receipts/lookup": {
    post: {
      summary: "QR/ДПС lookup чека — draft БЕЗ запису в БД",
      tags: ["finyk"],
      security: cookieOrBearer,
      requestBody: {
        required: true,
        content: {
          "application/json": { schema: namedSchemas.ReceiptLookupRequest },
        },
      },
      responses: {
        "200": {
          description: "Чернетка чека, розпізнана ДПС XML.",
          content: {
            "application/json": { schema: namedSchemas.ReceiptDraftResponse },
          },
        },
        "400": validationError,
        "401": unauthorized,
        "404": {
          description:
            "DPS_RECEIPT_NOT_FOUND — чек ще не зʼявився в реєстрі ДПС.",
          content: { "application/json": { schema: namedSchemas.ApiError } },
        },
        "502": {
          description: "DPS_UPSTREAM_ERROR | DPS_PARSE_ERROR.",
          content: { "application/json": { schema: namedSchemas.ApiError } },
        },
        "503": {
          description: "DPS_TOKEN_MISSING | DPS_AUTH_ERROR.",
          content: { "application/json": { schema: namedSchemas.ApiError } },
        },
      },
    },
  },
  "/api/finyk/receipts/analyze": {
    post: {
      summary: "Vision-fallback аналіз фото чека — draft БЕЗ запису в БД",
      tags: ["finyk"],
      security: cookieOrBearer,
      requestBody: {
        required: true,
        content: {
          "application/json": { schema: namedSchemas.ReceiptAnalyzeRequest },
        },
      },
      responses: {
        "200": {
          description:
            "Чернетка чека (source:'vision', fiscalNum:null, confidence 0..1).",
          content: {
            "application/json": { schema: namedSchemas.ReceiptDraftResponse },
          },
        },
        "400": validationError,
        "401": unauthorized,
        "413": {
          description:
            "TOO_LARGE — НЕ канонічний ApiError envelope, див. коментар вище.",
          content: { "application/json": { schema: namedSchemas.ApiError } },
        },
        "415": {
          description:
            "INVALID_BASE64 | TRUNCATED | MAGIC_MISMATCH — НЕ канонічний ApiError envelope, див. коментар вище.",
          content: { "application/json": { schema: namedSchemas.ApiError } },
        },
        "503": {
          description:
            "RECEIPT_VISION_UNAVAILABLE — жоден vision-провайдер не сконфігурований.",
          content: { "application/json": { schema: namedSchemas.ApiError } },
        },
      },
    },
  },
  "/api/finyk/receipts": {
    post: {
      summary: "Зберегти чек (draft + category)",
      description:
        "Ідемпотентний: `201` — новий чек, `200` + `alreadyExists:true` — " +
        "повторний скан (той самий fiscal_num, або той самий `clientScanId` " +
        "для vision-чеків без fiscal_num).",
      tags: ["finyk"],
      security: cookieOrBearer,
      requestBody: {
        required: true,
        content: {
          "application/json": { schema: namedSchemas.ReceiptSaveRequest },
        },
      },
      responses: {
        "200": {
          description: "alreadyExists:true — ідемпотентний повторний скан.",
          content: {
            "application/json": { schema: namedSchemas.ReceiptSaveResponse },
          },
        },
        "201": {
          description: "Новий чек створено.",
          content: {
            "application/json": { schema: namedSchemas.ReceiptSaveResponse },
          },
        },
        "400": validationError,
        "401": unauthorized,
      },
    },
  },
  "/api/finyk/receipts/{id}": {
    get: {
      summary: "Чек з позиціями для розгортки транзакції",
      tags: ["finyk"],
      security: cookieOrBearer,
      parameters: [
        {
          name: "id",
          in: "path",
          required: true,
          schema: { type: "integer", minimum: 1 },
          description: "`receipts.id`.",
        },
      ],
      responses: {
        "200": {
          description: "Чек з items[] + link (mono|manual|null).",
          content: {
            "application/json": { schema: namedSchemas.ReceiptGetResponse },
          },
        },
        "401": unauthorized,
        "404": {
          description: "Чужий чек АБО неіснуючий id (сервер не розрізняє).",
          content: { "application/json": { schema: namedSchemas.ApiError } },
        },
      },
    },
  },
  "/api/finyk/receipts/{id}/pantry-applied": {
    post: {
      summary: "Позначити, що продукти чека вже в коморі (ідемпотентно)",
      tags: ["finyk"],
      security: cookieOrBearer,
      parameters: [
        {
          name: "id",
          in: "path",
          required: true,
          schema: { type: "integer", minimum: 1 },
          description: "`receipts.id`.",
        },
      ],
      responses: {
        "200": {
          description:
            "Момент першого застосування; alreadyApplied:true, якщо позначка вже стояла.",
          content: {
            "application/json": {
              schema: namedSchemas.ReceiptPantryAppliedResponse,
            },
          },
        },
        "401": unauthorized,
        "404": {
          description: "Чужий чек АБО неіснуючий id (сервер не розрізняє).",
          content: { "application/json": { schema: namedSchemas.ApiError } },
        },
      },
    },
  },
  "/api/finyk/receipts/bank-matches": {
    get: {
      summary: "Чеки, витрати яких схожі на пізнішу операцію банку",
      tags: ["finyk"],
      security: cookieOrBearer,
      responses: {
        "200": {
          description: "Порожній список, якщо питати нема про що.",
          content: {
            "application/json": {
              schema: namedSchemas.ReceiptBankMatchesResponse,
            },
          },
        },
        "401": unauthorized,
      },
    },
  },
  "/api/finyk/receipts/{id}/bank-match": {
    post: {
      summary: "Відповісти, чи чек і операція банку це одна покупка",
      tags: ["finyk"],
      security: cookieOrBearer,
      parameters: [
        {
          name: "id",
          in: "path",
          required: true,
          schema: { type: "integer", minimum: 1 },
          description: "`receipts.id`.",
        },
      ],
      requestBody: {
        required: true,
        content: {
          "application/json": {
            schema: namedSchemas.ReceiptBankDecisionRequest,
          },
        },
      },
      responses: {
        "200": {
          description: "Нова привʼязка чека; повтор дає той самий результат.",
          content: {
            "application/json": {
              schema: namedSchemas.ReceiptBankDecisionResponse,
            },
          },
        },
        "400": validationError,
        "401": unauthorized,
        "404": {
          description: "Чужий чек АБО неіснуючий id (сервер не розрізняє).",
          content: { "application/json": { schema: namedSchemas.ApiError } },
        },
        "409": {
          description:
            "RECEIPT_BANK_MATCH_STALE: записи змінились. RECEIPT_BANK_MATCH_BLOCKED: на витраті є поділ чи борг. RECEIPT_BANK_MATCH_NOTE_TOO_LONG: спільна нотатка задовга. Жодних змін.",
          content: { "application/json": { schema: namedSchemas.ApiError } },
        },
      },
    },
  },
  "/api/finyk/receipts/{id}/bank-match/undo": {
    post: {
      summary: "Скасувати обʼєднання чека з операцією банку",
      tags: ["finyk"],
      security: cookieOrBearer,
      parameters: [
        {
          name: "id",
          in: "path",
          required: true,
          schema: { type: "integer", minimum: 1 },
          description: "`receipts.id`.",
        },
      ],
      requestBody: {
        required: true,
        content: {
          "application/json": { schema: namedSchemas.ReceiptBankUndoRequest },
        },
      },
      responses: {
        "200": {
          description: "Нова привʼязка чека; повтор дає той самий результат.",
          content: {
            "application/json": {
              schema: namedSchemas.ReceiptBankDecisionResponse,
            },
          },
        },
        "400": validationError,
        "401": unauthorized,
        "404": {
          description: "Чужий чек АБО неіснуючий id (сервер не розрізняє).",
          content: { "application/json": { schema: namedSchemas.ApiError } },
        },
        "409": {
          description: "RECEIPT_BANK_MATCH_STALE: скасовувати вже нема чого.",
          content: { "application/json": { schema: namedSchemas.ApiError } },
        },
      },
    },
  },

  // ────────────────────── Масове ведення (/api/finyk/import/*) ──────────────
  // Спека: `docs/work/specs/receipt-scan.md` § Фаза 2.
  "/api/finyk/import/screenshot/analyze": {
    post: {
      summary: "Vision-розпізнавання скріна банкінгу — draft БЕЗ запису в БД",
      tags: ["finyk"],
      security: cookieOrBearer,
      requestBody: {
        required: true,
        content: {
          "application/json": {
            schema: namedSchemas.ImportScreenshotAnalyzeRequest,
          },
        },
      },
      responses: {
        "200": {
          description:
            "docType 'bank_screenshot'|'receipt'|'other' + rows[] (rows:[] для receipt/other).",
          content: {
            "application/json": {
              schema: namedSchemas.ImportScreenshotAnalyzeResponse,
            },
          },
        },
        "400": validationError,
        "401": unauthorized,
        "413": {
          description:
            "TOO_LARGE — НЕ канонічний ApiError envelope (той самий guard, що receipts/analyze).",
          content: { "application/json": { schema: namedSchemas.ApiError } },
        },
        "415": {
          description:
            "INVALID_BASE64 | TRUNCATED | MAGIC_MISMATCH — НЕ канонічний ApiError envelope.",
          content: { "application/json": { schema: namedSchemas.ApiError } },
        },
        "503": {
          description:
            "IMPORT_VISION_UNAVAILABLE — жоден vision-провайдер не сконфігурований.",
          content: { "application/json": { schema: namedSchemas.ApiError } },
        },
      },
    },
  },
  "/api/finyk/import/statement/preview": {
    post: {
      summary: "CSV-only парсинг банківської виписки — БЕЗ запису в БД",
      description:
        "Discriminated за `needsMapping`: `false` → `profile`+`rows`+`skipped`; " +
        "`true` → `headers`+`sampleRows` для ручного column-mapper.",
      tags: ["finyk"],
      security: cookieOrBearer,
      requestBody: {
        required: true,
        content: {
          "application/json": {
            schema: namedSchemas.ImportStatementPreviewRequest,
          },
        },
      },
      responses: {
        "200": {
          description:
            "Автопрофіль (mono/privat24/custom) або needsMapping:true.",
          content: {
            "application/json": {
              schema: namedSchemas.ImportStatementPreviewResponse,
            },
          },
        },
        "400": validationError,
        "401": unauthorized,
      },
    },
  },
  "/api/finyk/import/commit": {
    post: {
      summary: "Commit вибраних rows → журнал import_batches + manual expenses",
      tags: ["finyk"],
      security: cookieOrBearer,
      requestBody: {
        required: true,
        content: {
          "application/json": { schema: namedSchemas.ImportCommitRequest },
        },
      },
      responses: {
        "201": {
          description:
            "batchId + created/linked + skipped{monoMatched,duplicate}.",
          content: {
            "application/json": { schema: namedSchemas.ImportCommitResponse },
          },
        },
        "400": validationError,
        "401": unauthorized,
      },
    },
  },
  "/api/finyk/import/batches/{id}": {
    get: {
      summary: "Статус/підсумок батчу імпорту",
      tags: ["finyk"],
      security: cookieOrBearer,
      parameters: [
        {
          name: "id",
          in: "path",
          required: true,
          schema: { type: "integer", minimum: 1 },
          description: "`import_batches.id`.",
        },
      ],
      responses: {
        "200": {
          description: "Batch зі статусом completed|undone + лічильники.",
          content: {
            "application/json": { schema: namedSchemas.ImportBatchGetResponse },
          },
        },
        "401": unauthorized,
        "404": {
          description: "Чужий батч АБО неіснуючий id (сервер не розрізняє).",
          content: { "application/json": { schema: namedSchemas.ApiError } },
        },
      },
    },
    delete: {
      summary: "Undo батчу — tombstone кожного created row",
      description:
        "Ідемпотентний: повторний виклик повертає `tombstoned:0`, той самий `200`.",
      tags: ["finyk"],
      security: cookieOrBearer,
      parameters: [
        {
          name: "id",
          in: "path",
          required: true,
          schema: { type: "integer", minimum: 1 },
          description: "`import_batches.id`.",
        },
      ],
      responses: {
        "200": {
          description:
            "Batch зі статусом 'undone' + tombstoned (0 на повторний виклик).",
          content: {
            "application/json": {
              schema: namedSchemas.ImportBatchUndoResponse,
            },
          },
        },
        "401": unauthorized,
        "404": {
          description: "Чужий батч АБО неіснуючий id (сервер не розрізняє).",
          content: { "application/json": { schema: namedSchemas.ApiError } },
        },
      },
    },
  },

  // ────────────────────── Waitlist (Phase 0 monetization) ───────────────────
  // Сервер монтує обидва префікси (`/api/waitlist` + `/api/v1/waitlist`), щоб
  // pricing-page CTA працював незалежно від стадії API-versioning shim-у.
  // Обидва шляхи документуємо однаково — щоб консюмери бачили спеку що б вони
  // не кликнули.
  "/api/waitlist": {
    post: {
      summary: "Sign-up на waitlist для майбутнього Pro-тіру (анонімний)",
      tags: ["monetization"],
      requestBody: {
        content: {
          "application/json": { schema: namedSchemas.WaitlistSubmit },
        },
      },
      responses: {
        "200": {
          description:
            "Submitted (created=true) або уже був у списку (created=false)",
          content: {
            "application/json": { schema: namedSchemas.WaitlistSubmitResponse },
          },
        },
        "400": validationError,
        "429": {
          description: "Too many requests — rate-limit перевищено.",
          content: {
            "application/json": { schema: namedSchemas.ApiError },
          },
        },
      },
    },
  },
  "/api/v1/waitlist": {
    post: {
      summary:
        "Sign-up на waitlist для майбутнього Pro-тіру (v1 alias для /api/waitlist)",
      tags: ["monetization"],
      requestBody: {
        content: {
          "application/json": { schema: namedSchemas.WaitlistSubmit },
        },
      },
      responses: {
        "200": {
          description:
            "Submitted (created=true) або уже був у списку (created=false)",
          content: {
            "application/json": { schema: namedSchemas.WaitlistSubmitResponse },
          },
        },
        "400": validationError,
        "429": {
          description: "Too many requests — rate-limit перевищено.",
          content: {
            "application/json": { schema: namedSchemas.ApiError },
          },
        },
      },
    },
  },

  // ────────────────────── In-app feedback ───────────────────────────────────
  // Головний багрепорт-канал закритої бети. Анонімний, як і waitlist: вимагати
  // акаунт саме від людини, яка прийшла поскаржитись, — найгірший момент для
  // барʼєра. Обидва префікси документуємо однаково (сервер монтує обидва).
  "/api/feedback": {
    post: {
      summary: "Надіслати in-app фідбек (анонімний)",
      tags: ["feedback"],
      requestBody: {
        content: {
          "application/json": { schema: namedSchemas.FeedbackSubmit },
        },
      },
      responses: {
        "200": {
          description: "Збережено — `id` рядка у `feedback_entries`.",
          content: {
            "application/json": { schema: namedSchemas.FeedbackSubmitResponse },
          },
        },
        "400": validationError,
        "429": {
          description: "Too many requests — rate-limit перевищено.",
          content: {
            "application/json": { schema: namedSchemas.ApiError },
          },
        },
      },
    },
  },
  "/api/v1/feedback": {
    post: {
      summary: "Надіслати in-app фідбек (v1 alias для /api/feedback)",
      tags: ["feedback"],
      requestBody: {
        content: {
          "application/json": { schema: namedSchemas.FeedbackSubmit },
        },
      },
      responses: {
        "200": {
          description: "Збережено — `id` рядка у `feedback_entries`.",
          content: {
            "application/json": { schema: namedSchemas.FeedbackSubmitResponse },
          },
        },
        "400": validationError,
        "429": {
          description: "Too many requests — rate-limit перевищено.",
          content: {
            "application/json": { schema: namedSchemas.ApiError },
          },
        },
      },
    },
  },

  // ────────────────────── Одноразові нагадування з чату ─────────────────────
  "/api/reminders": {
    post: {
      summary: "Створити одноразове нагадування (пуш у заданий момент)",
      description:
        "`due_at` - абсолютний момент (ISO-8601 з поясом), у майбутньому і не далі ніж за рік. " +
        "До 50 активних нагадувань на людину (409 REMINDER_LIMIT). `push_ready: false` - немає push-підписки.",
      tags: ["reminders"],
      security: cookieOrBearer,
      requestBody: {
        content: {
          "application/json": { schema: namedSchemas.ChatReminderCreate },
        },
      },
      responses: {
        "200": {
          description: "Збережено.",
          content: {
            "application/json": {
              schema: namedSchemas.ChatReminderCreateResponse,
            },
          },
        },
        "400": validationError,
        "401": { description: "Немає сесії." },
        "409": {
          description: "Ліміт активних нагадувань (code REMINDER_LIMIT).",
          content: { "application/json": { schema: namedSchemas.ApiError } },
        },
        "429": {
          description: "Too many requests.",
          content: { "application/json": { schema: namedSchemas.ApiError } },
        },
      },
    },
    get: {
      summary: "Перелік власних нагадувань",
      tags: ["reminders"],
      security: cookieOrBearer,
      responses: {
        "200": {
          description: "Нагадування, відсортовані за `due_at`.",
          content: {
            "application/json": {
              schema: namedSchemas.ChatReminderListResponse,
            },
          },
        },
        "400": validationError,
        "401": { description: "Немає сесії." },
      },
    },
  },
  "/api/reminders/{id}": {
    delete: {
      summary: "Скасувати нагадування (ідемпотентно)",
      description:
        "Лише своє. pending -> cancelled; повторний виклик теж 200. Уже надіслане - 409 REMINDER_ALREADY_SENT.",
      tags: ["reminders"],
      security: cookieOrBearer,
      parameters: [
        {
          name: "id",
          in: "path",
          required: true,
          schema: { type: "string", format: "uuid" },
          description: "`id` з відповіді `POST /api/reminders`.",
        },
      ],
      responses: {
        "200": {
          description: "Нагадування у статусі cancelled.",
          content: {
            "application/json": {
              schema: namedSchemas.ChatReminderCancelResponse,
            },
          },
        },
        "401": { description: "Немає сесії." },
        "404": { description: "Немає такого нагадування (або воно не твоє)." },
        "409": {
          description: "Уже надіслано (code REMINDER_ALREADY_SENT).",
          content: { "application/json": { schema: namedSchemas.ApiError } },
        },
      },
    },
  },

  // ────────────────────── Billing (Stripe checkout MVP) ─────────────────────
  "/api/billing/checkout": {
    post: {
      summary: "Створити Stripe Checkout session для Plus/Pro",
      tags: ["monetization"],
      security: cookieOrBearer,
      requestBody: {
        content: {
          "application/json": { schema: namedSchemas.BillingCheckoutRequest },
        },
      },
      responses: {
        "200": {
          description: "Checkout session ready; client redirects to `url`.",
          content: {
            "application/json": {
              schema: namedSchemas.BillingCheckoutResponse,
            },
          },
        },
        "400": validationError,
        "401": unauthorized,
        "409": {
          description:
            "Checkout відхилено до звернення до провайдера. " +
            "`ALREADY_SUBSCRIBED`: у користувача вже є діючий платний ентайтлмент " +
            "(reverse trial і ручні гранти не рахуються). " +
            "`CHECKOUT_PENDING`: є непідтверджений Plata-checkout молодший за годину " +
            "(час життя pageUrl) - його ще можуть оплатити в іншій вкладці. " +
            "Значення `code` описує схема `BillingCheckoutConflictCode`.",
          content: {
            "application/json": { schema: namedSchemas.ApiError },
          },
        },
        "503": {
          description: "Stripe billing env is not configured.",
          content: {
            "application/json": { schema: namedSchemas.ApiError },
          },
        },
      },
    },
  },
  "/api/billing/status": {
    get: {
      summary: "Поточний Stripe subscription state користувача",
      tags: ["monetization"],
      security: cookieOrBearer,
      responses: {
        "200": {
          description: "Current subscription snapshot.",
          content: {
            "application/json": { schema: namedSchemas.BillingStatusResponse },
          },
        },
        "401": unauthorized,
      },
    },
  },
  "/api/billing/portal": {
    post: {
      summary: "Стартує Stripe Customer Portal session (self-serve billing)",
      description:
        "Створює short-lived redirect URL у Stripe Customer Portal, де користувач " +
        "може скасувати підписку, оновити платіжний метод або змінити план. " +
        "Потребує `provider_customer_id` у `subscriptions` (готується " +
        "checkout-flow-ом + webhook-ом).",
      tags: ["monetization"],
      security: cookieOrBearer,
      responses: {
        "200": {
          description: "Portal session готова; клієнт редіректить на `url`.",
          content: {
            "application/json": {
              schema: namedSchemas.BillingPortalResponse,
            },
          },
        },
        "401": unauthorized,
        "409": {
          description:
            "Користувач не має billing customer record-у (ще не платив).",
          content: {
            "application/json": { schema: namedSchemas.ApiError },
          },
        },
        "503": {
          description: "Stripe billing env is not configured.",
          content: {
            "application/json": { schema: namedSchemas.ApiError },
          },
        },
      },
    },
  },
  "/api/billing/providers": {
    get: {
      summary: "Payment-провайдери, доступні юзеру (кнопки на /pricing)",
      tags: ["monetization"],
      security: cookieOrBearer,
      responses: {
        "200": {
          description:
            "Один список для всіх (країну не враховуємо): liqpay і plata, кожен за своїм прапорцем; stripe лише за STRIPE_ENABLED.",
          content: {
            "application/json": {
              schema: namedSchemas.BillingProvidersResponse,
            },
          },
        },
        "401": unauthorized,
      },
    },
  },
  "/api/billing/cancel": {
    post: {
      summary:
        "Скасувати Pro (власна кнопка; LiqPay/Plata без Customer Portal)",
      description:
        "Скасовує активну підписку через provider.cancelSubscription " +
        "(LiqPay unsubscribe / Plata subscription/edit action=cancel). Доступ лишається до " +
        "кінця оплаченого періоду (cancel_at_period_end; у `/api/billing/status` це " +
        "`subscription.cancelAtPeriodEnd`). Повторний виклик на вже скасованій підписці " +
        "ідемпотентний і провайдера не смикає.",
      tags: ["monetization"],
      security: cookieOrBearer,
      responses: {
        "200": {
          description:
            "Скасування підтверджено провайдером або вже було заплановане.",
          content: {
            "application/json": { schema: namedSchemas.BillingCancelResponse },
          },
        },
        "401": unauthorized,
        "409": {
          description:
            "`NO_ACTIVE_SUBSCRIPTION`: жоден провайдер не має що скасовувати " +
            "(немає підписки, founder-байпас або `provider='manual'`).",
          content: {
            "application/json": { schema: namedSchemas.ApiError },
          },
        },
        "502": {
          description:
            "`PROVIDER_CANCEL_FAILED`: провайдер (LiqPay, Plata/monobank, Stripe) " +
            "відмовив або не відповів; cancel_at_period_end не виставлено, " +
            "підписка лишається активною, можна повторити.",
          content: {
            "application/json": { schema: namedSchemas.ApiError },
          },
        },
        "503": {
          description: "Billing env is not configured.",
          content: {
            "application/json": { schema: namedSchemas.ApiError },
          },
        },
      },
    },
  },
  "/api/billing/manual-access": {
    post: {
      summary: "Попросити ручний Premium з пейволу (до запуску оплати)",
      description:
        "Записує запит у feedback_entries (category = premium_request) і шле founder-у " +
        "повідомлення в Telegram з кнопкою видачі на 30 днів. Один запит на акаунт " +
        "за весь час. Працює лише доки оплата вимкнена і бот вейтліста налаштований " +
        "(`access.manualAccess.available` у `/api/billing/status`).",
      tags: ["monetization"],
      security: cookieOrBearer,
      requestBody: {
        content: {
          "application/json": { schema: namedSchemas.ManualAccessRequest },
        },
      },
      responses: {
        "200": {
          description:
            "Запит записано. Помилка доставки в Telegram відповідь не змінює.",
          content: {
            "application/json": { schema: namedSchemas.ManualAccessResponse },
          },
        },
        "400": validationError,
        "401": unauthorized,
        "409": {
          description:
            "`MANUAL_ACCESS_ALREADY_REQUESTED`: акаунт уже просив. " +
            "`MANUAL_ACCESS_NOT_NEEDED`: стан доступу не free. " +
            "`MANUAL_ACCESS_CLOSED`: оплату увімкнено або Telegram не налаштовано. " +
            "Значення `code` описує схема `ManualAccessConflictCode`.",
          content: {
            "application/json": { schema: namedSchemas.ApiError },
          },
        },
        "429": {
          description:
            "Too many requests — спільний бакет з checkout (10 / IP / годину).",
          content: {
            "application/json": { schema: namedSchemas.ApiError },
          },
        },
      },
    },
  },
  "/api/billing/stripe-webhook": {
    post: {
      summary: "Stripe webhook delivery endpoint",
      tags: ["monetization"],
      requestParams: {
        header: z.object({
          "stripe-signature": z
            .string()
            .describe("Stripe webhook signature header (`v1` HMAC)."),
        }),
      },
      responses: {
        "200": okEmpty,
        "400": validationError,
      },
    },
  },
  "/api/billing/liqpay-callback": {
    post: {
      summary: "LiqPay server callback (form data+signature, sha1)",
      tags: ["monetization"],
      responses: {
        "200": okEmpty,
        "400": validationError,
      },
    },
  },
  "/api/billing/plata-charge": {
    post: {
      summary: "Plata/monopay charge webhook (JSON, X-Sign ECDSA)",
      description:
        "chargeUrl-делівері на кожне списання. Не пише у subscriptions " +
        "напряму — лише тригерить звірку проти GET subscription/status.",
      tags: ["monetization"],
      requestParams: {
        header: z.object({
          "x-sign": z
            .string()
            .describe("monopay ECDSA signature over the raw request body."),
        }),
      },
      responses: {
        "200": okEmpty,
        "400": validationError,
      },
    },
  },
  "/api/billing/plata-status": {
    post: {
      summary: "Plata/monopay status webhook (JSON, X-Sign ECDSA)",
      description:
        "statusUrl-делівері на зміну стану підписки. Не пише у subscriptions " +
        "напряму — лише тригерить звірку проти GET subscription/status.",
      tags: ["monetization"],
      requestParams: {
        header: z.object({
          "x-sign": z
            .string()
            .describe("monopay ECDSA signature over the raw request body."),
        }),
      },
      responses: {
        "200": okEmpty,
        "400": validationError,
      },
    },
  },

  // ────────────────────── Transcribe / Observability ────────────────────────
  "/api/transcribe": {
    post: {
      summary: "Голосова транскрипція через Groq Whisper (audio/* → текст)",
      description:
        "Body — сирий аудіо-блоб (`Content-Type: audio/webm | audio/ogg | audio/mp4 | …`), " +
        "ліміт 10 MB. Query визначає мову (auto-detect якщо порожньо) та prompt для " +
        "доменних термінів. Потребує активну сесію + сконфігурований GROQ_API_KEY (503 інакше). " +
        "Query `module` (nutrition | fizruk | …) декларує модуль-виклик: для health-модулів " +
        "без збереженої згоди на дані про здоровʼя — 403 HEALTH_CONSENT_REQUIRED до Groq і квоти.",
      tags: ["transcribe"],
      security: cookieOrBearer,
      requestParams: { query: namedSchemas.TranscribeQuery },
      // Медіа-типи синхронізовані зі списком `SUPPORTED_AUDIO_MIME` у
      // `apps/server/src/modules/transcribe/transcribe.ts`. Будь-який inconsistency
      // означає, що опублікований контракт бреше клієнтам про те, які формати
      // приймаються — обїїхавши в 415 намість успіху.
      requestBody: {
        content: {
          "audio/webm": { schema: { type: "string", format: "binary" } },
          "audio/ogg": { schema: { type: "string", format: "binary" } },
          "audio/mp4": { schema: { type: "string", format: "binary" } },
          "audio/m4a": { schema: { type: "string", format: "binary" } },
          "audio/mpeg": { schema: { type: "string", format: "binary" } },
          "audio/mp3": { schema: { type: "string", format: "binary" } },
          "audio/wav": { schema: { type: "string", format: "binary" } },
          "audio/x-wav": { schema: { type: "string", format: "binary" } },
          "audio/wave": { schema: { type: "string", format: "binary" } },
          "audio/flac": { schema: { type: "string", format: "binary" } },
        },
      },
      responses: {
        "200": {
          description: "Транскрипція успішна.",
          content: {
            "application/json": { schema: namedSchemas.TranscribeResponse },
          },
        },
        "400": validationError,
        "401": unauthorized,
        "403": {
          description:
            "HEALTH_CONSENT_REQUIRED: `module=nutrition|fizruk` без згоди на дані про здоровʼя.",
          content: {
            "application/json": { schema: namedSchemas.ApiError },
          },
        },
        "413": {
          description: "Payload завеликий (>10 MB).",
          content: {
            "application/json": { schema: namedSchemas.ApiError },
          },
        },
        "415": {
          description: "Непідтримуваний Content-Type (очікуємо audio/*).",
          content: {
            "application/json": { schema: namedSchemas.ApiError },
          },
        },
        "503": {
          description: "GROQ_API_KEY не сконфігурований на сервері.",
          content: {
            "application/json": { schema: namedSchemas.ApiError },
          },
        },
      },
    },
  },
  "/api/speech": {
    post: {
      summary: "Озвучка відповіді чату голосом ElevenLabs (текст → audio/mpeg)",
      description:
        "Потребує активну сесію, фічу `ai.voice` і сконфігурований ключ ElevenLabs " +
        "(503 інакше). Вартість резервується в денній стелі витрат на людину (402 при " +
        "вичерпанні). На будь-яку відмову веб озвучує голосом пристрою.",
      tags: ["transcribe"],
      security: cookieOrBearer,
      requestBody: {
        required: true,
        content: {
          "application/json": { schema: namedSchemas.SpeechRequest },
        },
      },
      responses: {
        "200": {
          description: "Аудіо цілком: mp3, для Gemini wav.",
          content: {
            "audio/mpeg": { schema: { type: "string", format: "binary" } },
            "audio/wav": { schema: { type: "string", format: "binary" } },
          },
        },
        "400": validationError,
        "401": unauthorized,
        "402": {
          description:
            "SPEECH_USD_CAP: денну стелю витрат на озвучку вичерпано.",
          content: {
            "application/json": { schema: namedSchemas.ApiError },
          },
        },
        "503": {
          description:
            "SPEECH_UNAVAILABLE: ключ або голос ElevenLabs не задано.",
          content: {
            "application/json": { schema: namedSchemas.ApiError },
          },
        },
      },
    },
  },
  "/api/metrics/web-vitals": {
    post: {
      summary: "Ingest Core Web Vitals (LCP / INP / FCP / TTFB / CLS)",
      description:
        "Анонімний beacon-endpoint для `navigator.sendBeacon` при pagehide / " +
        "visibilitychange=hidden. Завжди відповідає 204 No Content — навіть на " +
        "malformed payload (sendBeacon ігнорує відповідь, не даємо feedback-у зондам).",
      tags: ["observability"],
      requestBody: {
        content: {
          "application/json": { schema: namedSchemas.WebVitalsPayload },
        },
      },
      responses: {
        "204": {
          description:
            "Accepted (завжди 204, незалежно від валідності payload).",
        },
      },
    },
  },

  // ────────────────────── /api/finyk/manual-expenses ──────────────────────
  "/api/finyk/manual-expenses": {
    post: {
      summary: "Створити ручну (не-Mono) витрату",
      description:
        "`amount` у копійках; `date` (Kyiv day key) за замовчуванням — сьогодні за Києвом.",
      tags: ["finyk"],
      security: cookieOrBearer,
      requestBody: {
        required: true,
        content: {
          "application/json": { schema: namedSchemas.ManualExpenseCreate },
        },
      },
      responses: {
        "201": {
          description: "Створена витрата.",
          content: {
            "application/json": {
              schema: namedSchemas.ManualExpenseCreateResponse,
            },
          },
        },
        "400": validationError,
        "401": unauthorized,
      },
    },
  },

  // ──────────────── /api/finyk/merchant-categories/resolve ────────────────
  "/api/finyk/merchant-categories/resolve": {
    post: {
      summary:
        "Спитати спільний кеш моделі про категорію мерчантів, яких автоматика лишила «Іншим» (без списання AI-квоти)",
      tags: ["finyk"],
      security: cookieOrBearer,
      requestBody: {
        required: true,
        content: {
          "application/json": { schema: namedSchemas.MerchantCategoryResolve },
        },
      },
      responses: {
        "200": {
          description:
            "Рішення в порядку запиту; `pending` означає, що модель ще питаємо у фоні.",
          content: {
            "application/json": {
              schema: namedSchemas.MerchantCategoryResolveResponse,
            },
          },
        },
        "400": validationError,
        "401": unauthorized,
      },
    },
  },

  // ──────────────────────── /api/finyk/nbu-rates ────────────────────────
  "/api/finyk/nbu-rates": {
    post: {
      summary:
        "Курс НБУ на дату для внесків і повернень валютних активів (USD, EUR; до 14 дат)",
      tags: ["finyk"],
      security: cookieOrBearer,
      requestBody: {
        required: true,
        content: {
          "application/json": { schema: namedSchemas.NbuRatesRequest },
        },
      },
      responses: {
        "200": {
          description:
            "Курси для пар, де курс є. Пара без курсу (НБУ недоступний, сьогоднішнього курсу ще немає) відсутня.",
          content: {
            "application/json": { schema: namedSchemas.NbuRatesResponse },
          },
        },
        "400": validationError,
        "401": unauthorized,
      },
    },
  },

  // ────────────────────── /api/csp-report ──────────────────────
  "/api/csp-report": {
    post: {
      summary: "Приймач CSP-порушень від браузера",
      description:
        "Анонімний; ліміт 120/хв. Content-Type `application/csp-report`, `application/reports+json` або `application/json`. Відповідає 204.",
      tags: ["observability"],
      requestBody: {
        content: {
          "application/json": { schema: namedSchemas.CspReportBody },
        },
      },
      responses: {
        "204": { description: "Прийнято (тіло не повертається)." },
      },
    },
  },

  // ────────────────────── /api/email/unsubscribe ──────────────────────
  "/api/email/unsubscribe": {
    get: {
      summary: "Сторінка-підтвердження відписки за HMAC-токеном із футера",
      description:
        "Публічний лінк із листа: `?u=<userId>.<hmac>`. Нічого не пише (сканери посилань відкривають кожен лінк): повертає HTML-сторінку з формою, що POST-ить той самий токен, або «недійсне посилання».",
      tags: ["email"],
      requestParams: { query: z.object({ u: z.string() }) },
      responses: {
        "200": {
          description:
            "HTML-сторінка (підтвердження з формою або невалідний токен).",
          content: { "text/html": { schema: { type: "string" } } },
        },
        "503": { description: "Секрет підпису не налаштовано." },
      },
    },
    post: {
      summary: "One-click відписка (RFC 8058) за HMAC-токеном",
      description:
        "Викликає поштовий клієнт за заголовком `List-Unsubscribe-Post: List-Unsubscribe=One-Click` або форма зі сторінки GET. Токен — у query `?u=<userId>.<hmac>`, тіло (`List-Unsubscribe=One-Click`) не читається. Без сесії й CSRF-заголовка.",
      tags: ["email"],
      requestParams: { query: z.object({ u: z.string() }) },
      responses: {
        "200": {
          description: "HTML-сторінка (успіх або невалідний токен).",
          content: { "text/html": { schema: { type: "string" } } },
        },
        "503": { description: "Секрет підпису не налаштовано." },
      },
    },
  },

  // ────────────────────── /api/telegram/webhook ──────────────────────
  "/api/telegram/webhook": {
    post: {
      summary: "Вебхук Telegram-бота вейтліста бети",
      description:
        "Викликає лише Telegram; автентифікація — заголовок `x-telegram-bot-api-secret-token`. Тіло — Telegram Update (не описується тут).",
      tags: ["integrations"],
      responses: {
        "200": {
          description: "Апдейт прийнято.",
          content: {
            "application/json": { schema: z.object({ ok: z.literal(true) }) },
          },
        },
        "401": { description: "Невірний secret-token." },
        "503": { description: "Вебхук не налаштовано." },
      },
    },
  },

  // ────────────────────── Food search / barcode ──────────────────────
  "/api/food-search": {
    get: {
      summary: "OpenFoodFacts search proxy",
      tags: ["nutrition"],
      requestParams: { query: namedSchemas.FoodSearchQuery },
      responses: { "200": okEmpty, "400": validationError },
    },
  },
  "/api/barcode": {
    get: {
      summary: "OpenFoodFacts barcode lookup",
      tags: ["nutrition"],
      requestParams: { query: namedSchemas.BarcodeQuery },
      responses: { "200": okEmpty, "400": validationError },
    },
  },

  // ────────────────────── Health / metrics ──────────────────────
  "/livez": {
    get: {
      summary: "Liveness probe",
      tags: ["ops"],
      responses: { "200": okEmpty },
    },
  },
  "/readyz": {
    get: {
      summary: "Readiness probe (DB connectivity)",
      tags: ["ops"],
      responses: { "200": okEmpty, "503": okEmpty },
    },
  },
  "/metrics": {
    get: {
      summary: "Prometheus metrics (text/plain)",
      tags: ["ops"],
      responses: {
        "200": {
          description: "Prometheus exposition format",
          content: {
            "text/plain": {
              schema: { type: "string" },
            },
          },
        },
      },
    },
  },
  // ────────────────────── Silpo MCP integration (walking-skeleton) ──────────
  // Spec: `docs/work/specs/silpo-mcp-integration.md`. All routes
  // gated by `requireSession()` + `SILPO_ENABLED` kill switch (503
  // `SILPO_DISABLED` when off — shared across every path below).
  "/api/silpo/connect": {
    get: {
      summary: "Розпочати OAuth-підключення до Silpo (302 redirect)",
      description:
        "NAVIGATION-ONLY — браузер редіректиться на Silpo consent screen. " +
        "Не для fetch/XHR-виклику; `@sergeant/api-client` дає " +
        "`silpoConnectUrl()` для `window.location.href`.",
      tags: ["silpo"],
      security: cookieOrBearer,
      responses: {
        "302": { description: "Redirect до Silpo OAuth authorization URL." },
        "401": unauthorized,
        "429": {
          description: "Rate-limit перевищено (rateLimitExpress).",
          content: {
            "application/json": { schema: namedSchemas.ApiError },
          },
        },
        "502": {
          description:
            "SILPO_UPSTREAM_ERROR — не вдалося побудувати authorization URL (metadata discovery впав).",
          content: {
            "application/json": { schema: namedSchemas.ApiError },
          },
        },
        "503": {
          description:
            "SILPO_DISABLED (kill switch) або SILPO_CONFIG_MISSING (redirect URI не сконфігуровано).",
          content: {
            "application/json": { schema: namedSchemas.ApiError },
          },
        },
      },
    },
  },
  "/api/silpo/callback": {
    get: {
      summary: "OAuth callback від Silpo (302 redirect на /settings)",
      description:
        "Server-only — браузер потрапляє сюди після Silpo consent screen, " +
        "жоден клієнт не викликає цей шлях напряму. Без сесії на цьому хості " +
        "робить один 302-relay на веб-origin (`?silpo_relay=1`), де сесія є; " +
        "власник токенів = користувач сесії (sec-15).",
      tags: ["silpo"],
      security: cookieOrBearer,
      responses: {
        "302": {
          description:
            "Redirect на `/settings?silpo=connected|error` (+ `reason` при помилці).",
        },
        "401": unauthorized,
        "503": {
          description: "SILPO_DISABLED (kill switch).",
          content: {
            "application/json": { schema: namedSchemas.ApiError },
          },
        },
      },
    },
  },
  "/api/silpo/disconnect": {
    post: {
      summary: "Відключити Silpo (mono-патерн — чеки/items survive)",
      tags: ["silpo"],
      security: cookieOrBearer,
      responses: {
        "200": {
          description: "`silpo_connection` видалено.",
          content: {
            "application/json": {
              schema: namedSchemas.SilpoDisconnectResponse,
            },
          },
        },
        "401": unauthorized,
        "503": {
          description: "SILPO_DISABLED (kill switch).",
          content: {
            "application/json": { schema: namedSchemas.ApiError },
          },
        },
      },
    },
  },
  "/api/silpo/wipe": {
    post: {
      summary:
        "Повне видалення Silpo-даних (чеки → items → finyk_tx_receipt_links)",
      description:
        "Підтверджені `finyk_tx_splits` та pantry-events НІКОЛИ не чіпаються.",
      tags: ["silpo"],
      security: cookieOrBearer,
      responses: {
        "200": {
          description: "Видалено; `deletedReceipts` — лічильник.",
          content: {
            "application/json": { schema: namedSchemas.SilpoWipeResponse },
          },
        },
        "401": unauthorized,
        "503": {
          description: "SILPO_DISABLED (kill switch).",
          content: {
            "application/json": { schema: namedSchemas.ApiError },
          },
        },
      },
    },
  },
  "/api/silpo/sync-state": {
    get: {
      summary: "Статус Silpo-інтеграції + лічильники (Settings-картка)",
      tags: ["silpo"],
      security: cookieOrBearer,
      responses: {
        "200": {
          description:
            "`status: 'disconnected'` — синтетичний стан (немає рядка `silpo_connection`).",
          content: {
            "application/json": { schema: namedSchemas.SilpoSyncState },
          },
        },
        "401": unauthorized,
        "503": {
          description: "SILPO_DISABLED (kill switch).",
          content: {
            "application/json": { schema: namedSchemas.ApiError },
          },
        },
      },
    },
  },
  "/api/silpo/sync": {
    post: {
      summary: "«Оновити чеки» — pull + normalize + match до транзакцій",
      description:
        "`status` у відповіді — стан ПІСЛЯ спроби синку (може стати " +
        "`reauth_required`, якщо lazy-refresh відвалився посеред синку).",
      tags: ["silpo"],
      security: cookieOrBearer,
      responses: {
        "200": {
          description: "Діагностичні лічильники pull/insert/match.",
          content: {
            "application/json": { schema: namedSchemas.SilpoSyncResult },
          },
        },
        "401": unauthorized,
        "409": {
          description: "SILPO_NOT_CONNECTED або SILPO_REAUTH_REQUIRED.",
          content: {
            "application/json": { schema: namedSchemas.ApiError },
          },
        },
        "429": {
          description: "SILPO_RATE_LIMITED — забагато синків поспіль.",
          content: {
            "application/json": { schema: namedSchemas.ApiError },
          },
        },
        "502": {
          description: "SILPO_UPSTREAM_ERROR або SILPO_SCHEMA_DRIFT.",
          content: {
            "application/json": { schema: namedSchemas.ApiError },
          },
        },
        "503": {
          description: "SILPO_DISABLED (kill switch).",
          content: {
            "application/json": { schema: namedSchemas.ApiError },
          },
        },
      },
    },
  },
  "/api/silpo/receipts": {
    get: {
      summary: "Cursor-paginated список чеків Silpo",
      tags: ["silpo"],
      security: cookieOrBearer,
      requestParams: { query: namedSchemas.SilpoReceiptsQuery },
      responses: {
        "200": {
          description: "Сторінка `SilpoReceiptSummaryDto[]` + nextCursor.",
          content: {
            "application/json": { schema: namedSchemas.SilpoReceiptsPage },
          },
        },
        "400": validationError,
        "401": unauthorized,
        "503": {
          description: "SILPO_DISABLED (kill switch).",
          content: {
            "application/json": { schema: namedSchemas.ApiError },
          },
        },
      },
    },
  },
  "/api/silpo/receipts/{id}": {
    get: {
      summary: "Один чек Silpo — summary + line items",
      tags: ["silpo"],
      security: cookieOrBearer,
      requestParams: {
        path: z.object({
          id: z.string().describe("`silpo_receipts.receipt_id`."),
        }),
      },
      responses: {
        "200": {
          description: "Summary + масив items.",
          content: {
            "application/json": { schema: namedSchemas.SilpoReceiptDetailDto },
          },
        },
        "401": unauthorized,
        "404": {
          description: "Чек не знайдено (не існує або належить іншому юзеру).",
          content: {
            "application/json": { schema: namedSchemas.ApiError },
          },
        },
        "503": {
          description: "SILPO_DISABLED (kill switch).",
          content: {
            "application/json": { schema: namedSchemas.ApiError },
          },
        },
      },
    },
  },
  "/api/silpo/cart/preview": {
    post: {
      summary: "Пошук товарів для кошика (search-only, не пише в кошик)",
      description:
        "Один result на кожен request-item, у порядку запиту (matched " +
        "back по точному тексту `query`, не по індексу). `matches` — top " +
        "candidate + до 2 альтернатив; `unmatched: true` — нуль придатних " +
        "кандидатів. `lagerId` — опаковий токен, клієнт лише зберігає й " +
        "повертає його в `/cart/apply`, ніколи не парсить.",
      tags: ["silpo"],
      security: cookieOrBearer,
      requestBody: {
        required: true,
        content: {
          "application/json": { schema: namedSchemas.SilpoCartPreviewRequest },
        },
      },
      responses: {
        "200": {
          description: "`results[]` — по одному на request-item.",
          content: {
            "application/json": {
              schema: namedSchemas.SilpoCartPreviewResponse,
            },
          },
        },
        "400": validationError,
        "401": unauthorized,
        "409": {
          description: "SILPO_NOT_CONNECTED або SILPO_REAUTH_REQUIRED.",
          content: {
            "application/json": { schema: namedSchemas.ApiError },
          },
        },
        "429": {
          description: "SILPO_RATE_LIMITED — забагато preview-запитів поспіль.",
          content: {
            "application/json": { schema: namedSchemas.ApiError },
          },
        },
        "502": {
          description: "SILPO_UPSTREAM_ERROR або SILPO_SCHEMA_DRIFT.",
          content: {
            "application/json": { schema: namedSchemas.ApiError },
          },
        },
        "503": {
          description: "SILPO_DISABLED (kill switch) або SILPO_CONFIG_MISSING.",
          content: {
            "application/json": { schema: namedSchemas.ApiError },
          },
        },
      },
    },
  },
  "/api/silpo/cart/apply": {
    post: {
      summary: "Додати вибрані товари в кошик Сільпо (confirm-before-write)",
      description:
        "Кожен `lagerId` декодується ДО будь-якого мережевого виклику — " +
        "зіпсований токен дає 400 VALIDATION, ніколи не 502/503. Пише " +
        "EXACTLY передані позиції (`addQuantity: false` — replace, не " +
        "accumulate), відповідь = пост-write стан кошика (форма GET " +
        "/api/silpo/cart).",
      tags: ["silpo"],
      security: cookieOrBearer,
      requestBody: {
        required: true,
        content: {
          "application/json": { schema: namedSchemas.SilpoCartApplyRequest },
        },
      },
      responses: {
        "200": {
          description: "Пост-write стан кошика.",
          content: {
            "application/json": { schema: namedSchemas.SilpoCartDto },
          },
        },
        "400": validationError,
        "401": unauthorized,
        "409": {
          description: "SILPO_NOT_CONNECTED або SILPO_REAUTH_REQUIRED.",
          content: {
            "application/json": { schema: namedSchemas.ApiError },
          },
        },
        "429": {
          description: "SILPO_RATE_LIMITED — забагато apply-запитів поспіль.",
          content: {
            "application/json": { schema: namedSchemas.ApiError },
          },
        },
        "502": {
          description: "SILPO_UPSTREAM_ERROR або SILPO_SCHEMA_DRIFT.",
          content: {
            "application/json": { schema: namedSchemas.ApiError },
          },
        },
        "503": {
          description: "SILPO_DISABLED (kill switch) або SILPO_CONFIG_MISSING.",
          content: {
            "application/json": { schema: namedSchemas.ApiError },
          },
        },
      },
    },
  },
  "/api/silpo/cart": {
    get: {
      summary: "Поточний стан кошика Сільпо",
      description:
        "Порожній кошик (немає попереднього пошуку/замовлення) деградує до " +
        "`{items: [], totalKop: 0, cartUrl: null}`, не помилки.",
      tags: ["silpo"],
      security: cookieOrBearer,
      responses: {
        "200": {
          description: "Поточний кошик.",
          content: {
            "application/json": { schema: namedSchemas.SilpoCartDto },
          },
        },
        "401": unauthorized,
        "409": {
          description: "SILPO_NOT_CONNECTED або SILPO_REAUTH_REQUIRED.",
          content: {
            "application/json": { schema: namedSchemas.ApiError },
          },
        },
        "429": {
          description: "SILPO_RATE_LIMITED.",
          content: {
            "application/json": { schema: namedSchemas.ApiError },
          },
        },
        "502": {
          description: "SILPO_UPSTREAM_ERROR або SILPO_SCHEMA_DRIFT.",
          content: {
            "application/json": { schema: namedSchemas.ApiError },
          },
        },
        "503": {
          description: "SILPO_DISABLED (kill switch) або SILPO_CONFIG_MISSING.",
          content: {
            "application/json": { schema: namedSchemas.ApiError },
          },
        },
      },
    },
  },
};
