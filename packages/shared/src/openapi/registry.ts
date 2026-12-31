import { z } from "zod";

import * as schemas from "../schemas/api";
import * as nutritionSchemas from "../schemas/nutrition";
import * as receiptSchemas from "../schemas/receipts";
import * as attachmentSchemas from "../schemas/attachments";
import * as attachmentTableSchemas from "../schemas/attachmentTables";
import * as importSchemas from "../schemas/import";
import * as silpoSchemas from "../schemas/silpo";
import * as reminderSchemas from "../schemas/reminders";
import * as finykSchemas from "../schemas/finyk";
import * as syncSnapshotSchemas from "../schemas/syncSnapshot";

/**
 * Builds OpenAPI 3.1 document from zod-схем у `@sergeant/shared/schemas/api`.
 *
 * Використовує `zod-openapi@6` (нативний `.meta()` API zod v4) — без
 * prototype-патчів і без runtime-augmentation. Кожна named-схема дістає
 * stable component ID через `.meta({ id })`, після чого в OpenAPI
 * `#/components/schemas/<id>` формується автоматично з `$ref`-ом.
 *
 * Caller має імпортувати `./routes` перед викликом, щоб route-каталог
 * зареєструвався у локальному обʼєкті `paths`.
 */

// ────────────────────── Named components (з ID для $ref) ──────────────────────
//
// `.meta({ id })` робить схему named-компонентом у фінальному OpenAPI doc-і.
// id-и зведені в kebab-free PascalCase, бо OpenAPI generators конвертують їх
// у клас-імена SDK (Java/Go/Swift).
const User = schemas.UserSchema.meta({
  id: "User",
  description: "Публічний профіль користувача (повертається з /api/me).",
});
const MeResponse = schemas.MeResponseSchema.meta({
  id: "MeResponse",
  description: "Відповідь на GET /api/me.",
});
const MeDeleteBody = schemas.MeDeleteBodySchema.meta({
  id: "MeDeleteBody",
  description:
    "Тіло DELETE /api/me. Пароль обовʼязковий для акаунтів із credential-входом і безпредметний для OAuth-акаунтів.",
});
const MeDeleteResponse = schemas.MeDeleteResponseSchema.meta({
  id: "MeDeleteResponse",
  description:
    "Відповідь DELETE /api/me. `deletedAt` — коли сервер прийняв прохання; `scheduledPurgeAt` — коли акаунт зникне (30 днів).",
});
const MeDeletionStatusResponse = schemas.MeDeletionStatusResponseSchema.meta({
  id: "MeDeletionStatusResponse",
  description:
    "Відповідь GET /api/me/deletion-status. `pending: false` — акаунт активний, дат немає.",
});
const MeRestoreResponse = schemas.MeRestoreResponseSchema.meta({
  id: "MeRestoreResponse",
  description: "Відповідь POST /api/me/restore — прохання скасоване.",
});
const AvatarPutResponse = schemas.AvatarPutResponseSchema.meta({
  id: "AvatarPutResponse",
  description:
    "Відповідь PUT /api/avatar. `image` — короткий відносний URL, уже записаний у `user.image`.",
});
const AvatarDeleteResponse = schemas.AvatarDeleteResponseSchema.meta({
  id: "AvatarDeleteResponse",
  description: "Відповідь DELETE /api/avatar — ідемпотентно.",
});
const UserProfilePutBody = schemas.UserProfilePutBodySchema.meta({
  id: "UserProfilePutBody",
  description:
    "PUT /api/me/profile request body — write-through профіль/біометрія (migration 115, НЕ oplog-sync).",
});
const UserProfileResponse = schemas.UserProfileResponseSchema.meta({
  id: "UserProfileResponse",
  description:
    "Відповідь GET/PUT /api/me/profile. `profile: {}` / `updatedAt: null` — дефолт, коли рядка ще немає.",
});
const UserPreferences = schemas.UserPreferencesSchema.meta({
  id: "UserPreferences",
  description:
    "Відповідь GET/PATCH /api/me/preferences — налаштування користувача.",
});
const UserPreferencesPatch = schemas.UserPreferencesPatchSchema.meta({
  id: "UserPreferencesPatch",
  description:
    "Тіло PATCH /api/me/preferences — часткове оновлення налаштувань.",
});
const MeExportResponse = schemas.MeExportResponseSchema.meta({
  id: "MeExportResponse",
  description:
    "Відповідь GET /api/me/export — повний експорт даних користувача (GDPR-право на доступ).",
});
const SyncV2PushRequest = schemas.SyncV2PushSchema.meta({
  id: "SyncV2PushRequest",
  description: "Тіло POST /api/v2/sync/push — пачка op-ів per-row op-log sync.",
});
const SyncV2PullQuery = schemas.SyncV2PullSchema.meta({
  id: "SyncV2PullQuery",
  description:
    "Query для GET /api/v2/sync/pull і /stream: `since` (курсор по id) та `limit`.",
});
const SyncV2SnapshotQuery = syncSnapshotSchemas.SyncV2SnapshotQuerySchema.meta({
  id: "SyncV2SnapshotQuery",
  description:
    "Query для GET /api/v2/sync/snapshot: перша сторінка без параметрів; далі `cursor` і `as_of_op_id` з попередньої відповіді, `limit` до 500.",
});
const CspReportBody = schemas.CspReportBodySchema.meta({
  id: "CspReportBody",
  description:
    "POST /api/csp-report — legacy `csp-report`, Reporting-API масив або bare-об'єкт (Safari).",
});
const ManualExpenseCreate = finykSchemas.ManualExpenseCreateSchema.meta({
  id: "ManualExpenseCreate",
  description: "Тіло POST /api/finyk/manual-expenses (сума в копійках).",
});
const ManualExpenseCreateResponse =
  finykSchemas.ManualExpenseCreateResponseSchema.meta({
    id: "ManualExpenseCreateResponse",
    description: "Відповідь 201 POST /api/finyk/manual-expenses.",
  });
