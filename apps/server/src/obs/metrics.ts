import client from "prom-client";

// Registry, DB-pool gauges, build-info, and helpers live in `./metrics/registry.js`.
// HTTP/DB-query/domain metric families live in `./metrics/{http,db-query,domain}.js`;
// sync + BullMQ-job metrics in `./metrics/{sync,jobs}.js`.
// The public import path `../obs/metrics.js` is preserved via the re-exports below.
import { register } from "./metrics/registry.js";

export {
  httpRequestsTotal,
  httpRequestDurationMs,
  httpErrorsTotal,
  httpInFlight,
} from "./metrics/http.js";
export {
  dbQueryDurationMs,
  dbErrorsTotal,
  dbSlowQueriesTotal,
  securityRoomUnreachableTotal,
} from "./metrics/db-query.js";
export {
  aiTokensTotal,
  aiCostEstimateUsd,
  openRouterNoEndpointsTotal,
  initOpenRouterNoEndpointsSeries,
  chatSynthesisEmptyRetryTotal,
  initChatSynthesisEmptyRetrySeries,
  infraMonthlyCostUsd,
  voyageDailyBudgetUsd,
  anthropicPromptCacheHitTotal,
  chatToolInvocationsTotal,
  chatToolResultTruncatedTotal,
  chatToolIterationCapHitTotal,
  nutritionPhotoRejectedTotal,
  chatPromptInjectionAttemptTotal,
  chatPromptInjectionShadowTotal,
  chatNumberVerifyTotal,
  chatNumberTokensTotal,
  chatNumberHoldMs,
  aiQuotaBlocksTotal,
  aiCostConsumedTotal,
  aiQuotaFailOpenTotal,
  aiQuotaCircuitOpenTotal,
  transcribeUsdCapEventsTotal,
  speechUsdCapEventsTotal,
  syncConflictsTotal,
  pushSendsTotal,
  barcodeLookupsTotal,
  externalHttpRequestsTotal,
  externalHttpDurationMs,
} from "./metrics/domain.js";

// ───────────────────────── Auth ───────────────────────────────
export const authAttemptsTotal = new client.Counter({
  name: "auth_attempts_total",
  help: "Auth attempts by operation and outcome",
  // op=sign_in|sign_up|forget_password|reset_password|session_check|signout
  // outcome=ok|bad_credentials|rate_limited|invalid|error|hit|miss
  labelNames: ["op", "outcome"],
  registers: [register],
});

export const authSessionLookupDurationMs = new client.Histogram({
  name: "auth_session_lookup_duration_ms",
  help: "Duration of better-auth session resolution in ms",
  labelNames: ["outcome"], // hit|miss|error
  buckets: [1, 5, 10, 25, 50, 100, 250, 500, 1000],
  registers: [register],
});

/**
 * M13 — session-lookup failures observed inside `requireSession*`
 * middleware (i.e. `getSessionUser` threw, not just "no session").
 *
 * `variant`: `require` | `require_soft` — which middleware caught.
 * `mode`:    `soft_swallowed` (early per-request failure, mapped to 401)
 *          | `loud_503` (consecutive failures crossed the circuit-breaker
 *            threshold, surfaced to the client as 503 instead of 401).
 *
 * Soft-swallowed failures historically masked real outages because clients
 * (notably the push service-worker) saw them as "you are not signed in"
 * and retried forever. The circuit-breaker re-emits them as 503 once they
 * become persistent so dashboards / alerts can fire.
 *
 * See `docs/security/hardening/M13-require-session-soft-loud-fail.md`.
 */
export const authSessionLookupFailureTotal = new client.Counter({
  name: "auth_session_lookup_failure_total",
  help: "Session-lookup failures inside requireSession*: getSessionUser threw rather than returning null",
  labelNames: ["variant", "mode"],
  registers: [register],
});

/**
 * H4 — кількість прочитань `account.{accessToken,refreshToken,idToken}`
 * row-ів, чий ciphertext був зашифрований не поточною версією ключа
 * (тобто потребує re-encrypt-у на наступному OAuth-refresh-і). Дозволяє
 * під час rotation moніторити `сума(stale) → 0` перед тим, як прибрати
 * старий ключ із `BETTER_AUTH_TOKEN_ENC_KEYS`.
 */
