import client from "prom-client";

import { register } from "./registry.js";

// ───────────────────────── Auth-mail jobs (BullMQ) ────────────
export const authMailJobsEnqueuedTotal = new client.Counter({
  name: "auth_mail_jobs_enqueued_total",
  help: "Auth transactional mail enqueue attempts by mode",
  labelNames: ["mode"], // queued|fallback|enqueue_error
  registers: [register],
});

export const authMailJobsProcessedTotal = new client.Counter({
  name: "auth_mail_jobs_processed_total",
  help: "Auth transactional mail processor outcomes",
  labelNames: ["outcome"], // ok|retry|permanent_fail
  registers: [register],
});

export const authMailJobDurationMs = new client.Histogram({
  name: "auth_mail_job_duration_ms",
  help: "Auth transactional mail per-job duration (ms)",
  labelNames: ["outcome"], // ok|retry|permanent_fail
  buckets: [50, 100, 250, 500, 1000, 2500, 5000, 10000, 20000],
  registers: [register],
});

export const authMailQueueDepth = new client.Gauge({
  name: "auth_mail_queue_depth",
  help: "BullMQ auth-mail queue depth by status",
  labelNames: ["status"], // waiting|active|delayed|failed
  registers: [register],
});

// ───────────────────── FTUX drip jobs (BullMQ) ────────────────
// Metric set дзеркалить auth-mail-набір. Лейбл `day` (`day_0|day_1|day_3`)
// дозволяє відрізняти Day-0 (immediate) від delayed-job-ів і дивитись на
// drop-off між днями (Day 0 надсилається 100%, Day 1/3 — після opt-out
// фільтрації + idempotency-перевірок). Лейбл `outcome` для processedTotal:
//   - `ok` — лист пішов через Resend
//   - `skipped_optout` — opt-out зафіксований у `email_unsubscribes`
//   - `skipped_already_sent` — `email_campaigns_log` уже має row
//   - `skipped_user_deleted` — юзера вже немає (3-day-ге очікування)
//   - `skipped_unverified` — email ще не підтверджений (priv-22)
//   - `retry` / `permanent_fail` — як і в auth-mail.
export const ftuxDripJobsEnqueuedTotal = new client.Counter({
  name: "ftux_drip_jobs_enqueued_total",
  help: "FTUX drip mail enqueue attempts by mode and day",
  labelNames: ["mode", "day"], // mode: queued|fallback|skipped_no_redis|enqueue_error
  registers: [register],
});

export const ftuxDripJobsProcessedTotal = new client.Counter({
  name: "ftux_drip_jobs_processed_total",
  help: "FTUX drip mail processor outcomes",
  labelNames: ["outcome", "day"],
  // outcome: ok|retry|permanent_fail|skipped_optout|skipped_already_sent|skipped_user_deleted|skipped_unverified
  registers: [register],
});

export const ftuxDripJobDurationMs = new client.Histogram({
  name: "ftux_drip_job_duration_ms",
  help: "FTUX drip mail per-job duration (ms)",
  labelNames: ["outcome", "day"],
  buckets: [50, 100, 250, 500, 1000, 2500, 5000, 10000, 20000],
  registers: [register],
});

export const ftuxDripQueueDepth = new client.Gauge({
  name: "ftux_drip_queue_depth",
  help: "BullMQ ftux-drip queue depth by status",
  labelNames: ["status"], // waiting|active|delayed|failed
  registers: [register],
});

export const ftuxDripUnsubscribesTotal = new client.Counter({
  name: "ftux_drip_unsubscribes_total",
  help: "FTUX drip opt-out clicks by outcome",
  labelNames: ["outcome"], // ok|already_unsubscribed|invalid_token|missing_secret
  registers: [register],
});

// ───────────────── AI memory ingestion (BullMQ) ───────────────
// Лічильники для PR2-черги `ai-memory-ingest` (Redis-keys під префіксом
// `sergeant:`). Дзеркалять
// auth-mail-набір (enqueue / process / depth + duration), але з
// додатковим лейблом `source`, щоб алерти могли біти по конкретному
// домену (наприклад, finyk-spike при back-fill-і Monobank).
export const aiMemoryIngestEnqueuedTotal = new client.Counter({
  name: "ai_memory_ingest_enqueued_total",
  help: "AI memory ingest enqueue attempts by mode and source",
  // mode: queued|fallback|enqueue_error|disabled|source_disabled|user_cap
  //   queued          — job pushed to BullMQ successfully
  //   fallback        — Redis unavailable; in-process direct dispatch
  //   enqueue_error   — Redis push failed (network / serialization / invalid source)
  //   disabled        — master AI_MEMORY_ENABLED=false (kills all sources)
  //   source_disabled — per-source flag off (e.g. DIGEST_AI_MEMORY_INGEST_ENABLED=false)
  //   user_cap        — per-user daily embed cap hit, write skipped (rel-34, source=profile)
  labelNames: ["mode", "source"],
  registers: [register],
});