const MerchantCategoryResolve = finykSchemas.MerchantCategoryResolveSchema.meta(
  {
    id: "MerchantCategoryResolve",
    description:
      "POST /api/finyk/merchant-categories/resolve: описи й MCC банківських витрат, які автоматика лишила «Іншим».",
  },
);
const MerchantCategoryResolveResponse =
  finykSchemas.MerchantCategoryResolveResponseSchema.meta({
    id: "MerchantCategoryResolveResponse",
    description:
      "Відповідь resolve: версія каталогу і записи в порядку запиту (resolved, pending або skipped).",
  });
const NbuRatesRequest = finykSchemas.NbuRatesRequestSchema.meta({
  id: "NbuRatesRequest",
  description:
    "POST /api/finyk/nbu-rates: пари (числовий код валюти, дата), для яких потрібен курс НБУ.",
});
const NbuRatesResponse = finykSchemas.NbuRatesResponseSchema.meta({
  id: "NbuRatesResponse",
  description:
    "Відповідь nbu-rates: курси лише для пар, де курс є; пара без курсу відсутня.",
});
const ChatRequest = schemas.ChatRequestSchema.meta({
  id: "ChatRequest",
  description:
    "POST /api/chat — Anthropic-чат із tool-results і опційним streaming.",
});
const ChatFirstTurnResponse = schemas.ChatFirstTurnResponseSchema.meta({
  id: "ChatFirstTurnResponse",
  description:
    "POST /api/chat, перший хід: JSON-тіло без `stream` і вміст кадру `final` зі `stream: true`.",
});
const ChatStreamFrame = schemas.ChatStreamFrameSchema.meta({
  id: "ChatStreamFrame",
  description:
    "POST /api/chat зі `stream: true`: один кадр SSE (`data: <json>`), потік закінчує `data: [DONE]`.",
});
const ChatUsageResponse = schemas.ChatUsageResponseSchema.meta({
  id: "ChatUsageResponse",
  description:
    "GET /api/chat/usage — денний Free-tier ліміт AI-чату (PR-42 chat counter).",
});
const RecallMemoryRequest = schemas.RecallMemoryRequestSchema.meta({
  id: "RecallMemoryRequest",
  description:
    "POST /api/ai-memory/recall — semantic-search query body (query + optional topK/sources).",
});
const RecallMemoryResult = schemas.RecallMemoryResultSchema.meta({
  id: "RecallMemoryResult",
  description:
    "Один результат semantic-search-у з ai_memories: id, score (cosine sim) і origin metadata.",
});
const RecallMemoryResponse = schemas.RecallMemoryResponseSchema.meta({
  id: "RecallMemoryResponse",
  description:
    "Відповідь POST /api/ai-memory/recall — масив результатів (може бути порожнім).",
});
const AiMemoryClearResponse = schemas.AiMemoryClearResponseSchema.meta({
  id: "AiMemoryClearResponse",
  description:
    "Відповідь DELETE /api/ai-memory — підтвердження та кількість видалених записів.",
});
const AiMemoryListResponse = schemas.AiMemoryListResponseSchema.meta({
  id: "AiMemoryListResponse",
  description:
    "Відповідь GET /api/ai-memory/list — сторінка фактів памʼяті + keyset-курсор.",
});
const AiMemoryDeleteResponse = schemas.AiMemoryDeleteResponseSchema.meta({
  id: "AiMemoryDeleteResponse",
  description:
    "Відповідь DELETE /api/ai-memory/{id} — ідемпотентна; deleted:false означає, що рядка вже не було.",
});
const AnalyzePhoto = schemas.AnalyzePhotoSchema.meta({
  id: "AnalyzePhoto",
  description: "POST /api/nutrition/analyze-photo — base64 фото страви.",
});
const ProductContributionInput =
  nutritionSchemas.ProductContributionInputSchema.meta({
    id: "ProductContributionInput",
    description:
      "PUT /api/nutrition/contributions/{barcode}: версія продукту автора для спільної бази (значення на 100 г).",
  });
const ProductContributionSaved =
  nutritionSchemas.ProductContributionSavedSchema.meta({
    id: "ProductContributionSaved",
    description: "Внесок збережено; `versionKey` це округлені КБЖВ версії.",
  });