export const authTokenLazyReencryptTotal = new client.Counter({
  name: "auth_token_lazy_reencrypt_total",
  help: "Reads of OAuth token rows still encrypted under a non-current key version (H4 rotation gauge)",
  // field=accessToken|refreshToken|idToken; row_version=stringified key version
  labelNames: ["field", "row_version"],
  registers: [register],
});

// ───────────────────────── Rate limit ─────────────────────────
export const rateLimitHitsTotal = new client.Counter({
  name: "rate_limit_hits_total",
  help: "Rate limit decisions by key and outcome",
  labelNames: ["key", "outcome"], // outcome=allowed|blocked
  registers: [register],
});

/**
 * Total cost (token-equivalents) consumed by accepted requests, summed
 * per rate-limit `key`. The default cost is 1, so for routes without a
 * `cost(req)` override this counter advances 1-for-1 with
 * `rate_limit_hits_total{outcome="allowed"}`. For heavy AI routes
 * (`api:chat`, `nutrition:analyze-photo`, …) the counter advances by the
 * configured cost so dashboards see the actual budget burn.
 *
 * Prometheus query for the diagnostic's `rate_limit_p95_consumed_per_user`
 * intent (per-user p95 cost over a 5-minute window):
 *
 *   histogram_quantile(0.95,
 *     sum by (le, key) (
 *       rate(rate_limit_cost_total[5m])
 *     )
 *   )
 *
 * (User-level dimension comes from the `subject` baked into the bucket
 * key on the application side; surfacing it as a Prom label would
 * cardinality-explode the series.)
 */
export const rateLimitCostTotal = new client.Counter({
  name: "rate_limit_cost_total",
  help: "Total rate-limit cost (token-equivalents) consumed by accepted requests, by key. Default 1 per call; AI streams configure higher costs via RateLimitOptions.cost.",
  labelNames: ["key"],
  registers: [register],
});

/**
 * Counts how often the rate-limit middleware was forced into degraded
 * mode (both Redis AND Postgres unreachable, leaving only the per-process
 * in-memory bucket). `mode` records what the middleware did from there:
 *   - `inmem`  — `failMode === "open"`: served via in-memory bucket
 *     (per-replica, NOT global — sustained `inmem` on multi-replica deploys
 *     means the effective limit is `N×limit`).
 *   - `closed` — `failMode === "closed"`: refused with 503 because the
 *     route was tagged security-sensitive (e.g. `/api/auth/*`).
 *
 * Alert when `rate(rate_limit_degraded_total{mode="inmem"}[5m]) > 0`
 * sustained — a degraded production limiter is **always** an obs event,
 * not a steady-state.
 */
export const rateLimitDegradedTotal = new client.Counter({
  name: "rate_limit_degraded_total",
  help: "Rate-limit middleware fell through to in-memory or refused (503) because Redis+Postgres were unavailable",
  labelNames: ["key", "mode"], // mode=inmem|closed
  registers: [register],
});

// ───────────────────────── Circuit Breaker ────────────────────
export const circuitBreakerState = new client.Gauge({
  name: "circuit_breaker_state",
  help: "Circuit breaker state (0=closed, 1=open, 2=half-open)",
  labelNames: ["name"], // name=anthropic|external_api|...
  registers: [register],
});

export const circuitBreakerTripsTotal = new client.Counter({
  name: "circuit_breaker_trips_total",
  help: "Circuit breaker state transitions",
  labelNames: ["name", "from", "to"], // from/to=closed|open|half-open
  registers: [register],
});

// ───────────────────────── Application errors ─────────────────
export const appErrorsTotal = new client.Counter({
  name: "app_errors_total",
  help: "Application errors surfaced by errorHandler",
  // kind=operational|programmer; status=400..599; code=VALIDATION|UNAUTHORIZED|...
  labelNames: ["kind", "status", "code", "module"],
  registers: [register],
});

export const unhandledRejectionsTotal = new client.Counter({
  name: "unhandled_rejections_total",
  help: "Process-level unhandled promise rejections",
  registers: [register],
});

export const uncaughtExceptionsTotal = new client.Counter({
  name: "uncaught_exceptions_total",
  help: "Process-level uncaught exceptions",
  registers: [register],
});

// ───────────────────────── AI ─────────────────────────────────
export const aiRequestsTotal = new client.Counter({
  name: "ai_requests_total",
  help: "AI requests by provider/model/endpoint/outcome",
  // endpoint=analyze-photo|refine-photo|chat|coach|day-plan|...
  // outcome=ok|rate_limited|timeout|error|bad_response
  labelNames: ["provider", "model", "endpoint", "outcome"],
  registers: [register],
});