export const aiMemoryIngestProcessedTotal = new client.Counter({
  name: "ai_memory_ingest_processed_total",
  help: "AI memory ingest job outcomes",
  // outcome:
  //   ok             — job succeeded.
  //   retry          — retryable error; BullMQ scheduled next attempt.
  //   permanent_fail — non-retryable error (e.g. Voyage 4xx, invalid payload).
  //   dlq            — written to ai_memory_ingest_failed (DLQ); either
  //                    non-retryable error OR retries-exhausted final attempt.
  //                    Counted IN ADDITION to permanent_fail / retry outcome
  //                    so dashboards can distinguish "wrote to DLQ" from
  //                    "final fail outcome".
  //   skipped        — pre-flight skip (legacy; kept for back-compat).
  //   cleared        — job created before «Очистити памʼять» (B12 tombstone,
  //                    `ingestClearMarker.ts`): skipped, or the row it just
  //                    wrote was removed again.
  labelNames: ["outcome", "source"],
  registers: [register],
});

export const aiMemoryIngestDurationMs = new client.Histogram({
  name: "ai_memory_ingest_duration_ms",
  help: "AI memory ingest per-job duration (ms)",
  labelNames: ["outcome", "source"],
  // Voyage embed-and-upsert ~300–500мс типово; bucket-и розтягнуті, бо
  // у retry-сценарії duration може охопити timeout (`VOYAGE_TIMEOUT_MS`).
  buckets: [50, 100, 250, 500, 1000, 2500, 5000, 10000, 20000],
  registers: [register],
});

export const aiMemoryIngestQueueDepth = new client.Gauge({
  name: "ai_memory_ingest_queue_depth",
  help: "BullMQ AI memory ingest queue depth by status",
  labelNames: ["status"], // waiting|active|delayed|failed
  registers: [register],
});

/**
 * Розподіл найкращого cosine-скору на запит до AI-памʼяті.
 *
 * WHY. Досі не існувало ЖОДНОГО сигналу про якість retrieval-у: прод рахував
 * `llm_provider_invocations_total` (скільки викликів), але не те, чи знайшлося
 * щось релевантне. Питання «чи варто міняти `voyage-3.5-lite`» не мало
 * відповіді — і синтетичний стенд на неї теж не відповідає, бо міряє корпус,
 * якого в проді немає.
 *
 * Читається так: якщо топ-скор стабільно осідає нижче ~0.4, пошук приносить
 * шум і модель варто міняти; 0.7+ — працює, і витрачати на це нічого.
 *
 * PII тут немає за побудовою: пишемо число, не текст (Hard Rule #21).
 * `caller` розділяє chat-RAG від forget-preview — у них різні очікування, і
 * зливати їх в одну гістограму означає не побачити жодного.
 */
export const aiMemoryRecallTopScore = new client.Histogram({
  name: "ai_memory_recall_top_score",
  help: "Best cosine similarity returned by an AI-memory recall, by caller",
  labelNames: ["caller"],
  // Дрібніше в зоні рішення (0.3–0.7): саме там проходить межа між «шум» і
  // «релевантно», і саме її треба бачити, а не хвости.
  buckets: [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9],
  registers: [register],
});

/**
 * Результати одного recall: скільки повернулося. `0` — окремий, найважливіший
 * випадок: він не потрапляє в гістограму скорів взагалі, тож без цього
 * лічильника порожні відповіді були б невидимі.
 */
export const aiMemoryRecallResultsTotal = new client.Counter({
  name: "ai_memory_recall_results_total",
  help: "AI-memory recalls by caller and outcome (hit|empty)",
  labelNames: ["caller", "outcome"],
  registers: [register],
});

// ───────────────────── Reminder sweep (setTimeout-драйвер) ─────────────────
/**
 * Результати хвилинного проходу серверних нагадувань (`lib/reminders`).
 *
 * WHY (rel-01). Виняток із `runReminderSweep` ловить лише `scheduler.ts` і
 * пише `warn reminder_sweep_failed`. Без лічильника отруєний рядок (одна
 * звичка з непридатним `start_date`) тихо вимикав нагадування ВСІМ, а
 * моніторинг цього не бачив: пропущені хвилини не повертаються. Прохід
 * щохвилини, тож стабільний збій дає ~1 приріст `failed` на хвилину.
 *
 * Лейбл лише `outcome` (`ok|failed`): userId/причину в лейбл не кладемо
 * (кардинальність + Hard Rule #21); деталі в логу `reminder_sweep_failed`.
 */