const ProductContributionReported =
  nutritionSchemas.ProductContributionReportedSchema.meta({
    id: "ProductContributionReported",
    description:
      "Скаргу записано; `hidden: true`, якщо версія набрала скарг на приховання.",
  });
const AnalyzeLabelResponse = nutritionSchemas.AnalyzeLabelResponseSchema.meta({
  id: "AnalyzeLabelResponse",
  description:
    "POST /api/nutrition/analyze-label: значення етикетки на 100 г, які прочитала модель.",
});
const RefinePhoto = schemas.RefinePhotoSchema.meta({
  id: "RefinePhoto",
  description: "POST /api/nutrition/refine-photo — Q&A + portion override.",
});
const PhotoFeedback = schemas.PhotoFeedbackSchema.meta({
  id: "PhotoFeedback",
  description:
    "POST /api/nutrition/photo-feedback — версія людини для кадру в датасеті фото страв.",
});
const ParsePantry = schemas.ParsePantrySchema.meta({
  id: "ParsePantry",
  description: "POST /api/nutrition/parse-pantry — вільний текст коморою.",
});
const PantryCategoryResolve = schemas.PantryCategoryResolveSchema.meta({
  id: "PantryCategoryResolve",
  description:
    "POST /api/nutrition/category-cache/resolve: назви товарів, про які питаємо спільний кеш категорій.",
});
const PantryCategoryResolveResponse =
  nutritionSchemas.PantryCategoryResolveResponseSchema.meta({
    id: "PantryCategoryResolveResponse",
    description:
      "Відповідь resolve: версія каталогу і записи в порядку запиту (resolved, pending або skipped).",
  });