export const aiRequestDurationMs = new client.Histogram({
  name: "ai_request_duration_ms",
  help: "AI request duration in ms",
  // outcome=ok|rate_limited|timeout|error|bad_response — дзеркалить
  // `aiRequestsTotal`, щоб у Grafana можна було обчислити p95 latency окремо
  // для error-шляхів (раніше latency error-шляху "розбавляла" ok-латенцію).
  labelNames: ["provider", "model", "endpoint", "outcome"],
  buckets: [100, 250, 500, 1000, 2500, 5000, 10000, 20000, 30000, 60000],
  registers: [register],
});

/**
 * Час до ПЕРШОГО токена стріму (TTFT), мс.
 *
 * `ai_request_duration_ms` вище міряє стрім ЦІЛКОМ — від запиту до
 * останньої події. Для чату це не те число, яке відчуває людина: вона
 * дивиться на порожній екран рівно доти, доки не приїде перший фрагмент.
 *
 * До цієї метрики TTFT не міряли ніде в ран-таймі — єдиний замір жив в
 * офлайн-скрипті `scripts/stream-check.ts` (знахідка з
 * `docs/work/specs/audits/ai-testing-2026-08-25.md`, § Телеметрія).
 *
 * ЧОГО ВОНА НЕ НАКРИВАЄ. Лише тур синтезу після tool-результатів — єдиний,
 * що стрімиться. Перший хід чату не стрімиться взагалі, тож у цих серіях
 * його немає, і порожнеча тут не означає «швидко». SLO `apps/server/AGENTS.md`
 * з 2026-09-02 розділено на два саме через це: перший токен — тут, повна
 * відповідь першого ходу — у `chat_first_turn_phase_ms{phase="total"}`
 * нижче.
 *
 * Бакети щільніші за `ai_request_duration_ms` у зоні до 2 с: саме там
 * проходить межа SLO, і саме там різниця між моделями вирішальна
 * (заміряно: flash-lite 365 мс, haiku-4.5 954 мс, sonnet-5 5586 мс).
 */
export const aiFirstTokenMs = new client.Histogram({
  name: "ai_first_token_ms",
  help: "Time to first streamed token in ms",
  labelNames: ["provider", "model", "endpoint"],
  buckets: [100, 250, 500, 750, 1000, 1500, 2000, 3000, 5000, 10000, 30000],
  registers: [register],
});

/**
 * Фази ПЕРШОГО ходу чату, мс. Одна серія на фазу.
 *
 * Чому окрема метрика, хоча `ai_first_token_ms` вище нібито про те саме.
 * До 2026-11-18 перший хід `/api/chat` не стрімився взагалі; з того дня веб
 * просить `stream: true` (`chatFirstTurnStream.ts`), а старі клієнти й далі
 * отримують JSON. В обох шляхах `ai_first_token_ms` першого ходу не бачить,
 * бо живе в `streamAnthropicToSse` (тур синтезу); час до першого видимого
 * знаку стрімового першого ходу міряє `chat_first_turn_first_visible_ms`
 * нижче, а ця метрика — повну відповідь в обох шляхах. До того ж її відлік починається з
 * `streamStartedAtMs` — моменту, коли upstream УЖЕ відповів заголовками, —
 * тобто вона міряє латентність токенів моделі, а не очікування людини.
 * Розбір: AI-2 у `docs/work/specs/audits/2026-09-01-product-audit/findings.md`.
 *
 * Питання, на яке метрика відповідає: із 6,7 с медіани очікування скільки
 * наше, а скільки провайдера. `pre_upstream` міряє все від входу в handler
 * до виклику моделі — включно з парсингом і валідацією, не лише з
 * переліченими кроками. Тому `pre_upstream` мінус сума решти фаз — це
 * НЕврахована робота, і саме ця різниця ловить кроки, які ми забули
 * назвати. Без неї «все інше швидко» лишалось би припущенням.
 *
 * Фази: `session` · `counterparties` · `correlations` · `rag` ·
 * `preferences` · `pre_upstream` · `upstream` · `total`.
 *
 * `total` — окрема серія, а не сума решти, бо p95 суми не дорівнює сумі p95.
 * Саме вона несе SLO першого ходу (`apps/server/AGENTS.md`): обіцянка, яку
 * нічим не поміряти, і є та сама вада, через яку SLO про перший токен
 * протримався так довго.
 *
 * Бакети навмисно рідкі (9 замість 11–15 у сусідів): 8 фаз × 12 серій уже
 * дають ~96 семплів на скрейп при поточних ~250 усього, і густіша сітка
 * коштувала б більше, ніж додала б точності — межі тут вирішують порядки
 * (десятки мс на point-lookup проти секунд на upstream), не десятки мс.
 */