export const reminderSweepRunsTotal = new client.Counter({
  name: "reminder_sweep_runs_total",
  help: "Reminder sweep runs by outcome (ok|failed)",
  labelNames: ["outcome"],
  registers: [register],
});

// Без ініціалізації серія `failed` зʼявляється в /metrics лише після першого
// збою, тож `increase(...{outcome="failed"}[10m])` в алерті `ReminderSweepFailed`
// не бачить переходу «немає серії -> 1» і першого збою не ловить. `inc(0)`
// експортує обидві серії зі старту процесу.
reminderSweepRunsTotal.inc({ outcome: "ok" }, 0);
reminderSweepRunsTotal.inc({ outcome: "failed" }, 0);

/**
 * Push «Серія під загрозою» (крок після проходу нагадувань, `lib/reminders/
 * streakRiskSweep.ts`) за підсумком оцінки однієї людини:
 *   - `sent`: виклик відправки завершився успішно (рахується після нього);
 *   - `nobody`: серій під загрозою немає (або всі виключені власним
 *     надісланим нагадуванням, яке не скінчиться до кінця вікна), ключ дня
 *     застовплено, повторної оцінки не буде;
 *   - `own_reminder_wait`: усі під загрозою виключені щойно надісланим
 *     власним нагадуванням, виключення скінчиться ще у вікні; ключ дня НЕ
 *     займано, наступна хвилина вікна спробує знову (рахується раз на людину на добу, у
 *     першу хвилину вікна 20:00, а не щохвилини очікування);
 *   - `time_budget`: тік вичерпав бюджет часу, цю кількість людей лишено без
 *     ключа дня для наступної хвилини вікна (інкремент на кількість людей);
 *   - `cap_exhausted`: слота денної стелі `push_daily_cap` немає, ключ дня
 *     зайнято, push не йде;
 *   - `reserved_for_habits`: слотів стелі лишилось не більше, ніж пізніших
 *     сьогодні push-ів нагадувань будь-якого модуля (звички, Фізрук,
 *     Харчування, нудж), тож зведення не йде (нагадування, які людина
 *     налаштувала сама, мають пріоритет; назва outcome лишилась від першої
 *     версії, лише для звичок); ключ дня зайнято, слот не взято;
 *   - `quiet_hours`: 20:00 людини лежить у її тихих годинах, push не йде;
 *   - `no_target`: немає ні web-підписки, ні native-пристрою;
 *   - `deduped`: інший процес уже застовпив ключ дня;
 *   - `error`: збій оцінки або claim-у слота стелі: щойно поставлений ключ дня
 *     знімається, і наступна хвилина вікна спробує знову. Збій самої
 *     відправки теж `error`, але ключ лишається (чи дійшло, невідомо, дубль
 *     гірший за пропуск). Збій claim-у ключа нічого не застовплює, тож
 *     повтор теж можливий.
 *
 * Лейбл лише `outcome`: userId і дані звичок у метрику не кладемо
 * (кардинальність, Hard Rule #21).
 */
export const routineStreakRiskPushTotal = new client.Counter({
  name: "routine_streak_risk_push_total",
  help: "Streak-at-risk push evaluations by outcome",
  labelNames: ["outcome"],
  registers: [register],
});

for (const outcome of [
  "sent",
  "nobody",
  "own_reminder_wait",
  "cap_exhausted",
  "reserved_for_habits",
  "quiet_hours",
  "no_target",
  "deduped",
  "time_budget",
  "error",
]) {
  routineStreakRiskPushTotal.inc({ outcome }, 0);
}

/**
 * Доставка одноразових нагадувань з чату (`lib/reminders/chatReminderSweep.ts`).
 * Лейбл лише `outcome` (sent | late | expired | deduped | error): id і тексти
 * нагадувань у метрику не кладемо (кардинальність, Hard Rule #21).
 */
export const chatReminderPushTotal = new client.Counter({
  name: "chat_reminder_push_total",
  help: "Chat one-shot reminder deliveries by outcome",
  labelNames: ["outcome"],
  registers: [register],
});

for (const outcome of ["sent", "late", "expired", "deduped", "error"]) {
  chatReminderPushTotal.inc({ outcome }, 0);
}

/**
 * Тижневий підсумок пушем (`lib/reminders/weeklyDigestPush.ts`). Лейбл лише
 * `outcome`.
 */
export const weeklyDigestPushTotal = new client.Counter({
  name: "weekly_digest_push_total",
  help: "Weekly digest push evaluations by outcome",
  labelNames: ["outcome"],
  registers: [register],
});

for (const outcome of [
  "sent_ready",
  "sent_invite",
  "cap_exhausted",
  "quiet_hours",
  "deduped",
  "error",
]) {
  weeklyDigestPushTotal.inc({ outcome }, 0);
}