const BackupUpload = schemas.BackupUploadSchema.meta({
  id: "BackupUpload",
  description: "POST /api/nutrition/backup-upload — зашифрований blob.",
});
const RecommendRecipes = schemas.RecommendRecipesSchema.meta({
  id: "RecommendRecipes",
  description: "POST /api/nutrition/recommend-recipes.",
});
const DayPlan = schemas.DayPlanSchema.meta({
  id: "DayPlan",
  description: "POST /api/nutrition/day-plan.",
});
const WeekPlan = schemas.WeekPlanSchema.meta({
  id: "WeekPlan",
  description: "POST /api/nutrition/week-plan.",
});
const ShoppingList = schemas.ShoppingListSchema.meta({
  id: "ShoppingList",
  description: "POST /api/nutrition/shopping-list.",
});
const WeeklyDigest = schemas.WeeklyDigestSchema.meta({
  id: "WeeklyDigest",
  description: "POST /api/digest/weekly.",
});
const CoachInsight = schemas.CoachInsightSchema.meta({
  id: "CoachInsight",
  description: "POST /api/coach/insight.",
});
const CoachMemoryPost = schemas.CoachMemoryPostSchema.meta({
  id: "CoachMemoryPost",
  description: "POST /api/coach/memory.",
});
// V1 sync component registrations (`SyncPush` / `SyncPull` /
// `SyncPushAll`) were dropped in PR #076 (storage-roadmap Stage 13)
// — the underlying routes return 410 Gone since 2026-05-06
// (ADR-0047) so advertising the schemas as live endpoint payloads
// was misleading.
const PrivatQuery = schemas.PrivatQuerySchema.meta({
  id: "PrivatQuery",
  description: "Query для GET /api/privat.",
});
const PushRegister = schemas.PushRegisterSchema.meta({
  id: "PushRegister",
  description: "POST /api/push/register — discriminated union web/ios/android.",
});
const PushUnregister = schemas.PushUnregisterSchema.meta({
  id: "PushUnregister",
  description: "POST /api/push/unregister.",
});
const PushSend = schemas.PushSendSchema.meta({
  id: "PushSend",
  description: "Internal /api/push/send (worker).",
});
const PushTestRequest = schemas.PushTestRequestSchema.meta({
  id: "PushTestRequest",
  description: "POST /api/push/test.",
});
const PushSendSummary = schemas.PushSendSummarySchema.meta({
  id: "PushSendSummary",
  description: "Уніфікований summary push fan-out (delivered/cleaned/errors).",
});
const PushTestResponse = schemas.PushTestResponseSchema.meta({
  id: "PushTestResponse",
  description: "POST /api/push/test response.",
});
const FoodSearchQuery = schemas.FoodSearchQuerySchema.meta({
  id: "FoodSearchQuery",
  description: "Query для GET /api/food-search (OpenFoodFacts).",
});
const BarcodeQuery = schemas.BarcodeQuerySchema.meta({
  id: "BarcodeQuery",
  description: "Query для GET /api/barcode (OpenFoodFacts).",
});
const MonoTransactionsQuery = schemas.MonoTransactionsQuerySchema.meta({
  id: "MonoTransactionsQuery",
  description:
    "Query для GET /api/mono/transactions — фільтри from/to/accountId та cursor.",
});
const MonoAccountDto = schemas.MonoAccountDtoSchema.meta({
  id: "MonoAccountDto",
  description:
    "Рядок `mono_accounts` після нормалізації (bigint coerce + masked PAN).",
});
const MonoAccountsResponse = schemas.MonoAccountsResponseSchema.meta({
  id: "MonoAccountsResponse",
  description: "Відповідь GET /api/mono/accounts — масив MonoAccountDto.",
});
const MonoJarDto = schemas.MonoJarDtoSchema.meta({
  id: "MonoJarDto",
  description: "Рядок `mono_jar` після нормалізації (bigint coerce).",
});
const MonoJarsResponse = schemas.MonoJarsResponseSchema.meta({
  id: "MonoJarsResponse",
  description: "Відповідь GET /api/mono/jars — масив MonoJarDto.",
});
const MonoTransactionDto = schemas.MonoTransactionDtoSchema.meta({
  id: "MonoTransactionDto",
  description:
    "Рядок `mono_transactions` після нормалізації (bigint coerce, MCC ж. nullable).",
});
const MonoTransactionsPage = schemas.MonoTransactionsPageSchema.meta({
  id: "MonoTransactionsPage",
  description:
    "Відповідь GET /api/mono/transactions — cursor-paginated `{data, nextCursor}`.",
});
const MonoSyncState = schemas.MonoSyncStateSchema.meta({
  id: "MonoSyncState",
  description:
    "Відповідь GET /api/mono/sync-state — статус інтеграції + лічильники.",
});
const MonoConnectResponse = schemas.MonoConnectResponseSchema.meta({
  id: "MonoConnectResponse",
  description: "Відповідь POST /api/mono/connect — `status: 'active'` literal.",
});
const MonoDisconnectResponse = schemas.MonoDisconnectResponseSchema.meta({
  id: "MonoDisconnectResponse",
  description: "Відповідь POST /api/mono/disconnect — `{ ok: true }`.",
});
const MonoDeleteDataResponse = schemas.MonoDeleteDataResponseSchema.meta({
  id: "MonoDeleteDataResponse",
  description:
    "Відповідь DELETE /api/mono/data — `{ ok, accountsDeleted, transactionsDeleted, jarsDeleted }` (усі лічильники number).",
});
const MonoBackfillResponse = schemas.MonoBackfillResponseSchema.meta({
  id: "MonoBackfillResponse",
  description:
    "Відповідь POST /api/mono/backfill — `status: 'started'` literal.",
});
const MonoBackfillProgress = schemas.MonoBackfillProgressSchema.meta({
  id: "MonoBackfillProgress",
  description:
    "Відповідь GET /api/mono/backfill-progress — поточний стан per-user backfill job.",
});
// ── Silpo MCP integration (walking-skeleton experiment) ──────────────────
// Shapes below describe our OWN normalized storage (`silpo_receipts` /
// `silpo_receipt_items`, migration 121), not the raw MCP tool payload — see
// the docstring in `packages/shared/src/schemas/silpo.ts`.
const SilpoSyncState = silpoSchemas.SilpoSyncStateSchema.meta({
  id: "SilpoSyncState",
  description:
    "Відповідь GET /api/silpo/sync-state — статус інтеграції + лічильники для Settings-картки.",
});
const SilpoDisconnectResponse = silpoSchemas.SilpoDisconnectResponseSchema.meta(
  {
    id: "SilpoDisconnectResponse",
    description:
      "Відповідь POST /api/silpo/disconnect — `{ ok: true }` (mono-патерн: видаляє лише `silpo_connection`).",
  },
);
const SilpoWipeResponse = silpoSchemas.SilpoWipeResponseSchema.meta({
  id: "SilpoWipeResponse",
  description:
    "Відповідь POST /api/silpo/wipe — повне видалення чеків користувача, `deletedReceipts` — лічильник.",
});
const SilpoSyncResult = silpoSchemas.SilpoSyncResultSchema.meta({
  id: "SilpoSyncResult",
  description:
    "Відповідь POST /api/silpo/sync — діагностичні лічильники pull/insert/match ПІСЛЯ спроби синхронізації.",
});
const SilpoReceiptItemDto = silpoSchemas.SilpoReceiptItemDtoSchema.meta({
  id: "SilpoReceiptItemDto",
  description:
    "Рядок `silpo_receipt_items` після нормалізації (bigint coerce: `id`, `priceKop`).",
});
const SilpoReceiptSummaryDto = silpoSchemas.SilpoReceiptSummaryDtoSchema.meta({
  id: "SilpoReceiptSummaryDto",
  description:
    "Рядок `silpo_receipts` без line items (bigint coerce: `totalKop`); `transactionId: null` — перше-класний стан «чек без транзакції».",
});
const SilpoReceiptDetailDto = silpoSchemas.SilpoReceiptDetailDtoSchema.meta({
  id: "SilpoReceiptDetailDto",
  description: "SilpoReceiptSummaryDto + масив SilpoReceiptItemDto.",
});
const SilpoReceiptsPage = silpoSchemas.SilpoReceiptsPageSchema.meta({
  id: "SilpoReceiptsPage",
  description:
    "Відповідь GET /api/silpo/receipts — cursor-paginated `{data, nextCursor}`.",
});
const SilpoReceiptsQuery = silpoSchemas.SilpoReceiptsQuerySchema.meta({
  id: "SilpoReceiptsQuery",
  description:
    "Query для GET /api/silpo/receipts — limit (coerced), cursor, опційний transactionId для точкового пошуку привʼязаного чека.",
});
// ── Silpo cart (Track G — MCP write path) ─────────────────────────────────
const SilpoCartPreviewRequest = silpoSchemas.SilpoCartPreviewRequestSchema.meta(
  {
    id: "SilpoCartPreviewRequest",
    description:
      "Тіло POST /api/silpo/cart/preview — `{items: [{name, quantity?}]}` (1..100).",
  },
);
const SilpoCartPreviewResponse =
  silpoSchemas.SilpoCartPreviewResponseSchema.meta({
    id: "SilpoCartPreviewResponse",
    description:
      "Відповідь POST /api/silpo/cart/preview — по одному result на запитаний рядок, у порядку запиту.",
  });