export const chatFirstTurnPhaseMs = new client.Histogram({
  name: "chat_first_turn_phase_ms",
  help: "Duration of each serial phase of the first chat turn (JSON or streamed), ms",
  labelNames: ["phase"],
  buckets: [5, 25, 100, 250, 500, 1000, 2000, 5000, 15000],
  registers: [register],
});

/**
 * Від входу в handler до першого ВИДИМОГО знаку першого ходу, мс (С-1 (а),
 * спека `hubchat-first-turn-stream.md`): кадр `{ tool }` (ранній підпис
 * кроку) або `{ t }` (перший шматок тексту). `kind` — що побачили першим,
 * `source` — модель чи кеш відповіді. Пишеться лише на стрімовому шляху;
 * повну відповідь далі міряє `chat_first_turn_phase_ms{phase="total"}`.
 * Ціль ще не ратифіковано: спершу замір (`pnpm eval:stream --first-turn`).
 */
export const chatFirstTurnFirstVisibleMs = new client.Histogram({
  name: "chat_first_turn_first_visible_ms",
  help: "Time from chat handler entry to the first visible frame of a streamed first turn, ms",
  labelNames: ["kind", "source"],
  buckets: [250, 500, 1000, 1500, 2000, 3000, 5000, 8000, 12000, 30000],
  registers: [register],
});

/**
 * Тихі повторні спроби стрімового першого ходу — до першого видимого кадру,
 * поки людина ще нічого не бачила. `reason`: `stall` (немає жодного кадру за
 * бюджет спроби), `network`, `status` (429/5xx від провайдера).
 */
export const chatFirstTurnSilentRetryTotal = new client.Counter({
  name: "chat_first_turn_silent_retry_total",
  help: "Silent upstream retries of a streamed first chat turn before anything was shown",
  labelNames: ["reason"],
  registers: [register],
});

// Вибірковий реєстр інструментів першого ходу (`CHAT_TOOL_SCOPE=screen`,
// `chat/chatToolScope.ts`). outcome: `scoped` — вузький набір відпрацював без
// ескалації; `escalated` — модель викликала `more_tools`, хід повторено з повним
// реєстром; `escalation_late` — `more_tools` після видимого тексту, виклик
// відкинуто (повтор уже неможливий); `full` — прапорець увімкнено, але хід пішов
// з повним реєстром (немає `active_module` або модель з tool search).
export const chatToolScopeTotal = new client.Counter({
  name: "chat_tool_scope_total",
  help: "First chat turns by tool-scope outcome (scoped|escalated|escalation_late|full)",
  labelNames: ["outcome"],
  registers: [register],
});

// PR-24: per-LLMProvider invocation counter. Окремо від `ai_requests_total`,
// бо той вимагає `model`/`endpoint`/`outcome` labels від raw Anthropic-шляху,
// а тут трекаємо саме provider-abstraction-шар: який provider пішов на call
// і чи завершився ok. Endpoint-tag допомагає окремо рахувати classify-шлях
// (PR-24) і weekly-digest (PR-25).
// outcome=ok|error|missing_api_key|rate_limited|timeout
export const llmProviderInvocationsTotal = new client.Counter({
  name: "llm_provider_invocations_total",
  help: "LLMProvider abstraction invocations by provider / endpoint / outcome",
  labelNames: ["provider", "endpoint", "outcome"],
  registers: [register],
});