const SilpoCartApplyRequest = silpoSchemas.SilpoCartApplyRequestSchema.meta({
  id: "SilpoCartApplyRequest",
  description:
    "Тіло POST /api/silpo/cart/apply — `{selections: [{lagerId, quantity}]}` (1..100); `lagerId` — опаковий токен з preview.",
});
const SilpoCartDto = silpoSchemas.SilpoCartDtoSchema.meta({
  id: "SilpoCartDto",
  description:
    "Відповідь GET /api/silpo/cart і POST /api/silpo/cart/apply — поточний стан кошика Сільпо.",
});

const Pagination = schemas.PaginationSchema.meta({
  id: "Pagination",
  description:
    "Стандартні query-params для list-endpoints (limit/offset, coerced).",
});
const WaitlistSubmit = schemas.WaitlistSubmitSchema.meta({
  id: "WaitlistSubmit",
  description:
    "POST /api/v1/waitlist — sign-up на майбутній Pro-тір (Phase 0 monetization).",
});
const WaitlistSubmitResponse = schemas.WaitlistSubmitResponseSchema.meta({
  id: "WaitlistSubmitResponse",
  description:
    "Відповідь на POST /api/v1/waitlist — `created` розрізняє новий запис vs duplicate.",
});
const FeedbackSubmit = schemas.FeedbackSubmitSchema.meta({
  id: "FeedbackSubmit",
  description:
    "POST /api/v1/feedback — in-app віджет фідбеку (головний багрепорт-канал бети).",
});
const FeedbackSubmitResponse = schemas.FeedbackSubmitResponseSchema.meta({
  id: "FeedbackSubmitResponse",
  description:
    "Відповідь на POST /api/v1/feedback — `id` рядка у feedback_entries (bigint скоерсено в number).",
});
const ChatReminderCreate = reminderSchemas.ChatReminderCreateSchema.meta({
  id: "ChatReminderCreate",
  description:
    "POST /api/reminders — одноразове нагадування: текст 1..280 і абсолютний момент `due_at` (ISO з поясом).",
});
const ChatReminder = reminderSchemas.ChatReminderDtoSchema.meta({
  id: "ChatReminder",
  description:
    "Нагадування: id (uuid-рядок), дати ISO-рядками, status pending|sent|cancelled.",
});
const ChatReminderCreateResponse =
  reminderSchemas.ChatReminderCreateResponseSchema.meta({
    id: "ChatReminderCreateResponse",
    description:
      "Відповідь POST /api/reminders: `reminder` і `push_ready` (false — немає жодної push-підписки).",
  });
const ChatReminderListResponse =
  reminderSchemas.ChatReminderListResponseSchema.meta({
    id: "ChatReminderListResponse",
    description: "Відповідь GET /api/reminders: власні нагадування за часом.",
  });
const ChatReminderCancelResponse =
  reminderSchemas.ChatReminderCancelResponseSchema.meta({
    id: "ChatReminderCancelResponse",
    description:
      "Відповідь DELETE /api/reminders/:id: нагадування зі status cancelled.",
  });
const BillingCheckoutRequest = schemas.BillingCheckoutRequestSchema.meta({
  id: "BillingCheckoutRequest",
  description: "POST /api/billing/checkout — Stripe Checkout session request.",
});
const BillingCheckoutResponse = schemas.BillingCheckoutResponseSchema.meta({
  id: "BillingCheckoutResponse",
  description:
    "Відповідь Stripe Checkout MVP: session id, redirect URL, test/live mode.",
});
const BillingStatusResponse = schemas.BillingStatusResponseSchema.meta({
  id: "BillingStatusResponse",
  description:
    "Поточний subscription state користувача, серіалізований з subscriptions (m056), плюс знімок доступу `access` (стан free/trial/pro/grace, фічі реєстру, тижневі лічильники).",
});
const BillingPortalResponse = schemas.BillingPortalResponseSchema.meta({
  id: "BillingPortalResponse",
  description:
    "Відповідь POST /api/billing/portal: short-lived redirect URL у Stripe Customer Portal.",
});
const BillingCancelResponse = schemas.BillingCancelResponseSchema.meta({
  id: "BillingCancelResponse",
  description:
    "Відповідь POST /api/billing/cancel — власне скасування Pro (LiqPay/Plata не мають Customer Portal).",
});
const BillingCheckoutConflictCode =
  schemas.BillingCheckoutConflictCodeSchema.meta({
    id: "BillingCheckoutConflictCode",
    description:
      "Значення `code` у 409-відповіді POST /api/billing/checkout: ALREADY_SUBSCRIBED (є діючий платний ентайтлмент) або CHECKOUT_PENDING (є непідтверджений Plata-checkout молодший за годину).",
  });
const ManualAccessRequest = schemas.ManualAccessRequestSchema.meta({
  id: "ManualAccessRequest",
  description:
    "POST /api/billing/manual-access — запит ручного Premium з пейволу: поверхня пейволу і контекст сторінки.",
});
const ManualAccessResponse = schemas.ManualAccessResponseSchema.meta({
  id: "ManualAccessResponse",
  description:
    "Відповідь POST /api/billing/manual-access: запит записано, `requestedAt` — час запису.",
});
const ManualAccessConflictCode = schemas.ManualAccessConflictCodeSchema.meta({
  id: "ManualAccessConflictCode",
  description:
    "Значення `code` у 409-відповіді POST /api/billing/manual-access: MANUAL_ACCESS_ALREADY_REQUESTED (акаунт уже просив), MANUAL_ACCESS_NOT_NEEDED (стан доступу не free), MANUAL_ACCESS_CLOSED (оплату увімкнено або Telegram не налаштовано).",
});
const BillingProvidersResponse = schemas.BillingProvidersResponseSchema.meta({
  id: "BillingProvidersResponse",
  description:
    "GET /api/billing/providers — payment-провайдери, доступні юзеру (UA → liqpay/plata; інші → stripe).",
});
const TranscribeQuery = schemas.TranscribeQuerySchema.meta({
  id: "TranscribeQuery",
  description:
    "Query для POST /api/transcribe (Groq Whisper proxy): мова + prompt.",
});
const TranscribeResponse = schemas.TranscribeResponseSchema.meta({
  id: "TranscribeResponse",
  description:
    "Відповідь на POST /api/transcribe — розпізнаний текст + тривалість аудіо.",
});
const SpeechRequest = schemas.SpeechRequestSchema.meta({
  id: "SpeechRequest",
  description:
    "POST /api/speech — текст відповіді чату для озвучки голосом ElevenLabs.",
});
const WebVitalsPayload = schemas.WebVitalsPayloadSchema.meta({
  id: "WebVitalsPayload",
  description:
    "POST /api/metrics/web-vitals — батч Core Web Vitals (LCP/INP/FCP/TTFB/CLS).",
});

// ─────────────── Вкладення чату (/api/chat/attachments/*) ───────────────
const AttachmentRecognizeRequest =
  attachmentSchemas.AttachmentRecognizeRequestSchema.meta({
    id: "AttachmentRecognizeRequest",
    description:
      "POST /api/chat/attachments/recognize — до 10 картинок base64, 20 МБ на пачку.",
  });
const AttachmentRecognizeResponse =
  attachmentSchemas.AttachmentRecognizeResponseSchema.meta({
    id: "AttachmentRecognizeResponse",
    description:
      "Записи конверта `{kind, sourceApp, files, confidence, status, data, checks}`; нічого не записано.",
  });
const AttachmentTableRequest =
  attachmentTableSchemas.AttachmentTableRequestSchema.meta({
    id: "AttachmentTableRequest",
    description:
      "POST /api/chat/attachments/table — один CSV чи XLSX base64, до 5 МБ.",
  });
const AttachmentTableResponse =
  attachmentTableSchemas.AttachmentTableResponseSchema.meta({
    id: "AttachmentTableResponse",
    description:
      "Шапка, рядки даних і мапа колонок; `source: strong` означає, що моделі не було.",
  });

// ────────────────────── Чек-скан v1 (/api/finyk/receipts/*) ───────────────
const ReceiptLookupRequest = receiptSchemas.ReceiptLookupRequestSchema.meta({
  id: "ReceiptLookupRequest",
  description:
    "POST /api/finyk/receipts/lookup — опакові поля QR фіскального чека ДПС.",
});
const ReceiptAnalyzeRequest = receiptSchemas.ReceiptAnalyzeRequestSchema.meta({
  id: "ReceiptAnalyzeRequest",
  description:
    "POST /api/finyk/receipts/analyze — base64 фото чека (vision fallback).",
});
const ReceiptDraftResponse = receiptSchemas.ReceiptDraftResponseSchema.meta({
  id: "ReceiptDraftResponse",
  description:
    "Відповідь lookup/analyze — чернетка чека БЕЗ запису в БД (`source: 'dps'|'vision'`).",
});
const ReceiptSaveRequest = receiptSchemas.ReceiptSaveRequestSchema.meta({
  id: "ReceiptSaveRequest",
  description:
    "POST /api/finyk/receipts — відредагований draft + category. Опційний " +
    "`clientScanId` (uuid) — ідемпотентність retry для vision-чеків без fiscalNum.",
});
const ReceiptSaveResponse = receiptSchemas.ReceiptSaveResponseSchema.meta({
  id: "ReceiptSaveResponse",
  description:
    "Відповідь save — 201 (новий) або 200 + alreadyExists:true (ідемпотентний повтор).",
});
const ReceiptGetResponse = receiptSchemas.ReceiptGetResponseSchema.meta({
  id: "ReceiptGetResponse",
  description: "Відповідь GET /api/finyk/receipts/{id}.",
});
const ReceiptPantryAppliedResponse =
  receiptSchemas.ReceiptPantryAppliedResponseSchema.meta({
    id: "ReceiptPantryAppliedResponse",
    description:
      "Відповідь POST /api/finyk/receipts/{id}/pantry-applied: момент першого застосування чека до комори.",
  });