// ───────────────────────── Frontend web-vitals ────────────────
// LCP/INP/FCP/TTFB — таймінгові метрики в мілісекундах. Рейтинг обчислюється
// клієнтом за порогами `web-vitals` package (Google Core Web Vitals):
//   LCP: ≤2500 good, ≤4000 needs, >4000 poor
//   INP: ≤200 good, ≤500 needs, >500 poor
//   FCP: ≤1800 good, ≤3000 needs, >3000 poor
//   TTFB: ≤800 good, ≤1800 needs, >1800 poor
// Label `rating` тримаємо на сервері (замість обчислення з histogram quantile)
// щоб простий PromQL `sum by (rating) (rate(...))` давав readout "скільки
// поганих сесій" без додаткової математики. Cardinality обмежена: 4 метрики ×
// 3 рейтинги = 12 серій.
export const webVitalsDurationMs = new client.Histogram({
  name: "web_vitals_duration_ms",
  help: "Frontend Core Web Vitals (timing) reported from browsers",
  labelNames: ["metric", "rating"], // metric=LCP|INP|FCP|TTFB
  buckets: [50, 100, 250, 500, 800, 1200, 1800, 2500, 4000, 6000, 10000],
  registers: [register],
});

// CLS — безрозмірний, типово 0..0.5+ (0.1 good, 0.25 poor). Зберігаємо як
// float (не множимо ×1000) — бакети підібрані під CWV пороги.
export const webVitalsCls = new client.Histogram({
  name: "web_vitals_cls",
  help: "Frontend Cumulative Layout Shift reported from browsers (unitless)",
  labelNames: ["rating"],
  buckets: [0.01, 0.05, 0.1, 0.15, 0.25, 0.5, 1],
  registers: [register],
});

// CSP-violation reports posted by browsers to /api/csp-report. Cardinality
// is bounded by `directive` (≈ 25 known CSP directives mapped through an
// allowlist + an `other`/`unknown` bucket) × `disposition` (`report` |
// `enforce` | `unknown`) — so the time-series count tops out around
// 75 series. Driving the Phase-1 rollout dashboard for hardening card C2
// (`docs/work/specs/security-hardening/C2-frontend-csp.md`): a sustained spike on a
// directive that we've explicitly allowed in the policy means the
// allowlist is too narrow; a sustained spike on a directive we never
// expected to fire means an exfiltration attempt or a third-party script
// drift. Both cases are actionable from `sum by (directive) (rate(...))`.
export const cspViolationTotal = new client.Counter({
  name: "csp_violation_total",
  help: "CSP violation reports posted by browsers to /api/csp-report",
  labelNames: ["directive", "disposition"],
  registers: [register],
});

// ───────────────────────── Log retention archive ───────────────
// Лічильник рядків, оброблених background-архіватором `openclaw_invocations`
// / `tg_alert_acks` / `n8n_webhook_events` (див.
// `apps/server/src/modules/logRetention/archivePoller.ts`).
// `outcome` — фінальний стан батча: `archived` (upload + DELETE OK),
// `upload_failed` (GCS відмовив → DB rows збережені), `noop` (нічого
// під TTL не потрапило).
export const logArchiveRowsTotal = new client.Counter({
  name: "openclaw_log_archive_rows_total",
  help: "Rows processed by the log retention archiver, by table + outcome",
  labelNames: ["table", "outcome"],
  registers: [register],
});

// ───────────────────────── Mono webhook ───────────────────────
export const monoWebhookReceivedTotal = new client.Counter({
  name: "mono_webhook_received_total",
  help: "Monobank webhook deliveries by outcome",
  labelNames: ["status"], // ok|invalid_secret|bad_payload|error
  registers: [register],
});

export const monoWebhookDurationMs = new client.Histogram({
  name: "mono_webhook_duration_ms",
  help: "Monobank webhook handler duration in ms",
  labelNames: ["status"],
  buckets: [1, 5, 25, 50, 100, 250, 500, 1000],
  registers: [register],
});

// ───────────────────────── n8n webhook-events replay (PR-29) ──
// Instrument-имо replay-CLI / API щоб дашборд `n8n-webhook-events`
// (PR-26-after) міг показати: which workflow-и replay-яться найчастіше,
// яка success-rate per-workflow, p95 латентності self-served replay-у.
// Cardinality bound: workflow_id ∈ REPLAYABLE_WORKFLOW_IDS (наразі 4),
// outcome ∈ {ok, http_error, unknown_workflow, timeout, error} —
// дешевий labels-set, безпечно крутити без top-K-обмеження.
export const n8nWebhookReplayAttemptsTotal = new client.Counter({
  name: "n8n_webhook_replay_attempts_total",
  help: "n8n webhook event replay attempts by workflow and outcome",
  labelNames: ["workflow_id", "outcome"], // ok|http_error|unknown_workflow|timeout|error
  registers: [register],
});