const ReceiptBankMatchesResponse =
  receiptSchemas.ReceiptBankMatchesResponseSchema.meta({
    id: "ReceiptBankMatchesResponse",
    description:
      "Відповідь GET /api/finyk/receipts/bank-matches: чеки, ручні витрати яких схожі на пізнішу операцію банку.",
  });
const ReceiptBankDecisionRequest =
  receiptSchemas.ReceiptBankDecisionRequestSchema.meta({
    id: "ReceiptBankDecisionRequest",
    description:
      "POST /api/finyk/receipts/{id}/bank-match: та сама покупка чи дві різні, разом із версією витрати.",
  });
const ReceiptBankUndoRequest = receiptSchemas.ReceiptBankUndoRequestSchema.meta(
  {
    id: "ReceiptBankUndoRequest",
    description: "POST /api/finyk/receipts/{id}/bank-match/undo.",
  },
);
const ReceiptBankDecisionResponse =
  receiptSchemas.ReceiptBankDecisionResponseSchema.meta({
    id: "ReceiptBankDecisionResponse",
    description: "Куди чек привʼязано після відповіді чи скасування.",
  });

// ────────────────────── Масове ведення (/api/finyk/import/*) ──────────────
const ImportScreenshotAnalyzeRequest =
  importSchemas.ImportScreenshotAnalyzeRequestSchema.meta({
    id: "ImportScreenshotAnalyzeRequest",
    description:
      "POST /api/finyk/import/screenshot/analyze — base64 скрін банкінгу.",
  });
const ImportScreenshotAnalyzeResponse =
  importSchemas.ImportScreenshotAnalyzeResponseSchema.meta({
    id: "ImportScreenshotAnalyzeResponse",
    description: "Відповідь screenshot/analyze — draft rows[] БЕЗ запису в БД.",
  });
const ImportStatementPreviewRequest =
  importSchemas.ImportStatementPreviewRequestSchema.meta({
    id: "ImportStatementPreviewRequest",
    description:
      "POST /api/finyk/import/statement/preview — рівно одне з csv_text (готовий текст) чи file_base64 (сам файл: XLSX, HTML-таблиця під іменем .xls, CSV у будь-якому кодуванні) + опційний column mapping.",
  });
const ImportStatementPreviewResponse =
  importSchemas.ImportStatementPreviewResponseSchema.meta({
    id: "ImportStatementPreviewResponse",
    description:
      "Відповідь statement/preview — discriminated за needsMapping " +
      "(profile+rows+skipped, АБО headers+sampleRows для ручного column-mapper).",
  });
const ImportCommitRequest = importSchemas.ImportCommitRequestSchema.meta({
  id: "ImportCommitRequest",
  description:
    "POST /api/finyk/import/commit — вибрані/відредаговані rows (1..5000).",
});
const ImportCommitResponse = importSchemas.ImportCommitResponseSchema.meta({
  id: "ImportCommitResponse",
  description:
    "Відповідь commit — batchId + created/linked + skipped{monoMatched,duplicate}.",
});
const ImportBatchGetResponse = importSchemas.ImportBatchGetResponseSchema.meta({
  id: "ImportBatchGetResponse",
  description: "Відповідь GET /api/finyk/import/batches/{id}.",
});
const ImportBatchUndoResponse =
  importSchemas.ImportBatchUndoResponseSchema.meta({
    id: "ImportBatchUndoResponse",
    description:
      "Відповідь DELETE /api/finyk/import/batches/{id} — undo, " +
      "ідемпотентний (tombstoned:0 на повторний виклик).",
  });

/**
 * Канонічний shape body-помилки, який віддає `apps/server/src/http/errorHandler.ts`
 * на всі 4xx/5xx відповіді через `AppError`-ієрархію (parseBody/parseQuery, auth,
 * rate-limit, generic operational/programmer errors).
 *
 * Поля:
 *  - `error` / `message` — людинозчитуваний текст. Дублюються свідомо: прямі
 *    `fetch`-споживачі історично читають `error`, better-fetch (Better Auth
 *    клієнт) читає `message`. Збігаються за значенням (див. errorHandler.ts:101).
 *  - `code` — стабільний machine-readable код (`VALIDATION`, `RATE_LIMIT`,
 *    `BAD_REQUEST`, `INTERNAL`, …).
 *  - `requestId` — кореляційний ID, опційний (можлива відсутність до того, як
 *    request-id middleware відпрацював; JSON.stringify пропускає `undefined`).
 *  - `details` — surfaced лише для operational помилок із `cause: { details }`
 *    (типовий шлях `parseBody`/`parseQuery`). На 5xx відсутній за політикою
 *    no-cause-leak (errorHandler.ts:106).
 */
const ApiError = z
  .object({
    error: z.string(),
    message: z.string(),
    code: z.string(),
    requestId: z.string().optional(),
    details: z
      .array(z.object({ path: z.string(), message: z.string() }))
      .optional(),
  })
  .meta({
    id: "ApiError",
    description:
      "Канонічна shape body-помилки від `errorHandler` (4xx/5xx через AppError-ієрархію).",
  });

/**
 * Каталог: routePath → spec для кожного endpoint-а.
 *
 * Експортуємо як одну функцію (а не глобальний side-effect-imports),
 * щоб тести могли мати чисту свіжу копію.
 */
export const namedSchemas = {
  User,
  MeResponse,
  MeDeleteBody,
  MeDeleteResponse,
  MeDeletionStatusResponse,
  MeRestoreResponse,
  AvatarPutResponse,
  AvatarDeleteResponse,
  UserProfilePutBody,
  UserProfileResponse,
  UserPreferences,
  UserPreferencesPatch,
  MeExportResponse,
  SyncV2PushRequest,
  SyncV2PullQuery,
  SyncV2SnapshotQuery,
  CspReportBody,
  ManualExpenseCreate,
  ManualExpenseCreateResponse,
  MerchantCategoryResolve,
  MerchantCategoryResolveResponse,
  NbuRatesRequest,
  NbuRatesResponse,
  ChatRequest,
  ChatFirstTurnResponse,
  ChatStreamFrame,
  ChatUsageResponse,
  RecallMemoryRequest,
  RecallMemoryResult,
  RecallMemoryResponse,
  AiMemoryClearResponse,
  AiMemoryListResponse,
  AiMemoryDeleteResponse,
  AnalyzePhoto,
  ProductContributionInput,
  ProductContributionSaved,
  ProductContributionReported,
  AnalyzeLabelResponse,
  RefinePhoto,
  PhotoFeedback,
  ParsePantry,
  PantryCategoryResolve,
  PantryCategoryResolveResponse,
  BackupUpload,
  RecommendRecipes,
  DayPlan,
  WeekPlan,
  ShoppingList,
  WeeklyDigest,
  CoachInsight,
  CoachMemoryPost,
  PrivatQuery,
  PushRegister,
  PushUnregister,
  PushSend,
  PushTestRequest,
  PushSendSummary,
  PushTestResponse,
  FoodSearchQuery,
  BarcodeQuery,
  MonoTransactionsQuery,
  MonoAccountDto,
  MonoAccountsResponse,
  MonoJarDto,
  MonoJarsResponse,
  MonoTransactionDto,
  MonoTransactionsPage,
  MonoSyncState,
  MonoConnectResponse,
  MonoDisconnectResponse,
  MonoDeleteDataResponse,
  MonoBackfillResponse,
  MonoBackfillProgress,
  SilpoSyncState,
  SilpoDisconnectResponse,
  SilpoWipeResponse,
  SilpoSyncResult,
  SilpoReceiptItemDto,
  SilpoReceiptSummaryDto,
  SilpoReceiptDetailDto,
  SilpoReceiptsPage,
  SilpoReceiptsQuery,
  SilpoCartPreviewRequest,
  SilpoCartPreviewResponse,
  SilpoCartApplyRequest,
  SilpoCartDto,
  Pagination,
  WaitlistSubmit,
  WaitlistSubmitResponse,
  FeedbackSubmit,
  FeedbackSubmitResponse,
  ChatReminderCreate,
  ChatReminder,
  ChatReminderCreateResponse,
  ChatReminderListResponse,
  ChatReminderCancelResponse,
  BillingCheckoutRequest,
  BillingCheckoutResponse,
  BillingStatusResponse,
  BillingPortalResponse,
  BillingCancelResponse,
  BillingCheckoutConflictCode,
  BillingProvidersResponse,
  ManualAccessRequest,
  ManualAccessResponse,
  ManualAccessConflictCode,
  TranscribeQuery,
  TranscribeResponse,
  SpeechRequest,
  WebVitalsPayload,
  ReceiptLookupRequest,
  ReceiptAnalyzeRequest,
  ReceiptDraftResponse,
  AttachmentRecognizeRequest,
  AttachmentRecognizeResponse,
  AttachmentTableRequest,
  AttachmentTableResponse,
  ReceiptSaveRequest,
  ReceiptSaveResponse,
  ReceiptGetResponse,
  ReceiptPantryAppliedResponse,
  ReceiptBankMatchesResponse,
  ReceiptBankDecisionRequest,
  ReceiptBankUndoRequest,
  ReceiptBankDecisionResponse,
  ImportScreenshotAnalyzeRequest,
  ImportScreenshotAnalyzeResponse,
  ImportStatementPreviewRequest,
  ImportStatementPreviewResponse,
  ImportCommitRequest,
  ImportCommitResponse,
  ImportBatchGetResponse,
  ImportBatchUndoResponse,
  ApiError,
} as const;