export const n8nWebhookReplayDurationMs = new client.Histogram({
  name: "n8n_webhook_replay_duration_ms",
  help: "n8n webhook event replay per-attempt duration in ms",
  labelNames: ["workflow_id", "outcome"],
  // Replay HTTP-call timeout = 10s (DEFAULT_TIMEOUT_MS у replayWebhookEvent.ts).
  // Buckets щільніше у нижчій частині, бо здорові replay-и зазвичай <500ms.
  buckets: [25, 50, 100, 250, 500, 1000, 2500, 5000, 10000],
  registers: [register],
});

// ───────────────────────── Mono token crypto (H4) ─────────────
/**
 * H4 Phase 2 — кількість прочитань `mono_connection.token_*` рядків, чий
 * ciphertext був зашифрований не поточною версією ключа (legacy unversioned
 * або стара версія після rotation). Інкрементиться один раз на read, що
 * тригерить lazy re-encrypt. Дозволяє під час rotation моніторити
 * `сума(stale) → 0` перед тим, як прибрати старий ключ із
 * `MONO_TOKEN_ENC_KEYS`.
 *
 * `row_version` — версія, під якою рядок БУВ зашифрований (stringified;
 * `"legacy"` для NULL `token_key_version`). `outcome`:
 *   - `reencrypted`      — read decrypt-нувся під старою версією, re-encrypt-
 *     write під current версією успішно записаний.
 *   - `reencrypt_failed` — decrypt OK, але re-encrypt-write кинув (best-effort;
 *     read НЕ провалився; рядок лишається під старою версією до наступного read-у).
 */
export const monoTokenLazyReencryptTotal = new client.Counter({
  name: "mono_token_lazy_reencrypt_total",
  help: "Reads of mono_connection.token_* rows still under a non-current key version, with lazy re-encrypt outcome (H4 Phase 2 rotation gauge)",
  labelNames: ["row_version", "outcome"], // row_version=legacy|1|2|…; outcome=reencrypted|reencrypt_failed
  registers: [register],
});

// ───────────────────────── Mono enrichment worker ─────────────
// Polling-worker для `mono_ai_enrichment_queue`. Раніше outbox-таблиця
// існувала (міграція 013), але жоден консьюмер її не читав — n8n flow
// `06-mono-webhook-enrichment.json` слухав окремий webhook, не БД.
// Метрики мінімальні (4 серії), щоб мати зір на:
//   * затримку enrichment-у (pending count = depth черги),
//   * пропускну здатність (processed_total{outcome=ok|failed}),
//   * latency на одну транзакцію.
export const monoEnrichmentQueueDepth = new client.Gauge({
  name: "mono_enrichment_queue_depth",
  help: "mono_ai_enrichment_queue rows by status",
  labelNames: ["status"], // pending|processing|done|failed
  registers: [register],
});

export const monoEnrichmentProcessedTotal = new client.Counter({
  name: "mono_enrichment_processed_total",
  help: "Mono AI enrichment outcomes",
  labelNames: ["outcome"], // ok|failed|skipped|missing_tx
  registers: [register],
});

export const monoEnrichmentDurationMs = new client.Histogram({
  name: "mono_enrichment_duration_ms",
  help: "Per-transaction enrichment duration (ms): DB → Anthropic → write-back",
  labelNames: ["outcome"], // ok|failed
  buckets: [50, 100, 250, 500, 1000, 2500, 5000, 10000, 20000],
  registers: [register],
});

// Rule-based MCC lookup outcome — PR-17 (WF-06 mono optimization).
// `matched`   — MCC знайдений у `apps/server/src/lib/mcc/mccMap.ts`,
//               category-результат повернувся миттєво БЕЗ Anthropic-виклику.
// `unknown`   — MCC=0/null/undefined або відсутній у мапі → caller
//               провалюється у AI-fallback (`categorizeTransaction` →
//               `anthropicMessages`).
// Hit-rate (`matched / (matched + unknown)`) — це бюджет економії Claude:
// чим вищий — тим менше викликів у `categorize` proceed-нуть до AI.
export const monoMccMatchTotal = new client.Counter({
  name: "mono_mcc_match_total",
  help: "Rule-based MCC → category lookup outcome (matched|unknown)",
  labelNames: ["outcome"], // matched|unknown
  registers: [register],
});

// Hourly batch fallback для unknown-MCC — PR-18 (WF-06 mono optimization).
// `ok`         — Anthropic-batch повернув валідну category, ai_category_slug
//                записано у `mono_transaction`, queue.row → done.
// `missing`    — index відсутній у Claude-response або category поза enum-ом;
//                item повернувся у буфер до наступного tick-у.
// `requeued`   — item після N missed tick-ів redirect-нутий назад у per-row
//                queue (`MARK_RETRY_SQL`), щоб уникнути infinite-buffer-у.
// `failed`     — Anthropic 5xx / timeout / parse-throw; ВЕСЬ batch повернутий
//                у per-row queue (старий behaviour, як у specs PR-18).
// `dropped`    — overflow `MCC_BATCH_MAX_SIZE × 10`, caller вже зробив
//                fallback на per-row Anthropic у `enrichmentWorker`.
export const monoMccBatchProcessedTotal = new client.Counter({
  name: "mono_mcc_batch_processed_total",
  help: "MCC hourly batch fallback per-item outcomes",
  labelNames: ["outcome"], // ok|missing|requeued|failed|dropped
  registers: [register],
});

// Розмір окремого batch-Anthropic-виклику. p50/p95 показують, наскільки
// часто буфер заповнюється до `MCC_BATCH_MAX_SIZE` (sweet spot) проти
// маленьких batch-ів коли трафік низький.
export const monoMccBatchSize = new client.Histogram({
  name: "mono_mcc_batch_size",
  help: "Items per MCC hourly batch Anthropic call",
  buckets: [1, 5, 10, 25, 50, 75, 100, 150, 250],
  registers: [register],
});

// Тривалість одного batch-tick-у (drain → Anthropic → write-back).
export const monoMccBatchDurationMs = new client.Histogram({
  name: "mono_mcc_batch_duration_ms",
  help: "Per-tick MCC hourly batch duration (ms): drain → Anthropic → write-back",
  labelNames: ["outcome"], // ok|failed
  buckets: [100, 500, 1000, 2500, 5000, 10000, 25000, 60000],
  registers: [register],
});

// Поточна глибина in-memory буфер-у unknown-MCC items. Gauge оновлюється
// при кожному enqueue/drain. Якщо stuck-високий — batch-worker не запущений
// або фейлить підряд.
export const monoMccBufferDepth = new client.Gauge({
  name: "mono_mcc_buffer_depth",
  help: "Current size of in-memory unknown-MCC buffer",
  registers: [register],
});

// ───────────────── RAG eval (manual-only з 2026-08-06) ────
// Telemetry для `POST /api/internal/eval/rag-weekly`. Weekly-cron і
// обгортку `rag-eval-weekly.mjs` прибрано (ADR-0082 зняв workflow-
// тригер), тож gauges сетяться лише за ручного POST і затихають між
// run-ами — Prom-серверу це безболісно бо staleness обчислюється по
// `rag_eval_last_run_timestamp_seconds`.
export const ragEvalRecallAt4 = new client.Gauge({
  name: "rag_eval_recall_at_4",
  help: "Mean recall@4 from last weekly RAG eval run (0..1)",
  labelNames: ["mode"], // mock|simulate|live
  registers: [register],
});

export const ragEvalPrecisionAt1 = new client.Gauge({
  name: "rag_eval_precision_at_1",
  help: "Mean precision@1 from last weekly RAG eval run (0..1)",
  labelNames: ["mode"],
  registers: [register],
});

export const ragEvalMrr = new client.Gauge({
  name: "rag_eval_mrr",
  help: "Mean reciprocal rank from last weekly RAG eval run (0..1)",
  labelNames: ["mode"],
  registers: [register],
});

export const ragEvalLastRunTimestampSeconds = new client.Gauge({
  name: "rag_eval_last_run_timestamp_seconds",
  help: "Unix-timestamp of last successful weekly RAG eval run",
  registers: [register],
});

export const ragEvalLastRunStatus = new client.Gauge({
  name: "rag_eval_last_run_status",
  help: "Last RAG eval run status (0=pass, 1=warn, 2=kill, 3=error)",
  labelNames: ["mode"],
  registers: [register],
});

export const ragEvalRecordsTotal = new client.Counter({
  name: "rag_eval_records_total",
  help: "Total weekly RAG eval records received by internal endpoint",
  labelNames: ["status"], // pass|warn|kill|error
  registers: [register],
});

// ───────────────── Runtime kill-switches ──────────────────────
// In-memory feature kill-switch registry
// (`lib/featureFlags/runtimeKillSwitch.ts`). Активуються із RAG
// quality gate (recall@4 < kill threshold) або вручну через runbook.
export const runtimeKillSwitchActive = new client.Gauge({
  name: "runtime_kill_switch_active",
  help: "1 if runtime kill-switch is currently active, 0 otherwise",
  labelNames: ["switch"], // KillSwitchName ("digest_ai_memory_ingest")
  registers: [register],
});

export const runtimeKillSwitchActivationsTotal = new client.Counter({
  name: "runtime_kill_switch_activations_total",
  help: "Total runtime kill-switch state transitions",
  labelNames: ["switch", "outcome"], // outcome: activate|reactivate|deactivate
  registers: [register],
});

// ───────────────────────── GDPR cleanup queue ─────────────────
// `gdpr_cleanup_queue` (ADR-0016 § ADR-6.3) дренується in-process полером
// `modules/gdpr/cleanupPoller.ts`, який семплить цей gauge на кожному tick-у:
//   * `pending` — completed_at IS NULL (весь недороблений backlog);
//   * `stuck`   — completed_at IS NULL AND attempts > 5 — audit-предикат
//     ADR-0016. > 0 тривалий час = vendor-cleanup фейлить підряд або рядок
//     exhausted (attempts=10, next_attempt_at='infinity') і чекає оператора.
//     Алерт: `GdprCleanupQueueStuckRows` в ops/prometheus/rules/gdpr.yml.
// Cardinality: 2 серії — безпечно.
export const gdprCleanupQueueDepth = new client.Gauge({
  name: "gdpr_cleanup_queue_depth",
  help: "gdpr_cleanup_queue rows by state (pending = not completed; stuck = ADR-0016 audit predicate: not completed AND attempts > 5)",
  labelNames: ["status"], // pending|stuck
  registers: [register],
});

// ───────────────────────── Re-exports (barrel) ────────────────
// Registry, DB-pool gauges, build-info, helpers, and the sync / BullMQ-job
// metric families were extracted into `./metrics/*` for Hard Rule #18
// module-size discipline. Re-exported here so `../obs/metrics.js` stays the
// single public import path for every consumer.
export {
  register,
  dbPoolTotal,
  dbPoolIdle,
  dbPoolWaiting,
  dbSlowPoolConnectsTotal,
  dbPoolSizeCurrent,
  dbPoolAcquireDurationSeconds,
  appBuildInfo,
  statusClass,
  startPoolSampler,
  metricsHandler,
} from "./metrics/registry.js";
export type { StatusClass, PoolSamplerOptions } from "./metrics/registry.js";

export {
  syncOperationsTotal,
  syncDurationMs,
  syncPayloadBytes,
  syncStreamConnectionsActive,
  syncOpLogApplyTotal,
  syncOpLogNullOriginDeviceIdTotal,
  syncOpLogPullLagMs,
  syncOpLogPullQueueDepth,
  syncPullPageBytes,
  syncPullTruncatedTotal,
  syncStateHashComputeMs,
  syncOpLogAppliedDeletedTotal,
  syncOpLogRows,
} from "./metrics/sync.js";

export {
  authMailJobsEnqueuedTotal,
  authMailJobsProcessedTotal,
  authMailJobDurationMs,
  authMailQueueDepth,
  ftuxDripJobsEnqueuedTotal,
  ftuxDripJobsProcessedTotal,
  ftuxDripJobDurationMs,
  ftuxDripQueueDepth,
  ftuxDripUnsubscribesTotal,
  aiMemoryIngestEnqueuedTotal,
  aiMemoryIngestProcessedTotal,
  aiMemoryIngestDurationMs,
  aiMemoryIngestQueueDepth,
  aiMemoryRecallTopScore,
  aiMemoryRecallResultsTotal,
  reminderSweepRunsTotal,
  routineStreakRiskPushTotal,
  chatReminderPushTotal,
  weeklyDigestPushTotal,
} from "./metrics/jobs.js";

export {
  billingCheckoutTotal,
  billingWebhookTotal,
  billingRecurringChargeTotal,
  billingSupersedeCancelTotal,
  billingPaymentReversedTotal,
  plataSyncLastSuccessTimestampSeconds,
} from "./metrics/billing.js";

export { authPasswordCheckFailuresTotal } from "./metrics/auth.js";
