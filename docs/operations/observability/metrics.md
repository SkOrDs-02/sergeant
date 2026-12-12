# Довідник Prometheus-метрик

> **Last touched:** 2026-11-21 by @claude (sync: `clock_skew` тепер `retry`, а не `rejected`, data-51); 2026-11-21 by @claude (Сільпо: +`silpo_receipts_skipped_total`, rel-32, § 8); 2026-11-19 by @claude (push: +`finyk_push_evaluations_total`, push Фініка про ліміт і платіж, § 9); 2026-11-19 by @claude (sync: +2 apply-reason `invalid_done`, `invalid_set_type`, міграція 176); 2026-11-19 by @claude (sync: +`sync_op_log_applied_deleted_total`, +`sync_op_log_rows`, +1 engine-reason `stale_increment`, ADR-0105 §2); 2026-11-19 by @claude (AI: +`chat_synthesis_empty_retry_total`, страховка-перезапит порожнього синтезу, § 6a); 2026-11-19 by @claude (AI: `openrouter_no_endpoints_total` +`reason=ignored`); 2026-11-19 by @claude (AI: +`openrouter_no_endpoints_total` і алерт `OpenRouterNoEndpoints`); 2026-10-23 by @claude (auth: +`auth_password_check_failures_total`, sec-10); 2026-10-20 by @claude (sync: +1 apply-reason `invalid_prefs_patch`, data-04); 2026-10-03 by @claude (sync: +1 engine-reason `invalid_text_encoding`, §4; раніше: джерело істини → реєстр `obs/metrics/`; alert-routing без n8n; зняті хардкоди лічильників). **Next review:** 2026-12-16.
> **Status:** Active — **каталог неповний**, див. врізку одразу нижче

> **⚠️ Каталог відстав від коду — і відстає далі.**
>
> Джерело істини — не цей файл, а каталог реєстру
> [`apps/server/src/obs/metrics/`](../../../apps/server/src/obs/metrics/)
> (`http.ts`, `sync.ts`, `domain.ts`, `billing.ts`, `jobs.ts`, `db-query.ts`,
> `registry.ts`); [`metrics.ts`](../../../apps/server/src/obs/metrics.ts) з
> 2026-09 — лише shim з re-export-ами, щоб імпорт-шлях `../obs/metrics.js` не
> зламався. Повний перелік імен — `grep -rn "name:" apps/server/src/obs/metrics/`.
> Кількість оголошених метрик тут навмисно не записана: будь-яке число
> застаріє за тиждень (звірка 2026-09-17 показала, що не згадана вже
> **приблизно половина** реєстру, зокрема `ai_memory_ingest_*`, `auth_mail_*`,
> `ftux_drip_*`, `billing_*`, `chat_prompt_injection_attempt_total`,
> `sync_stream_connections_active`, `ai_cost_consumed_total` — жодної з них
> у списку нижче немає).
>
> **Історія звірки 2026-09-02.** Перевірка була вимушеною і вузькою: гейт
> `Docs freshness cadence` став червоним на `main` (`Next review` минув
> 2026-09-01), і його треба було або чесно закрити, або зрозуміти чому.
> Зроблено рівно одну механічну перевірку — усі імена метрик, оголошені тоді в
> `metrics.ts` через `name:`, знайдено пошуком по цьому файлу. Результат на ту
> дату: із 42 оголошених метрик 28 не згадані тут жодного разу. Одну з них —
> `ai_first_token_ms` — описано в §6a разом із `chat_first_turn_phase_ms`, бо
> друга існує саме через межі першої; лишалось 27. Тобто довідник описує
> приблизно третину того, що бекенд реально експортує, і покладатись на нього
> як на повний каталог не можна.
>
> Не задокументовані (станом на 2026-09-02; список неповний, див. вище):
>
> - `auth_session_lookup_failure_total`
> - `auth_token_lazy_reencrypt_total`
> - `circuit_breaker_state`
> - `circuit_breaker_trips_total`
> - `csp_violation_total`
> - `gdpr_cleanup_queue_depth`
> - `llm_provider_invocations_total`
> - `mono_enrichment_duration_ms`
> - `mono_enrichment_processed_total`
> - `mono_enrichment_queue_depth`
> - `mono_mcc_batch_duration_ms`
> - `mono_mcc_batch_processed_total`
> - `mono_mcc_batch_size`
> - `mono_mcc_buffer_depth`
> - `mono_mcc_match_total`
> - `mono_token_lazy_reencrypt_total`
> - `openclaw_log_archive_rows_total`
> - `rag_eval_last_run_status`
> - `rag_eval_last_run_timestamp_seconds`
> - `rag_eval_mrr`
> - `rag_eval_precision_at_1`
> - `rag_eval_recall_at_4`
> - `rag_eval_records_total`
> - `rate_limit_cost_total`
> - `rate_limit_degraded_total`
> - `runtime_kill_switch_activations_total`
> - `runtime_kill_switch_active`
>
> **Що НЕ перевірялось:** лейбли, типи, посилання на рядки емітерів, оцінки
> кардинальності й PromQL-приклади для вже описаних метрик. Вони можуть бути
> так само застарілими — просто цей прохід їх не торкався.
>
> **Чому дата оновлена попри неповноту.** `Last touched` фіксує «хтось дивився
> на документ у цю дату», а не «документ бездоганний». Прогалину названо тут
> явно, щоб наступний читач побачив її одразу, а не вивів із тиші. Дописати
> відсутні метрики — окрема робота, а не побічний ефект PR, який їх не вносив.

Каталог Prometheus-метрик бекенду Sergeant (`GET /metrics`, bearer `METRICS_TOKEN`).
Джерело істини — реєстр [`apps/server/src/obs/metrics/`](../../../apps/server/src/obs/metrics/) (`metrics.ts` — re-export shim).
Суміжні docs: [SLO.md](./SLO.md) · [dashboards.md](./dashboards.md) · [runbook.md](./runbook.md) · [`prometheus/`](./prometheus).

---

## Конвенція неймінгу / лейблінгу

| Правило                                | Приклад                                                                           |
| -------------------------------------- | --------------------------------------------------------------------------------- |
| Counters → `_total`                    | `http_requests_total`                                                             |
| Histograms мілісекунд → `_duration_ms` | `sync_duration_ms`                                                                |
| `outcome` — loose-typed enum string    | `ok` · `error` · `timeout` · `hit` · `miss`                                       |
| `module` — high-level domain           | `finyk` · `fizruk` · `nutrition` · `routine` · `auth` · `sync` · `chat` · `coach` |
| `status_class` — HTTP status bucket    | `2xx` · `3xx` · `4xx` · `5xx` · `other`                                           |

**Заборонено** у labels: userId, email, IP, requestId, raw tokens, exception messages, user-agent, будь-які ID. Лише low-cardinality enum-и.

---

## 1. HTTP (RED)

| Metric                     | Type      | Labels                                        | Emitter                                                             |
| -------------------------- | --------- | --------------------------------------------- | ------------------------------------------------------------------- |
| `http_requests_total`      | Counter   | `method` · `path` · `status` · `module`       | [requestLog.ts:65](../../../apps/server/src/http/requestLog.ts#L65) |
| `http_request_duration_ms` | Histogram | `method` · `path` · `status_class`            | [requestLog.ts:71](../../../apps/server/src/http/requestLog.ts#L71) |
| `http_errors_total`        | Counter   | `method` · `path` · `status_class` · `module` | [requestLog.ts:79](../../../apps/server/src/http/requestLog.ts#L79) |
| `http_in_flight`           | Gauge     | `method`                                      | [requestLog.ts:37](../../../apps/server/src/http/requestLog.ts#L37) |

Buckets-duration: `5, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000` ms. `path` = route pattern (не raw URL) → fallback `"unknown"` ([requestLog.ts:46](../../../apps/server/src/http/requestLog.ts#L46)). `http_errors_total` інкрементується лише при `status ≥ 400`. `module` — з ALS.

**Кардинальність**: ~20 path × 4 method × 6 status-class × ~15 module ≈ **7 200** серій (counter); histogram ~4 800.

```promql
sum by (path) (rate(http_requests_total[5m]))                              # RPS
sum(rate(http_requests_total{status=~"5.."}[5m])) / sum(rate(http_requests_total[5m]))  # SLI 99%
histogram_quantile(0.95, sum by (le, path) (rate(http_request_duration_ms_bucket[5m]))) # p95
```

**SLO/alerts**: [SLO.md §1–2](./SLO.md#1-http-api-availability-slo-990-) · `HttpErrorBudgetBurn{Fast,Slow}` · `HttpLatencyP95High` · recording rules `sli:http_error:ratio_rate*`.

---

## 2. Postgres (USE)

| Metric                             | Type      | Labels  | Emitter                                                                                                                                                                           |
| ---------------------------------- | --------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `db_query_duration_ms`             | Histogram | `op`    | [db.ts:86](../../../apps/server/src/db.ts#L86)                                                                                                                                    |
| `db_errors_total`                  | Counter   | `code`  | [db.ts:46](../../../apps/server/src/db.ts#L46), [db.ts:108](../../../apps/server/src/db.ts#L108)                                                                                  |
| `db_slow_queries_total`            | Counter   | `op`    | [db.ts:92](../../../apps/server/src/db.ts#L92)                                                                                                                                    |
| `db_pool_total`                    | Gauge     | —       | [metrics.ts:341](../../../apps/server/src/obs/metrics.ts#L341) `startPoolSampler()`                                                                                               |
| `db_pool_idle`                     | Gauge     | —       | ↑                                                                                                                                                                                 |
| `db_pool_waiting`                  | Gauge     | —       | ↑                                                                                                                                                                                 |
| `db_pool_size_current`             | Gauge     | `state` | ↑ — single labeled mirror of the three above (`state=active\|idle\|waiting`). Prefer for new dashboards.                                                                          |
| `db_pool_acquire_duration_seconds` | Histogram | —       | [db.ts](../../../apps/server/src/db.ts) `instrumentedConnect` — every `pool.connect()` checkout. Buckets 1 ms → 10 s. Pairs with `db_slow_pool_connects_total`.                   |
| `db_slow_pool_connects_total`      | Counter   | —       | [db.ts](../../../apps/server/src/db.ts) `instrumentedConnect` (PR-13) — `pool.connect()` довший за `PG_SLOW_CONNECT_MS`. Sizing/debug — [pg-pool-sizing.md](./pg-pool-sizing.md). |

Buckets duration: `1, 5, 25, 100, 250, 1000, 5000` ms. Slow threshold: `DB_SLOW_MS` (default 200 ms). Pool sampler кожні 10 с, запускається з [index.ts:44](../../../apps/server/src/index.ts#L44).

**Кардинальність**: ~15 op × 7 buckets = **105**; gauges — 3 серії.

```promql
histogram_quantile(0.95, sum by (le, op) (rate(db_query_duration_ms_bucket[5m])))  # p95 per op
sum by (op) (rate(db_slow_queries_total[5m]))                                      # slow rate
max(db_pool_waiting)                                                                # contention
```

**Alerts**: `DbPoolWaitingSustained` (ticket/5m) · `DbPoolSaturated` (page/10m) — [runbook.md](./runbook.md#dbpoolwaitingsustained).

---

## 3. Auth

| Metric                               | Type      | Labels           | Emitter                                                                                                                             |
| ------------------------------------ | --------- | ---------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `auth_attempts_total`                | Counter   | `op` · `outcome` | [authMiddleware.ts:106](../../../apps/server/src/http/authMiddleware.ts#L106), [auth.ts:192](../../../apps/server/src/auth.ts#L192) |
| `auth_session_lookup_duration_ms`    | Histogram | `outcome`        | [auth.ts:191](../../../apps/server/src/auth.ts#L191)                                                                                |
| `auth_password_check_failures_total` | Counter   | `route`          | [passwordCheckFailures.ts](../../../apps/server/src/auth/passwordCheckFailures.ts) (sec-10)                                         |

`auth_password_check_failures_total` — невірний поточний пароль для вже автентифікованої сесії; `route`: `account_delete` (`DELETE /api/me`) · `change_password` · `change_email` (sec-06). Алерт `AuthPasswordCheckFailureSeries` (≥10 за 15 хв).

`op`: `sign_in` · `sign_up` · `forget_password` · `reset_password` · `signout` · `session_check`. `outcome`: `ok` · `bad_credentials` · `rate_limited` · `invalid` · `error` · `hit` · `miss`. Buckets: `1, 5, 10, 25, 50, 100, 250, 500, 1000` ms.

**Кардинальність**: 6 op × 7 outcome ≈ **42**; histogram 3 outcome × 9 buckets = **27**.

```promql
sum by (op, outcome) (rate(auth_attempts_total[5m]))                                       # breakdown
histogram_quantile(0.95, sum by (le) (rate(auth_session_lookup_duration_ms_bucket[5m])))    # p95 lookup
sum(rate(auth_attempts_total{outcome="error"}[5m])) / sum(rate(auth_attempts_total[5m]))    # SLI 99%
```

**SLO/alerts**: [SLO.md §4](./SLO.md#4-auth-slo-990-) · `AuthErrorBudgetBurn{Fast,Slow}` · `AuthSessionLookupSlow` · `AuthRateLimitSpike` · `AuthPasswordCheckFailureSeries`.

---

## 4. Sync

| Metric                              | Type      | Labels                        | Emitter                                                                                                                  |
| ----------------------------------- | --------- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `sync_operations_total`             | Counter   | `op` · `module` · `outcome`   | [syncV2.ts](../../../apps/server/src/modules/sync/syncV2.ts)                                                             |
| `sync_duration_ms`                  | Histogram | `op` · `module`               | [syncV2.ts](../../../apps/server/src/modules/sync/syncV2.ts)                                                             |
| `sync_payload_bytes`                | Histogram | `op` · `module`               | [syncV2.ts](../../../apps/server/src/modules/sync/syncV2.ts)                                                             |
| `sync_conflicts_total`              | Counter   | `module`                      | [syncV2.ts](../../../apps/server/src/modules/sync/syncV2.ts)                                                             |
| `sync_op_log_apply_total`           | Counter   | `table` · `status` · `reason` | [syncV2.ts](../../../apps/server/src/modules/sync/syncV2.ts) (PR #048)                                                   |
| `sync_op_log_pull_lag_ms`           | Histogram | —                             | [syncV2.ts](../../../apps/server/src/modules/sync/syncV2.ts) (PR #048)                                                   |
| `sync_op_log_pull_queue_depth`      | Histogram | —                             | [syncV2.ts](../../../apps/server/src/modules/sync/syncV2.ts) (PR #048)                                                   |
| `sync_pull_page_bytes`              | Histogram | —                             | [syncV2Pull.ts](../../../apps/server/src/modules/sync/syncV2Pull.ts) (ADR-0105)                                          |
| `sync_pull_truncated_total`         | Counter   | —                             | [syncV2Pull.ts](../../../apps/server/src/modules/sync/syncV2Pull.ts) (ADR-0105)                                          |
| `sync_op_log_applied_deleted_total` | Counter   | —                             | [syncOpLogAppliedRetention.ts](../../../apps/server/src/modules/logRetention/syncOpLogAppliedRetention.ts) (ADR-0105 §2) |
| `sync_op_log_rows`                  | Gauge     | —                             | [syncOpLogAppliedRetention.ts](../../../apps/server/src/modules/logRetention/syncOpLogAppliedRetention.ts) (ADR-0105 §2) |

`op`: `push` · `pull` · `push_all` · `pull_all` · `v2_push` · `v2_pull`. `module`: `finyk` · `fizruk` · `routine` · `nutrition` · `profile` · `syncV2`. `outcome`: `ok` · `empty` · `conflict` · `invalid` · `too_large` · `unauthorized` · `error` · `partial`. Buckets duration: `10…10000` ms; bytes: `1024…5242880` (MAX_BLOB_SIZE = 5 MB).

**v2 op-log per-op (`sync_op_log_apply_total`)**: `table` ∈ whitelist `OP_LOG_TABLE_REGISTRY` + `__unknown__`; `status` ∈ `applied|rejected|duplicate|retry` (`retry` - транзієнтні SQLSTATE `data-18`, `unknown_table` `data-48` і `clock_skew` `data-51`: годинник пристрою випереджає сервер більш ніж на 2 хв, доти це був термінальний `rejected`; усі НЕ пишуться в `sync_op_log`; невідома таблиця з `rejected / table_not_allowed` теж не пишеться в журнал і мітиться `table="__unknown__"`); `reason` — закритий allowlist (PR #043c + PR #042a/b, Stage 5): `none` (для applied) + 8 engine-level (`clock_skew` · `table_not_allowed` · `apply_failed` · `duplicate` · `op_not_supported` · `oplog_write_failed` · `invalid_text_encoding` · `stale_increment`) + 69 apply-fn-level (`lww_conflict` · `tombstoned` · `not_found` · `delete_not_supported` · `user_id_mismatch` · `fk_violation` · `append_only_violation` + 16 `missing_*` + 46 `invalid_*`). Source-of-truth: `APPLY_REJECT_REASONS` / `ENGINE_REJECT_REASONS` у [`syncV2.ts`](../../../apps/server/src/modules/sync/syncV2.ts) — TS-union блокує emit невідомого літерала на compile-time, regression-тест у [`metrics.test.ts`](../../../apps/server/src/obs/metrics.test.ts) фіксує довжину allowlist-у. Cardinality cap: 45 tables × 3 statuses × 77 reasons (`none` + 7 engine + 69 apply) ≈ 10_395 series worst-case (phenomenologically <100 — більшість табл/reason пар не зустрічаються одночасно). PR #042a розширив engine-level allowlist `op_not_supported` як gate на `op='increment'` для таблиць поза `INCREMENT_OP_SUPPORTED_TABLES`; PR #042b опт-інив `routine_streaks` у whitelist + додав apply-level `missing_delta`/`invalid_delta` для PN-counter payload-валідації. Хвиля 1 (стадія 1) додала три append-only таблиці в `OP_LOG_TABLE_REGISTRY` — `routine_completion_events`, `nutrition_pantry_events`, `nutrition_goal_periods` (реєстр виріс до 45) — і три apply-level причини: `append_only_violation` — гейт на `op='update'|'delete'` для append-only журналу відміток: подія незмінна, виправлення історії = НОВА подія; `invalid_event_kind` + `missing_delta_or_abs` (валідація payload-у ledger-а комори) і `invalid_goal_origin` (журнал цілей КБЖВ). CodeRabbit PR #627: +1 `invalid_tz_offset_min` (`tz_offset_min` набуло real-world range-check замість "будь-який integer"). Аудит 2026-10-01 (rel-01): +3 `invalid_recurrence` / `invalid_start_date` / `invalid_end_date` (`applyRoutineHabits` відхиляє розклад звички не з enum чи не реальну дату `YYYY-MM-DD` до запису; `routine_habits.recurrence/start_date/end_date` — TEXT без CHECK) — актуальна довжина allowlist-у 78 apply-level (цифри 69/77 і cardinality вище застарілі ще до цієї правки, рахуй за `APPLY_REJECT_REASONS`). Аудит 2026-10-01 (data-04): +1 apply-level `invalid_prefs_patch` (`nutrition_prefs` із `prefs_merge: true` мусить нести `prefs_json` як JSON-обʼєкт; allowlist тепер 79 apply-level). Міграція 146: +10 apply-level `invalid_*` на решту полів заміру тіла (`body_fat_pct`, `neck_cm`, `bicep_l_cm`, `bicep_r_cm`, `forearm_l_cm`, `forearm_r_cm`, `thigh_l_cm`, `thigh_r_cm`, `calf_l_cm`, `calf_r_cm`) — веб-форма збирала їх, а колонок під них не було, тож значення зникали після перезавантаження. Фікс «оп-лог поза savepoint»: +1 engine-level `oplog_write_failed` — запис рядка в `sync_op_log` тепер іде під власним savepoint-ом `op_log_write`, тож його помилка (класика — `U+0000` у рядковому полі `row`: zod пропускає, `jsonb` ні) відхиляє ОДИН оп замість ROLLBACK-у всієї транзакції; сплеск цієї лінії читається як «клієнт шле payload, який Postgres не приймає», а не як збій БД. Тепер apply такого опа відкочується разом із відмовою журналу (apply і журнал атомарні; раніше при `oplog_write_failed` доменний запис лишався закоміченим без рядка в журналі, `data-17`). +1 engine-level `invalid_text_encoding`: `U+0000` або одинокий сурогат у `row` (типово - назва, обрізана посеред емодзі) відхиляється ДО apply, тож `oplog_write_failed` лишається страховкою від непередбачених збоїв запису. `stale_increment`: `increment`, старший за вікно чистки журналу `SYNC_OP_LOG_APPLIED_RETENTION_DAYS` мінус добу (ADR-0105 §2), відхиляється без apply, бо його ключ ідемпотентності чистка могла вже видалити; за прапорця `0` причина не виникає. Відхилені оп-и пишуть у `sync_op_log.row` лише `{}` (`data-48`). Фізрук: міграція 171 +1 `invalid_program_ref`, 172 +1 `invalid_measure`, 176 +2 `invalid_done` (прапорець «виконано» підходу не boolean / `0` / `1` / null) і `invalid_set_type` (тип підходу поза `WORKOUT_SET_TYPES`); актуальну довжину тримає `metrics.test.ts` (89 apply-level на 2026-11-29: +1 `client_outdated`, запис `finyk_prefs` без `prefs_delta` над рядком із мітками злиття). **`tombstoned` виведено з обігу на шляху запису** (регресія `SERGEANT-WEB-T`): жоден apply-хендлер його більше не повертає, тож на дашборді ця лінія має впасти в нуль — не-нуль означає стару інстанцію сервера за проксі. Значення лишається в allowlist-і (довжина не змінилась), бо в клієнтських аутбоксах уже лежать рядки з цим `reject_reason`; обґрунтування зняття — в `guardUuidPkApply` ([`applySync-helpers.ts`](../../../apps/server/src/modules/sync/applySync-helpers.ts)).

**`sync_conflicts_total`**: оголошений у [`obs/metrics/domain.ts`](../../../apps/server/src/obs/metrics/domain.ts), інкрементиться в [`syncV2.ts`](../../../apps/server/src/modules/sync/syncV2.ts) — в тому самому per-op циклі `syncV2Push`, одразу після `.inc()` на `sync_op_log_apply_total`, коли свіжообчислений (не duplicate-replay) `reason === "lww_conflict"`. Це єдиний choke-point: усі apply-функції (`finyk/applySync.ts`, `routine/applySync.ts`, `fizruk/applySync.ts`, `nutrition/applySync.ts`, спільні guard-и в `applySync-helpers.ts` тощо) повертають `{status, reason}` через `ApplyFn`, і саме тут той результат перетворюється на HTTP-відповідь — тому інструментувати треба було рівно одне місце, а не кожен apply-хендлер окремо. `module` — перший underscore-сегмент `table` (`routine_entries` → `routine`), бо всі таблиці реєстру іменовані `<module>_<rest>`. До W4 (2026-09-16) лічильник був оголошений, але жоден код його не інкрементив — `sum by (module) (rate(sync_conflicts_total[1h]))` з runbook-у (`SyncConflictSpike`) завжди повертав порожній результат.

**v2 pull lag/queue (`sync_op_log_pull_lag_ms`, `sync_op_log_pull_queue_depth`)**: гістограми без лейблів, спостерігаються по одній observation на `GET /v2/sync/pull` із непорожньою відповіддю. Buckets pull lag: `50…3_600_000` ms (SSE happy-path → offline-replay). Buckets queue depth: `0…1000` ops/pull.

**Байтовий бюджет pull (`sync_pull_page_bytes`, `sync_pull_truncated_total`, ADR-0105 §1, `rel-06`)**: `sync_pull_page_bytes` - гістограма фактичного розміру сторінки (`sum(octet_length(row::text))` повернутих оп-ів; buckets `1024…4_194_304`), одна observation на кожен `GET /v2/sync/pull`. `sync_pull_truncated_total` - лічильник сторінок, обрізаних бюджетом `SYNC_V2_PULL_MAX_BYTES` (дефолт 2 MiB). Бюджет переглядається за цими метриками після тижня в проді: `histogram_quantile(0.99, sum by (le) (rate(sync_pull_page_bytes_bucket[1h])))` близько до бюджету й помітний `rate(sync_pull_truncated_total[1h])` = бюджет замалий або є акаунти з великими рядками.

**Чистка журналу (`sync_op_log_applied_deleted_total`, `sync_op_log_rows`, ADR-0105 §2)**: лічильник `applied`-рядків, видалених поллером чистки за `SYNC_OP_LOG_APPLIED_RETENTION_DAYS > 0`, і оцінка розміру журналу (`pg_class.reltuples`, без скану), яку знімає кожен тік. Обидві мовчать, поки прапорець `0`: поллер не стартує. Після ввімкнення `sync_op_log_rows` має вийти на плато, а нуль у лічильнику тижнями означає, що поллер не стартував або журнал молодший за вікно.

**Кардинальність v1 sync**: 4 × 5 × 7 ≈ **140** (counter); histograms ~180 кожна.

```promql
sum by (op, module, outcome) (rate(sync_operations_total[5m]))                              # breakdown
histogram_quantile(0.95, sum by (le, op, module) (rate(sync_duration_ms_bucket[5m])))       # p95
sum(rate(sync_operations_total{op=~"push|push_all",outcome="conflict"}[1h]))
  / sum(rate(sync_operations_total{op=~"push|push_all"}[1h]))                              # conflict ratio

# v2 op-log RED (PR #048)
sum by (table, status) (rate(sync_op_log_apply_total[5m]))                                  # per-op rate
topk(10, sum by (table, reason) (rate(sync_op_log_apply_total{status="rejected"}[5m])))     # reject reason fan-out
histogram_quantile(0.95, sum by (le) (rate(sync_op_log_pull_lag_ms_bucket[5m])))            # p95 staleness
histogram_quantile(0.95, sum by (le) (rate(sync_op_log_pull_queue_depth_bucket[5m])))       # p95 ops/pull
```

**SLO/alerts**: [SLO.md §3](./SLO.md#3-sync-slo-995-) · `SyncErrorBudgetBurn{Fast,Slow}` · `SyncLatencyP95High` · `SyncConflictSpike`.

---

## 5. Rate-limit

| Metric                  | Type    | Labels            | Emitter                                                           |
| ----------------------- | ------- | ----------------- | ----------------------------------------------------------------- |
| `rate_limit_hits_total` | Counter | `key` · `outcome` | [rateLimit.ts:10](../../../apps/server/src/http/rateLimit.ts#L10) |

`key`: `api:auth:sensitive` · `api:web-vitals` · `api:chat` тощо. `outcome`: `allowed` · `blocked`. **Кардинальність**: ~6 × 2 = **12**.

```promql
sum by (key, outcome) (rate(rate_limit_hits_total[5m]))
rate(rate_limit_hits_total{key="api:auth:sensitive",outcome="blocked"}[5m])    # brute-force?
```

**Alert**: `AuthRateLimitSpike` via `sli:auth_rate_limited:ratio_rate5m` — [runbook.md](./runbook.md#authratelimitspike).

---

## 6. AI (Anthropic + Voyage)

| Metric                             | Type      | Labels                                        | Emitter                                                                                                                                                                     |
| ---------------------------------- | --------- | --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ai_requests_total`                | Counter   | `provider` · `model` · `endpoint` · `outcome` | [anthropic.ts:82](../../../apps/server/src/lib/anthropic.ts#L82)                                                                                                            |
| `ai_request_duration_ms`           | Histogram | `provider` · `model` · `endpoint`             | [anthropic.ts:89](../../../apps/server/src/lib/anthropic.ts#L89)                                                                                                            |
| `ai_tokens_total`                  | Counter   | `provider` · `model` · `endpoint` · `kind`    | [anthropic.ts:131](../../../apps/server/src/lib/anthropic.ts#L131), [embeddings.ts](../../../apps/server/src/modules/ai-memory/embeddings.ts) `recordVoyageUsage()` (PR-33) |
| `ai_cost_estimate_usd_total`       | Counter   | `provider` · `model` · `endpoint`             | [anthropic.ts](../../../apps/server/src/lib/anthropic.ts), [embeddings.ts](../../../apps/server/src/modules/ai-memory/embeddings.ts) (PR-33: voyage)                        |
| `anthropic_prompt_cache_hit_total` | Counter   | `version` · `outcome`                         | [anthropic.ts:161](../../../apps/server/src/lib/anthropic.ts#L161)                                                                                                          |
| `ai_quota_blocks_total`            | Counter   | `reason`                                      | [aiQuota.ts:168](../../../apps/server/src/modules/chat/aiQuota.ts#L168)                                                                                                     |
| `ai_quota_fail_open_total`         | Counter   | `reason`                                      | [aiQuota.ts](../../../apps/server/src/modules/chat/aiQuota.ts) `logQuotaStoreUnavailable()`                                                                                 |
| `openrouter_no_endpoints_total`    | Counter   | `reason` · `transport`                        | [openrouterDataPolicy.ts](../../../apps/server/src/lib/llm/openrouterDataPolicy.ts) `noteOpenRouterDataPolicyRejection()`                                                   |

`provider`: `anthropic` · `voyage`. `outcome` (requests): `ok` · `rate_limited` · `timeout` · `error` · `bad_response`. `kind` (tokens): `prompt` · `completion` · `cache_write` · `cache_read` (Voyage-embedding-и записуються як `kind="prompt"`, бо у Voyage-billing-у input-tokens — єдина категорія). `endpoint`: `messages` (Anthropic) · `embed` (Voyage). `outcome` (cache): `hit` · `miss`. `reason` (quota blocks): `limit` · `disabled` · `tool_disabled`. `reason` (fail-open): `database_url_missing` · `db_error`. `reason` (OpenRouter no endpoints, з 2026-11-19): `data_policy` · `quantization` · `ignored`; `transport`: `messages` · `chat_completions`; усі 6 серій заведено нулем зі старту процесу, модель лише в лозі `openrouter_data_policy_no_endpoints`. **Alert**: `OpenRouterNoEndpoints` — [runbook.md](./runbook.md#openrouternoendpoints). Buckets duration: `100…60000` ms.

**Voyage cost (PR-33)**: `recordVoyageUsage()` після успішного embedding-batch-у пушить `usage.total_tokens` у `ai_tokens_total{provider="voyage", endpoint="embed", kind="prompt"}` і USD-переклад в `ai_cost_estimate_usd_total{provider="voyage", model, endpoint="embed"}`. Прайс-таблиця — `VOYAGE_PRICING_USD_PER_MTOK` у [embeddings.ts](../../../apps/server/src/modules/ai-memory/embeddings.ts) (`voyage-3.5-lite=$0.02/MTok`, `voyage-3.5=$0.06/MTok`, `voyage-3-large=$0.18/MTok` тощо). Невідома модель → cost-counter не інкрементується (token-counter інкрементується завжди), щоб помилковий model-string не привʼязав ціну від іншої версії.

**Кардинальність**: requests ~120; tokens ~25 (Anthropic 12 + Voyage 9 моделей × prompt-kind ≈ 13); cost ~25; quota ~5. Загалом ≈ **~180**. `model` — низькокардинальний vendor-name (`claude-sonnet-4`, `claude-3-5-haiku-*`, `voyage-3.5-lite`, `voyage-3.5`, `voyage-3-large`); нові значення мають з'являтися тільки через зміну model-config/pricing-table.

```promql
sum(rate(ai_requests_total{outcome!="ok"}[5m])) / sum(rate(ai_requests_total[5m]))         # SLI 97%
histogram_quantile(0.95, sum by (le, endpoint) (rate(ai_request_duration_ms_bucket[5m])))  # p95 per endpoint
sum(rate(anthropic_prompt_cache_hit_total{outcome="hit"}[5m]))
  / sum(rate(anthropic_prompt_cache_hit_total[5m]))                                        # cache hit ratio

# PR-33 cost dashboards
sum by (provider) (increase(ai_cost_estimate_usd_total[30d]))                              # 30-day cost per provider
sum by (model) (rate(ai_cost_estimate_usd_total{provider="voyage"}[1d])) * 86400           # Voyage USD/day per model
sum by (provider) (increase(ai_cost_estimate_usd_total[30d]))
  / on(provider) sum by (provider) (infra_monthly_cost_usd{plan!="usage"})                 # actual vs budget

# Per-release attribution via `app_build_info` join (див. §15a).
# `instance` приходить від Prometheus scrape target і є спільним для app_build_info та AI-метрик.
sum by (model, kind, release) (
  rate(ai_tokens_total{provider="anthropic"}[5m])
  * on(instance) group_left(release) app_build_info
)                                                                                          # Anthropic tokens/s per model+kind+release
sum by (model, release) (
  increase(ai_cost_estimate_usd_total{provider="anthropic"}[24h])
  * on() group_left(release) app_build_info
)                                                                                          # USD/24h per model+release

# Single-model deep-dive (filter за конкретним model-slug + per-release split)
sum by (release, kind) (
  rate(ai_tokens_total{provider="anthropic",model="claude-sonnet-4-5"}[5m])
  * on() group_left(release) app_build_info
)                                                                                          # tokens/s по claude-sonnet-4-5 split-нуті за release+kind
sum by (release) (
  increase(ai_cost_estimate_usd_total{provider="anthropic",model="claude-haiku-4-5-20251001"}[24h])
  * on() group_left(release) app_build_info
)                                                                                          # 24h USD по claude-haiku-4-5 split-нуті за release

# Per-model Voyage embeddings (analogous join — Voyage пише ті ж лейбли provider/model)
sum by (model, release) (
  rate(ai_tokens_total{provider="voyage",endpoint="embed"}[5m])
  * on() group_left(release) app_build_info
)                                                                                          # embed-tokens/s per Voyage model+release
sum by (model, release) (
  increase(ai_cost_estimate_usd_total{provider="voyage",endpoint="embed"}[24h])
  * on() group_left(release) app_build_info
)                                                                                          # Voyage USD/24h per model+release
sum by (release) (
  increase(ai_cost_estimate_usd_total{provider="voyage",model="voyage-3.5-lite"}[24h])
  * on() group_left(release) app_build_info
)                                                                                          # Voyage cheap-tier USD/24h split-нуті за release
```

Join-pattern із `app_build_info` (один gauge=1 на інстанс із лейблом `release`) дає per-release breakdown без копіювання `release` у кожен emitter — повний контракт цієї серії і ще приклади для `http_*` метрик див. [§15a](#15a-buildrelease-identity-app_build_info).

**Типові значення лейблу `model`** (повний список — у коді емітерів, тут — найчастіші, щоб PromQL-приклади вище можна було підставити одразу):

- `provider="anthropic"`: `claude-haiku-4-5-20251001`, `claude-sonnet-4-5`, `claude-sonnet-4-6`, `claude-3-5-sonnet-latest`, `claude-3-5-haiku` ([anthropic.ts:75](../../../apps/server/src/lib/anthropic.ts#L75)). Невідомий slug у emitter-і → `model="unknown"` ([anthropic.ts:89](../../../apps/server/src/lib/anthropic.ts#L89)). Слот: `endpoint="messages"`, `kind` ∈ {`prompt`, `completion`, `cache_write`, `cache_read`}.
- `provider="voyage"`: `voyage-3.5-lite`, `voyage-3.5`, `voyage-3-large`, `voyage-3-lite`, `voyage-3`, `voyage-code-3`, `voyage-multimodal-3`, `voyage-finance-2`, `voyage-law-2`, `voyage-2` (ключі `VOYAGE_PRICING_USD_PER_MTOK` у [embeddings.ts:42](../../../apps/server/src/modules/ai-memory/embeddings.ts#L42); $0.02–$0.18 / MTok). Слот: `endpoint="embed"`, `kind="prompt"` (Voyage-billing — input-tokens лише).

Для per-model дашбордів у Grafana: підставте `model="..."` фільтр у будь-який із PromQL-блоків вище, або зніміть фільтр для top-N breakdown через `topk(5, sum by (model) (...))`. Cost-counter не інкрементується для невідомого Voyage `model` ([embeddings.ts:59](../../../apps/server/src/modules/ai-memory/embeddings.ts#L59)), тому per-model USD-серії завжди матчаться до прайс-таблиці — token-counter тим часом інкрементується завжди, що дозволяє ловити drift нових Voyage-моделей через `sum by (model) (rate(ai_tokens_total{provider="voyage"}[1h])) unless on(model) sum by (model) (ai_cost_estimate_usd_total{provider="voyage"})`.

**SLO/alerts**: [SLO.md §5](./SLO.md#5-ai-anthropic-slo-970-) · `AiErrorBudgetBurn{Fast,Slow}` · `AiLatencyP95High` · `AiQuotaStoreDown` — [runbook.md](./runbook.md#aierrorbudgetburn).

---

## 6a. Очікування на першому ході чату

| Metric                               | Type      | Labels                                                       | Emitter                                                                                                                                                |
| ------------------------------------ | --------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `ai_first_token_ms`                  | Histogram | `provider` · `model` · `endpoint`                            | [chatStream.ts](../../../apps/server/src/modules/chat/chatStream.ts) — SSE тура синтезу                                                                |
| `chat_first_turn_phase_ms`           | Histogram | `phase`                                                      | [chat.ts](../../../apps/server/src/modules/chat/chat.ts) — перший хід, JSON і стрім                                                                    |
| `chat_first_turn_first_visible_ms`   | Histogram | `kind` · `source`                                            | [chatFirstTurnStream.ts](../../../apps/server/src/modules/chat/chatFirstTurnStream.ts) — стрім першого ходу                                            |
| `chat_first_turn_silent_retry_total` | Counter   | `reason`                                                     | [chatFirstTurnStream.ts](../../../apps/server/src/modules/chat/chatFirstTurnStream.ts) — стрім першого ходу                                            |
| `chat_tool_scope_total`              | Counter   | `outcome` (`scoped`\|`escalated`\|`escalation_late`\|`full`) | [chatFirstTurnUpstream.ts](../../../apps/server/src/modules/chat/chatFirstTurnUpstream.ts) — вибірковий реєстр першого ходу (`CHAT_TOOL_SCOPE=screen`) |
| `chat_synthesis_empty_retry_total`   | Counter   | `outcome`                                                    | [chatStreamEmptyRetry.ts](../../../apps/server/src/modules/chat/chatStreamEmptyRetry.ts) — тур синтезу                                                 |

**Ці метрики міряють різні шляхи, і плутати їх — головна пастка секції.**
`/api/chat` має два ходи. До 2026-11-18 стрімився лише **другий** — синтез
після tool-результатів. З 2026-11-18 веб просить стрім і першого ходу
(`stream: true`, С-1 (а), спека
[`hubchat-first-turn-stream.md`](../../work/specs/hubchat-first-turn-stream.md)),
а старі клієнти (мобайл) далі отримують JSON. `ai_first_token_ms` живе в
`streamAnthropicToSse`, тобто лише в турі синтезу, і першого ходу **не бачить
у принципі**: порожнеча в його серіях не означає «швидко». Перший хід має
власні: `chat_first_turn_first_visible_ms` — від входу в handler до першого
видимого кадру (`kind="tool"` — ранній підпис кроку, `kind="text"` — перший
шматок тексту; `source="cache"` — відповідь із кешу тими самими кадрами) і
`chat_first_turn_silent_retry_total{reason="stall"|"network"|"status"}` —
тихі повтори до першого кадру. **Ціль для першого видимого знаку ще не
ратифіковано**: спершу замір `pnpm eval:stream --first-turn`. Кардинальність
нової гістограми: 2 `kind` × 2 `source` × 13 ≈ 52 серії.

Друге застереження до `ai_first_token_ms`: її відлік стартує з
`streamStartedAtMs` — моменту, коли upstream **уже відповів заголовками**. Тобто
вона міряє латентність токенів моделі, а не очікування людини: ні наш серверний
час, ні час upstream до заголовків у неї не входять. Розбір — AI-2 у
[`findings.md`](../../work/specs/audits/2026-09-01-product-audit/findings.md).

`chat_first_turn_phase_ms` закриває саме цю прогалину і на стрімі означає те
саме, що в JSON: фаза `upstream` триває до зібраної відповіді, `total` — повна
відповідь. `phase`: `session` ·
`counterparties` · `correlations` · `rag` · `preferences` · `pre_upstream` ·
`upstream` · `total`. Перші пʼять — серійний ланцюг до виклику моделі;
`pre_upstream` накриває **все** наше від входу в handler, включно з парсингом і
валідацією. Тому `pre_upstream` мінус сума названих фаз — це неврахована
робота, і саме ця різниця ловить кроки, яких ми не назвали.

`total` — власна серія, а не сума решти на дашборді, і це не надмірність:
**p95 суми не дорівнює сумі p95**. Складати квантилі гістограм не можна, тож
без окремої серії обіцянка «повна відповідь за N секунд» лишалась би
невимірною — рівно та вада, через яку SLO про перший токен протримався так
довго.

Три фази умовні й порожні в анона: `correlations` і `preferences` потребують
сесії, `upstream` не пишеться при попаданні в response-cache. Відсутність серії
тут — відповідь, а не діра.

**Страховка-перезапит порожнього синтезу** (рішення власника 2026-11-19).
`chat_synthesis_empty_retry_total{outcome="recovered"|"still_empty"|"error"}`
рахує перезапити туру синтезу без міркувань: синтез через шлюз (стрім або, з
того ж дня, JSON-шлях `chatSynthesisJson.ts`; окремої мітки шляху немає, лише
поле `mode` у лозі) завершився успішно без жодного символу тексту, і сервер раз
перепитав той самий payload з
`thinking: {type: "disabled"}`. `recovered` — людина отримала текст без
помилки; `still_empty` — знову порожньо, квота повертається, загальна помилка;
`error` — перезапит не відкрився або обірвався. Три серії заводяться нулем.
Вимикач `CHAT_SYNTHESIS_EMPTY_RETRY=off`. Перезапит пише власну мітку
`endpoint="chat-tool-result-retry"` в `ai_requests_total`, `ai_tokens_total` і
`ai_cost_estimate_usd_total`, тож його вартість видно окремо, а
`ai_first_token_ms` відновленої відповіді включає невдалу першу спробу. Як
читати частку — [runbook.md § ChatSynthesisEmptyRetry](./runbook.md#chatsynthesisemptyretry).
Алерту немає: поріг ратифікують після заміру в проді.

**Кардинальність**: 8 phase × (9 buckets + `_sum` + `_count` + `+Inf`) ≈ **96**
серій. Бакети навмисно рідші за сусідні гістограми (`5, 25, 100, 250, 500,
1000, 2000, 5000, 15000` ms): межі тут вирішують порядки — десятки мс на
point-lookup проти секунд на upstream, — а не десятки мс.

```promql
# SLO першого ходу: p95 повної відповіді (стеля 15 с)
histogram_quantile(0.95, sum by (le) (rate(chat_first_turn_phase_ms_bucket{phase="total"}[5m])))

# З чого складається очікування людини: медіана по фазах
histogram_quantile(0.5, sum by (le, phase) (rate(chat_first_turn_phase_ms_bucket[5m])))

# Скільки з очікування наше, а скільки провайдера
sum(rate(chat_first_turn_phase_ms_sum{phase="pre_upstream"}[5m]))
  / sum(rate(chat_first_turn_phase_ms_sum{phase="upstream"}[5m]))

# Неврахована робота: pre_upstream мінус названі фази
sum(rate(chat_first_turn_phase_ms_sum{phase="pre_upstream"}[5m]))
  - sum(rate(chat_first_turn_phase_ms_sum{phase=~"session|counterparties|correlations|rag|preferences"}[5m]))

# Частка ходів, що взагалі не дійшли до моделі (cache-hit)
1 - sum(rate(chat_first_turn_phase_ms_count{phase="upstream"}[5m]))
  / sum(rate(chat_first_turn_phase_ms_count{phase="pre_upstream"}[5m]))
```

**SLO — переписано 2026-09-02 (рішення founder-а, варіант «б» по AI-2).** Стара
редакція «Anthropic `/api/chat` p95 first token < 1.5 s» була однією обіцянкою на
два різні шляхи, і на першому з них не мала предмета. Тепер їх двоє:

| Шлях                         | SLO                                                       | Метрика                                   |
| ---------------------------- | --------------------------------------------------------- | ----------------------------------------- |
| Перший хід (повна відповідь) | p95 повної відповіді **< 15 с** — стеля-детектор, не ціль | `chat_first_turn_phase_ms{phase="total"}` |
| Тур синтезу (стрімиться)     | p95 першого токена **< 1,5 с**, моделезалежно             | `ai_first_token_ms`                       |

**Чому 15 с, а не 1,5 і не 3.** Число взято із заміру, а не з побажання: 12
промптів 2026-09-01 дали медіану ≈6,7 с і максимум 13,7 с. Поріг нижчий за факт
зробив би гейт червоним із народження, а «червоний завжди» інформаційно дорівнює
«вимкнений» — той самий урок, що тричі записаний у `AGENTS.md § Performance
budgets` про бандл-ратчети. Тому 15 с — це **детектор катастрофи** (модель
зависла, RAG не віддає), а не заява «так і має бути». Продуктова ціль лишається
відкритою: її ставити з прод-даних цієї метрики, не з 12 промптів на стенді.

Що ця редакція НЕ лікує: людина далі дивиться в порожній екран, доки відповідь
не допишеться. Це варіант «а» (стрімити перший хід) — окрема робота, AI-2 у
[`report.md § 4`](../../work/specs/audits/2026-09-01-product-audit/report.md).

---

## 7. HubChat tools

| Metric                             | Type      | Labels                      | Emitter                                                                                                                                        |
| ---------------------------------- | --------- | --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `chat_tool_invocations_total`      | Counter   | `tool` · `outcome`          | [toolMetrics.ts:53](../../../apps/server/src/modules/chat/toolMetrics.ts#L53), [:96](../../../apps/server/src/modules/chat/toolMetrics.ts#L96) |
| `chat_tool_result_truncated_total` | Counter   | `reason`                    | [toolResultTruncation.ts:132](../../../apps/server/src/modules/chat/toolResultTruncation.ts#L132)                                              |
| `chat_number_verify_total`         | Counter   | `turn` · `mode` · `outcome` | [shadow.ts](../../../apps/server/src/modules/chat/numberVerify/shadow.ts)                                                                      |
| `chat_number_tokens_total`         | Counter   | `kind` · `explained`        | [shadow.ts](../../../apps/server/src/modules/chat/numberVerify/shadow.ts)                                                                      |
| `chat_number_hold_ms`              | Histogram | `turn`                      | [shadow.ts](../../../apps/server/src/modules/chat/numberVerify/shadow.ts)                                                                      |

`tool`: whitelist із `TOOLS` ([toolMetrics.ts:23](../../../apps/server/src/modules/chat/toolMetrics.ts#L23)) або `"unknown"`. `outcome`: `proposed` · `executed` · `unknown_tool`. `reason`: `size_threshold`. **Кардинальність**: ~32 tool × 3 = **96**; truncation = **1**.

**Верифікація чисел** ([ADR-0097](../../governance/adr/0097-link-evidence-standard.md), прапорець `CHAT_NUMBER_VERIFY`, [`feature-flags.md`](../../engineering/architecture/feature-flags.md) § 3.1): один приріст `chat_number_verify_total` на звірену відповідь. `turn`: `first` · `synthesis`. `mode`: виконаний режим, до PR3 серії завжди `shadow` (навіть при `CHAT_NUMBER_VERIFY=enforce`); при `off` метрик немає взагалі. `outcome`: `ok` · `mismatch` · `no_scoped` · `error`. `kind`: `money` · `mass` · `energy` · `unscoped`; `explained`: `given` · `derived` · `none` · `na`. `chat_number_hold_ms` у shadow міряє лише час самої звірки. **Кардинальність**: 2 × 1 × 4 = **8**; 4 × 4 = **16** (фактично менше); **2**. Лічильників регенерацій і вирізання цифр ще немає: вони зʼявляться разом із поведінкою в PR3. Числа й текст відповіді ні в мітках, ні в логах `chat_number_mismatch` не зʼявляються.

```promql
sum by (tool) (rate(chat_tool_invocations_total{outcome="proposed"}[5m]))                  # tool popularity
sum by (tool) (rate(chat_tool_invocations_total{outcome="proposed"}[1h]))
  - sum by (tool) (rate(chat_tool_invocations_total{outcome="executed"}[1h]))              # user cancels
sum(rate(chat_number_verify_total{outcome="mismatch"}[1d]))
  / sum(rate(chat_number_verify_total{outcome=~"ok|mismatch"}[1d]))                         # частка відповідей із незʼясованим числом
sum(rate(chat_number_tokens_total{explained="none"}[1d]))
  / sum(rate(chat_number_tokens_total{kind!="unscoped"}[1d]))                               # частка незʼясованих серед перевірюваних чисел
```

---

## 8. Зовнішній HTTP

| Metric                         | Type      | Labels                 | Emitter                                                                                                                                  |
| ------------------------------ | --------- | ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `external_http_requests_total` | Counter   | `upstream` · `outcome` | [externalHttp.ts:30](../../../apps/server/src/lib/externalHttp.ts#L30), [anthropic.ts:78](../../../apps/server/src/lib/anthropic.ts#L78) |
| `external_http_duration_ms`    | Histogram | `upstream` · `outcome` | [externalHttp.ts:32](../../../apps/server/src/lib/externalHttp.ts#L32), [anthropic.ts:80](../../../apps/server/src/lib/anthropic.ts#L80) |

`upstream`: `monobank` · `privat` · `anthropic` · `off` · `usda` · `upcitemdb`. `off`/`usda` пишуться і зі штрихкодів (`barcode.ts`), і з `/api/food-search` (`food-search.ts`, з 2026-10-08, аудит rel-21): не-2xx і таймаут пошуку тепер дають `error`/`rate_limited`/`timeout`, а не тихий порожній результат. `outcome`: `ok` · `error` · `timeout` · `rate_limited` · `hit` · `miss` · `circuit_open`. Buckets: `25…20000` ms. **Cardinality**: ~42 (counter); histogram ~378.

```promql
sum by (upstream, outcome) (rate(external_http_requests_total[5m]))                        # breakdown
sum by (upstream) (rate(external_http_requests_total{outcome=~"error|timeout"}[5m]))
  / sum by (upstream) (rate(external_http_requests_total[5m]))                             # SLI 95%
```

**SLO/alert**: [SLO.md §6](./SLO.md#6-external-http-per-upstream-slo-950-) · `ExternalHttpErrorBudgetBurnSlow`.

| Metric                         | Type    | Labels    | Emitter                                                               |
| ------------------------------ | ------- | --------- | --------------------------------------------------------------------- |
| `silpo_receipts_skipped_total` | Counter | `channel` | [obs/metrics/silpo.ts](../../../apps/server/src/obs/metrics/silpo.ts) |

Чеки Сільпо, які синк пропустив, бо їхній запис у Postgres упав (аудит 2026-10-01, rel-32): синк не падає, решта чеків пишеться. `channel`: `offline` · `online`. **Кардинальність**: **2**. Ріст без спаду означає чек, що ламається стабільно; SQLSTATE у лозі `silpo_receipt_upsert_skipped`.

```promql
sum by (channel) (increase(silpo_receipts_skipped_total[1h]))
```

---

## 9. Web-push

| Metric             | Type    | Labels    | Emitter                                                      |
| ------------------ | ------- | --------- | ------------------------------------------------------------ |
| `push_sends_total` | Counter | `outcome` | [push/send.ts:45](../../../apps/server/src/push/send.ts#L45) |

`outcome`: `ok` · `invalid_endpoint` · `rate_limited` · `error`. **Кардинальність**: **4**.

```promql
sum by (outcome) (rate(push_sends_total[5m]))
```

| Metric                         | Type    | Labels            | Emitter                                                                       |
| ------------------------------ | ------- | ----------------- | ----------------------------------------------------------------------------- |
| `finyk_push_evaluations_total` | Counter | `kind`, `outcome` | [obs/metrics/finykPush.ts](../../../apps/server/src/obs/metrics/finykPush.ts) |

Оцінки push Фініка (Ф-4 (б), спека [`finyk-limit-and-recurring-push.md`](../../work/specs/finyk-limit-and-recurring-push.md)): одна оцінка на подію (операція Monobank, синк ручних записів, ручна витрата через API) або на людину в проході нагадувань. `kind`: `limit` · `due`. `outcome`: `sent` · `nothing` · `disabled` · `no_target` · `no_limits` · `quiet_deferred` · `cap_exhausted` · `deduped` · `error`. **Кардинальність**: **18**. Частка `cap_exhausted` показує, скільки push Фініка зʼїдає спільна денна стеля.

```promql
sum by (kind, outcome) (rate(finyk_push_evaluations_total[1h]))
```

---

## 10. Mono-webhook-и

| Metric                        | Type      | Labels   | Emitter                                                                        |
| ----------------------------- | --------- | -------- | ------------------------------------------------------------------------------ |
| `mono_webhook_received_total` | Counter   | `status` | [mono/webhook.ts:63](../../../apps/server/src/modules/mono/webhook.ts#L63) ff. |
| `mono_webhook_duration_ms`    | Histogram | `status` | [mono/webhook.ts:173](../../../apps/server/src/modules/mono/webhook.ts#L173)   |

`status`: `ok` · `invalid_secret` · `bad_payload` · `error`. Buckets: `1, 5, 25, 50, 100, 250, 500, 1000` ms. **Кардинальність**: 4 (counter); 32 (histogram).

```promql
sum(rate(mono_webhook_received_total{status="ok"}[5m])) / sum(rate(mono_webhook_received_total[5m]))
histogram_quantile(0.95, sum by (le) (rate(mono_webhook_duration_ms_bucket[5m])))
```

### 10.1 n8n webhook-replay (PR-28 / PR-29)

| Metric                              | Type      | Labels                    | Emitter                                                                                         |
| ----------------------------------- | --------- | ------------------------- | ----------------------------------------------------------------------------------------------- |
| `n8n_webhook_replay_attempts_total` | Counter   | `workflow_id` · `outcome` | [routes/internal/webhook-events.ts](../../../apps/server/src/routes/internal/webhook-events.ts) |
| `n8n_webhook_replay_duration_ms`    | Histogram | `workflow_id` · `outcome` | [routes/internal/webhook-events.ts](../../../apps/server/src/routes/internal/webhook-events.ts) |

`outcome`: `ok` · `http_error` · `unknown_workflow` · `timeout` · `error`. `workflow_id` ∈ `REPLAYABLE_WORKFLOW_IDS` (наразі 4). Buckets: `25, 50, 100, 250, 500, 1000, 2500, 5000, 10000` ms (10s = `DEFAULT_TIMEOUT_MS` у [replayWebhookEvent.ts](../../../apps/server/src/modules/webhooks/replayWebhookEvent.ts)). **Кардинальність**: 20 (counter); 220 (histogram). Дашборд: [`dashboards/n8n-webhook-events.json`](./dashboards/n8n-webhook-events.json).

```promql
sum(increase(n8n_webhook_replay_attempts_total{outcome="ok"}[24h])) / clamp_min(sum(increase(n8n_webhook_replay_attempts_total[24h])), 1)
topk(10, sum by (workflow_id) (increase(n8n_webhook_replay_attempts_total[24h])))
histogram_quantile(0.95, sum by (le, workflow_id) (rate(n8n_webhook_replay_duration_ms_bucket[5m])))
```

---

## 11. Barcode-лукапи

| Metric                  | Type    | Labels               | Emitter                                                                      |
| ----------------------- | ------- | -------------------- | ---------------------------------------------------------------------------- |
| `barcode_lookups_total` | Counter | `source` · `outcome` | [barcode.ts:153](../../../apps/server/src/modules/nutrition/barcode.ts#L153) |

`source`: `catalog` · `off` · `usda` · `upcitemdb`. `outcome`: `hit` · `miss` · `error`. Свідоме дублювання з `external_http_requests_total` — **окрім `catalog`**. **Кардинальність**: **12**.

`catalog` — це власний `product_catalog` (Tier-1, міграція 123), а не зовнішній API, тому він навмисно **не** дублюється в `external_http_requests_total`: та метрика описує виходи за периметр до третіх сторін, і запит до власного Postgres зіпсував би і її сенс, і кардинальність.

Саме цей ярус дає **hit-rate по ярусах**, який [дослідження баз штрихкодів](../../work/specs/planning/barcode-database-research.md) § 4 називає метрикою для рішення «чи потрібен платний API»: скільки сканів закриває власна база, скільки — безкоштовний OFF, і скільки лишається непокритими.

```promql
# Частка сканів, яку закриває власний каталог (не витрачає квоту upstream-ів).
sum(rate(barcode_lookups_total{source="catalog",outcome="hit"}[1h]))
  / sum(rate(barcode_lookups_total{source="catalog"}[1h]))
```

```promql
sum by (source) (rate(barcode_lookups_total{outcome="hit"}[5m])) / sum by (source) (rate(barcode_lookups_total[5m]))
```

---

## 12. Frontend-CWV

| Metric                   | Type      | Labels              | Emitter                                                                              |
| ------------------------ | --------- | ------------------- | ------------------------------------------------------------------------------------ |
| `web_vitals_duration_ms` | Histogram | `metric` · `rating` | [web-vitals.ts:72](../../../apps/server/src/modules/observability/web-vitals.ts#L72) |
| `web_vitals_cls`         | Histogram | `rating`            | [web-vitals.ts:70](../../../apps/server/src/modules/observability/web-vitals.ts#L70) |

`metric`: `LCP` · `INP` · `FCP` · `TTFB`. `rating`: `good` · `needs-improvement` · `poor`. Endpoint `POST /api/metrics/web-vitals` (anonymous, `sendBeacon`). Buckets duration: `50…10000` ms; CLS: `0.01…1`. **Кардинальність**: 4 × 3 × 11 + 3 × 7 = **153**.

| CWV  | good      | needs-improvement | poor   |
| ---- | --------- | ----------------- | ------ |
| LCP  | ≤ 2500 ms | ≤ 4000            | > 4000 |
| INP  | ≤ 200     | ≤ 500             | > 500  |
| FCP  | ≤ 1800    | ≤ 3000            | > 3000 |
| TTFB | ≤ 800     | ≤ 1800            | > 1800 |
| CLS  | ≤ 0.1     | ≤ 0.25            | > 0.25 |

```promql
sum by (metric) (rate(web_vitals_duration_ms_count{rating="poor"}[1h]))
  / sum by (metric) (rate(web_vitals_duration_ms_count[1h]))                               # % poor
histogram_quantile(0.75, sum by (le) (rate(web_vitals_duration_ms_bucket{metric="LCP"}[1h])))  # p75 LCP
```

---

## 13. Помилки додатку

| Metric             | Type    | Labels                                | Emitter                                                                 |
| ------------------ | ------- | ------------------------------------- | ----------------------------------------------------------------------- |
| `app_errors_total` | Counter | `kind` · `status` · `code` · `module` | [errorHandler.ts:38](../../../apps/server/src/http/errorHandler.ts#L38) |

`kind`: `operational` (AppError) · `programmer`. `status`: HTTP-status-рядок. `code`: `VALIDATION` · `UNAUTHORIZED` · `INTERNAL` · `RATE_LIMIT` · `BAD_REQUEST` тощо. **Кардинальність**: реально ~50–100.

```promql
sum by (module) (rate(app_errors_total{kind="programmer"}[5m]))    # bugs — always investigate
sum by (module, code) (rate(app_errors_total{status=~"5.."}[5m]))  # 5xx by module
```

**Alert**: `ProgrammerErrorsIncreasing` — [runbook.md](./runbook.md#programmererrors).

---

## 14. Process-рівень

| Metric                       | Type    | Labels | Emitter                                                |
| ---------------------------- | ------- | ------ | ------------------------------------------------------ |
| `unhandled_rejections_total` | Counter | —      | [index.ts:164](../../../apps/server/src/index.ts#L164) |
| `uncaught_exceptions_total`  | Counter | —      | [index.ts:180](../../../apps/server/src/index.ts#L180) |

**Кардинальність**: **2**. В нормі обидві = 0.

```promql
increase(unhandled_rejections_total[5m]) > 0    # always a bug
increase(uncaught_exceptions_total[5m]) > 0     # process state corrupted
```

**Alerts**: `UnhandledRejectionObserved` · `UncaughtExceptionObserved` (page, instant) — [runbook.md](./runbook.md#unhandledrejection--uncaughtexception).

---

## 15. Default-метрики Node-runtime

`client.collectDefaultMetrics({ register })` ([metrics.ts:11](../../../apps/server/src/obs/metrics.ts#L11)) реєструє стандартні `prom-client` метрики: `process_cpu_seconds_total`, `process_resident_memory_bytes`, `nodejs_eventloop_lag_seconds`, GC-метрики тощо. Фіксована кардинальність ~15–20 серій. Використовуються в runbook для діагностики OOM ([runbook.md §HttpErrorBudgetBurn p.6](./runbook.md#httperrorbudgetburn)).

---

## 15a. Build/release identity (`app_build_info`)

| Metric           | Type  | Labels                                                    | Emitter                                                                        |
| ---------------- | ----- | --------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `app_build_info` | Gauge | `version` · `commit` · `release` · `env` · `node_version` | [obs/metrics.ts](../../../apps/server/src/obs/metrics.ts) `appBuildInfo` Gauge |

Статичний gauge зі значенням `1`, який експортується одноразово під час
завантаження процесу. Лейбли беруться з env-vars (із fallback `unknown`):

- `version` — `npm_package_version` (npm/pnpm runtime env).
- `commit` — `GIT_SHA` (запечений у образ `Dockerfile.api` із `SOURCE_COMMIT` Coolify) → `SOURCE_COMMIT` → `GIT_COMMIT` → `VERCEL_GIT_COMMIT_SHA` (перші 12 символів).
- `release` — `SENTRY_RELEASE` → `GIT_SHA` → `SOURCE_COMMIT` (узгоджено з Sentry release).
- `env` — `NODE_ENV` (`development` / `production`).
- `node_version` — `process.version` (наприклад `v20.18.0`).

**Призначення**: join-on-labels у Grafana, щоб ловити регресії на конкретному релізі/комміті без копіювання версії в кожну метрику.

```promql
# p99 latency для конкретного релізу
histogram_quantile(0.99,
  sum by (le, release) (
    rate(http_request_duration_ms_bucket[5m])
    * on(instance) group_left(release) app_build_info
  )
)

# Error-rate per release (порівняти "зелену" і "червону" версії)
sum by (release) (
  rate(http_requests_total{status_class=~"5xx"}[5m])
  * on(instance) group_left(release) app_build_info
)

# Перевірити, що на /metrics не зʼявилося кілька версій одночасно під час
# rolling deploy (як правило має бути 1 серія, під час rollout-у 2)
count(app_build_info) by (release)
```

**Кардинальність**: **1** серія на інстанс (per-process), значення фіксується на стартапі і не змінюється. При rolling deploy-і Prometheus побачить дві серії на час перетину версій — це нормально і не порушує cardinality budget.

Per-model AI-token / cost join-приклади (де `release` лейбл прокидається у бізнес-метрики Anthropic / Voyage, включно з per-model deep-dive `model="claude-sonnet-4-5"` / `model="voyage-3.5-lite"`) — див. [§6](#6-ai-anthropic--voyage).

---

## 16. Cost monitoring (PR-33 · PR-38)

| Metric                    | Type  | Labels              | Emitter                                                                                |
| ------------------------- | ----- | ------------------- | -------------------------------------------------------------------------------------- |
| `infra_monthly_cost_usd`  | Gauge | `provider` · `plan` | [obs/cost.ts](../../../apps/server/src/obs/cost.ts) `applyInfraMonthlyCosts()` (PR-33) |
| `voyage_daily_budget_usd` | Gauge | —                   | [obs/cost.ts](../../../apps/server/src/obs/cost.ts) `applyVoyageDailyBudget()` (PR-38) |

`provider` — фіксована множина: `hetzner` · `vercel` · `posthog` · `sentry` · `anthropic` · `voyage`. `plan` — стандартні tiers (`free` · `hobby` · `pro` · `team` · `business` · `enterprise` · `usage` · `budget`) або instance-label для VPS (`cx23`); конкретний рядок задається через `*_PLAN` env-vars. Для `hetzner`/`vercel`/`posthog`/`sentry` — реальна subscription cost; для `anthropic`/`voyage` — **budget envelope**, target для алертів run-rate-у.

Виставляється один раз на старті процесу з env-vars (`HETZNER_MONTHLY_COST_USD`, `VERCEL_MONTHLY_COST_USD`, `POSTHOG_MONTHLY_COST_USD`, `SENTRY_MONTHLY_COST_USD`, `ANTHROPIC_MONTHLY_BUDGET_USD`, `VOYAGE_MONTHLY_BUDGET_USD`) у [`index.ts`](../../../apps/server/src/index.ts). Невиставлене / нульове значення → серія НЕ зʼявляється у `/metrics` (gauge не пре-allocate-имо нулі, бо це б змусило в PromQL фільтрувати). Cardinality cap: 6 providers × ~7 plans = **~42** серій (реально 1–6, бо у поточному deployment-і кожен provider має один tier).

**`voyage_daily_budget_usd` (PR-38)** — soft daily-burn threshold для Voyage embeddings (USD/day). Виставляється з `VOYAGE_DAILY_BUDGET_USD` через `applyVoyageDailyBudget()`. Unlabeled gauge → серія завжди публікується (за замовчанням `0`); alert-rule [`voyage-cost.yml`](../../../ops/prometheus/rules/voyage-cost.yml) guard-иться через `voyage_daily_budget_usd > 0` — на dev/staging без env-конфігу значення `0` не тригерить.

```promql
sum(infra_monthly_cost_usd{provider=~"hetzner|vercel|posthog|sentry"})       # фіксований monthly burn
sum by (provider) (infra_monthly_cost_usd{provider=~"anthropic|voyage"})     # AI budget envelopes
sum(increase(ai_cost_estimate_usd_total[30d]))
  + sum(infra_monthly_cost_usd{provider=~"hetzner|vercel|posthog|sentry"})   # combined 30d run-rate

# PR-38 — Voyage 24h burn vs daily soft cap
sum(increase(ai_cost_estimate_usd_total{provider="voyage"}[24h]))
  / on() group_left sum(voyage_daily_budget_usd > 0)                          # 1.0 = соблюдено, >1.0 = breach
```

**Dashboard**: [`dashboards/cost-monitoring.json`](./dashboards/cost-monitoring.json) — пай-чарти cost-by-provider, daily AI burn timeseries, run-rate vs budget bargauge, fail-open guards (mirror з ai-cost dashboard для cost-context awareness).

**Alerts**: [`voyage-cost.yml`](../../../ops/prometheus/rules/voyage-cost.yml) — `VoyageDailyBudgetSoftBreach` (warn @ 80% × `voyage_daily_budget_usd`, after 10m) і `VoyageDailyBudgetHardBreach` (page @ 100%, after 5m). Маршрут — той самий, що й інші sergeant-server alerts: Grafana Cloud managed alerting → contact point `telegram-ops` (див. [`SLO.md § Статус wiring`](./SLO.md#статус-wiring-чесний-зріз-2026-07-26)); історичний ланцюг Alertmanager → n8n WF-98 → Telegram-топік `🟠 Контрол-план` знято ([ADR-0090](../../governance/adr/0090-n8n-decommissioned.md)).

**PR-14 — Anthropic daily budget alert ($3 soft / $5 hard).** На відміну від Voyage, для Anthropic не використовуємо Prometheus alert rule, а робимо in-process loop у [`obs/anthropicBudgetGuard.ts`](../../../apps/server/src/obs/anthropicBudgetGuard.ts) — на момент написання (2026-05) Sentry → n8n WF-22 → Telegram pipeline був live, а Prometheus-routing ще не змонтований. Сьогодні n8n знято ([ADR-0090](../../governance/adr/0090-n8n-decommissioned.md)): Sentry-подія лишається (Sentry alert rules / e-mail), Prometheus-правила маршрутизуються через Grafana Cloud managed alerting → `telegram-ops`; коментар у коді guard-а досі описує старий ланцюг. Loop читає `aiCostEstimateUsd{provider="anthropic"}` через `Counter#get()`, тримає baseline-snapshot на початок UTC-доби (`dailyBaseline`), рахує delta кожні `ANTHROPIC_BUDGET_CHECK_INTERVAL_MS` мс. Soft → `Sentry.captureMessage(level="warning", tags={op:"anthropic_budget_alert", threshold:"soft"})`, Hard → `level="error"` + взводить `isAnthropicBudgetHardExceeded()` для не-критичних шляхів. Idempotency: Redis `SET NX EX 36h` під key `anthropic_budget_alert_v1:<YYYY-MM-DD>:<soft|hard>` з in-memory fallback. Налаштовується через `ANTHROPIC_BUDGET_SOFT_USD` / `ANTHROPIC_BUDGET_HARD_USD` / `ANTHROPIC_BUDGET_ALERT_ENABLED` (див. [`env-vars.md`](../../engineering/integrations/env-vars.md#ai-budget-envelopes)).

**Voyage daily cost alert ($1 soft / $5 hard) + monthly projection.** Analogous до PR-14, але post-record-driven (не polling): хук [`runVoyageBudgetTick`](../../../apps/server/src/modules/ai-memory/voyageBudget.ts) у `recordVoyageUsage()` рахує today-spend і шле Sentry alert при breach. Soft (PR-38, pre-existing) → `level="warning"`, `tags.error_signature='voyage-daily-budget-soft'`, skip non-critical embeddings. **Hard** → `level="error"`, `tags.error_signature='voyage-daily-budget-hard'`, взводить `isVoyageBudgetHardExceeded()` flag; `AiMemoryService.remember()` читає flag і skip-ить embed-call ще до `embedBatch` (auto-pause ingestion). **Monthly projection** — коли `today-spend × днів-у-місяці ≥ VOYAGE_MONTHLY_BUDGET_USD`, шлемо warning `error_signature='voyage-monthly-budget-projection'` один раз на (`YYYY-MM`, monthly). Idempotency у пам'яті: `alertedTiers` Set keyed на `(dayKey|monthKey):tier` (clearing на day/month rollover). Налаштовується через `VOYAGE_DAILY_BUDGET_USD_SOFT` / `VOYAGE_DAILY_BUDGET_USD_HARD` / `VOYAGE_MONTHLY_BUDGET_USD` (див. [`env-vars.md`](../../engineering/integrations/env-vars.md#ai-budget-envelopes)). Доставка — та сама, що й для Anthropic (Sentry-подія; n8n WF-22 → Telegram знято ADR-0090). Dedup — через `error_signature` tag (історично так само дедуплікував WF-98 за шаблоном `workflowId:error_signature`, PR-15 #2535).

---

## 17. Продуктові події «петель цінності» (PostHog, НЕ Prometheus)

> Тут немає жодної Prometheus-серії. Секція існує тому, що це єдиний
> каталог метрик у репо, і питання «чим виміряна ця продуктова теза»
> шукають саме тут. Транспорт — `trackEvent`
> ([`apps/web/src/core/observability/analytics.ts`](../../../apps/web/src/core/observability/analytics.ts)),
> призначення — PostHog + ring-buffer `window.__hubAnalytics`. Канонічні
> імена — [`analyticsEvents.valueLoops.ts`](../../../packages/shared/src/lib/analyticsEvents.valueLoops.ts),
> повний контракт полів — [`.telemetry/tracking-plan.yaml`](../../../.telemetry/tracking-plan.yaml).
> Читання зрізів — [`posthog-founder-pulse.md § 8`](./posthog-founder-pulse.md).

| Подія                     | Емітер (web)                                                                                                                           | Що міряє                                                      |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `value_signal_shown`      | `shared/components/ui/InsightCard.tsx`                                                                                                 | показ продуктового сигналу (9 сигналів, 4 модулі)             |
| `value_signal_activated`  | ↑                                                                                                                                      | тап по сигналу                                                |
| `value_signal_dismissed`  | ↑                                                                                                                                      | відкидання сигналу                                            |
| `routine_habit_checked`   | `modules/routine/useRoutineAppState.ts`                                                                                                | чекін звички (`source: ui \| bulk`)                           |
| `routine_streak_shown`    | `modules/routine/components/RoutineCalendarHero.tsx`                                                                                   | показ стріку ПОЗА `InsightCard` (`surface: hero_flame`)       |
| `fizruk_workout_finished` | `modules/fizruk/components/workouts/WorkoutJournalSection.tsx`                                                                         | завершення тренування                                         |
| `nutrition_meal_logged`   | `modules/nutrition/hooks/useNutritionLog.ts`                                                                                           | логування прийому їжі                                         |
| `finyk_tx_categorized`    | `modules/finyk/components/TxRowCategoryPicker.tsx`                                                                                     | категоризація транзакції                                      |
| `ai_advice_shown`         | `core/observability/adviceTelemetry.ts` — єдиний писар; клієнти-callsite-и: `core/insights/{AssistantAdviceCard,WeeklyDigestCard}.tsx` | ФАКТИЧНИЙ показ AI-поради (не mount)                          |
| `ai_advice_reacted`       | ↑                                                                                                                                      | реакція на пораду (`ask_ai \| refresh \| collapse \| expand`) |

Наявні `expense_added` / `income_added` / `budget_set` НЕ перейменовані й не
продубльовані — до них лише дописані ті самі поля атрибуції.

**Правило читання №1 — pre-instrumentation = `unknown`, а НЕ `false`.**
Callsite-и зʼявились 2026-07-25. Ретроактивного backfill не існує в принципі:
PostHog не може дізнатись, які сигнали показувались до релізу подій, а журнал
`routine_completion_events` не має і не мав колонки «чи бачив стрік». Тому
когорти до цієї дати рахуються з `exposure = unknown` і **не беруться в
знаменник**. Спокуса `COALESCE(saw_streak, false)` дасть штучне підтвердження
гіпотези «стріки не мотивують» з нічого.

**Правило читання №2 — `source` розрізняє мотив, а не транспорт.**
`routine_habit_checked{source=bulk}` — масова відмітка «закрити день одним
тапом»; `source=chat` — дія AI-інструмента. Ні те, ні те не є мотивованим
чекіном і виключається зі знаменника петлі на боці запиту.

**Правило читання №3 — вікно N живе в запиті, не в коді.** Події несуть сирі
`ms_since_signal` / `ms_since_streak_shown`. Ніякого обчисленого булеана «дія
протягом N» у payload немає навмисно: N переглядається заднім числом без
релізу.

---

## Бюджет кардинальності / bad-smell-и

Загальна оцінка (2026-05, на тодішні 36 кастомних метрик): ≈ **8 000–10 000 серій** — прийнятно для single-instance Hetzner-деплою. Актуальну кількість метрик бери з реєстру `apps/server/src/obs/metrics/`, факт серій — з `up{job="sergeant-server"}` / семплів на скрейп у Grafana (див. [`SLO.md § Статус wiring`](./SLO.md#статус-wiring-чесний-зріз-2026-07-26)).

**Антипатерни, яких уникнуто:**

1. **Raw URL → route pattern.** `path` з `req.route?.path`, fallback `"unknown"` ([requestLog.ts:46](../../../apps/server/src/http/requestLog.ts#L46)). Без цього кожен scan `/wp-admin` тощо створив би нову серію.
2. **No PII у labels.** Email fingerprint лише в Pino-лог, не в Prometheus ([authMiddleware.ts:37](../../../apps/server/src/http/authMiddleware.ts#L37)).
3. **Tool name whitelist.** Невідомі tools → `"unknown"` ([toolMetrics.ts:23](../../../apps/server/src/modules/chat/toolMetrics.ts#L23)).
4. **Error code, не error message.** `app_errors_total` — enum `code` + `kind`, не `err.message`.
5. **User-agent** тільки в Pino-лог ([requestLog.ts:61](../../../apps/server/src/http/requestLog.ts#L61)).

**На що звернути увагу:** `http_requests_total{status}` має raw HTTP status (~15–20 значень), на відміну від `status_class` у інших метриках.

---

## Відкриті питання

Сиріт і несумісних label-set-ів **не знайдено** (звірка 2026-05 на тодішні 36 метрик; для нинішнього реєстру `apps/server/src/obs/metrics/` не повторювалась). Усі перевірені тоді метрики інкрементуються щонайменше в одному emitter. Канонічний backlog — [`docs/work/specs/planning/pr-plan-backend-perf-2026-05.md`](https://github.com/Skords-01/Sergeant/blob/d068c73a2f21881d5c1305544fe99f3ea8be81f4/docs/90-work/planning/archive/pr-plan-backend-perf-2026-05.md); тут — лише точки болю/розвитку observability-каталогу, які треба пам'ятати при дашборд-ревʼю.

### Нещодавно закрито

- **Per-model token + cost attribution для Anthropic / Voyage** — закрите [PR-04 з backend-perf плану](https://github.com/Skords-01/Sergeant/blob/d068c73a2f21881d5c1305544fe99f3ea8be81f4/docs/90-work/planning/archive/pr-plan-backend-perf-2026-05.md). До цього PromQL-приклади в [§6](#6-ai-anthropic--voyage) показували лише per-release split через `app_build_info` без single-model breakdown-у; тепер є concrete deep-dive (`model="claude-sonnet-4-5"`, `model="voyage-3.5-lite"`) + повний перелік типових значень `model`-лейблу для обох провайдерів із посиланнями на canonical emitter-и + drift-detector для нових Voyage-моделей без cost-counter серії.
- **Backend `/health` p95 SLO formalization** — закрите [PR-06 з backend-perf плану](https://github.com/Skords-01/Sergeant/blob/d068c73a2f21881d5c1305544fe99f3ea8be81f4/docs/90-work/planning/archive/pr-plan-backend-perf-2026-05.md). Informal AGENTS.md performance budget ("Backend `/health` p95 < 100 ms") тепер має recording-rule `job:health_p95_5m`, alert `BackendHealthP95High` (`severity=ticket`, `for: 5m`) і повноцінну SLO-секцію у [`SLO.md § 2.1`](./SLO.md#21-health-endpoint-p95) + runbook-anchor у [`runbook.md`](./runbook.md#backendhealthp95high). Раніше pure-AGENTS.md target не мав emitter-trace.
- **`/api/internal/*` Sentry sampling baseline і rule-ordering** — закрите [PR-07 з backend-perf плану](https://github.com/Skords-01/Sergeant/blob/d068c73a2f21881d5c1305544fe99f3ea8be81f4/docs/90-work/planning/archive/pr-plan-backend-perf-2026-05.md). Широке `match: "/api/internal/"` правило з `rate: 1.0` додано у `SENTRY_SAMPLING_RULES` ([`apps/server/src/sentry.ts:47-52`](../../../apps/server/src/sentry.ts#L47)); специфічніше `/api/internal/openclaw/write/` лишається перед ним за longest-prefix-first ordering. Тест [`__tests__/sentry-sampler.test.ts:87-89`](../../../apps/server/src/__tests__/sentry-sampler.test.ts#L87) фіксує поведінку. **Forward watch-out:** якщо 7-денний Sentry-baseline покаже quota-pressure — знизити rate до `0.5` per [`sentry-sampling.md`](./sentry-sampling.md).

### Потенційні покращення (не баги)

1. `mono_webhook_duration_ms` записується на `ok` і `error` ([webhook.ts:173](../../../apps/server/src/modules/mono/webhook.ts#L173), [:185](../../../apps/server/src/modules/mono/webhook.ts#L185)), але **не** на ранніх exit-ах `invalid_secret`/`bad_payload` ([webhook.ts:63](../../../apps/server/src/modules/mono/webhook.ts#L63), [:102](../../../apps/server/src/modules/mono/webhook.ts#L102)). Свідомий вибір (щоб не зашумити histogram cheap-paths-ами без бізнес-сенсу), але для повноти cardinality-діагностики можна додати окрему `mono_webhook_short_circuit_total{reason="invalid_secret"|"bad_payload"}` counter — без histogram-ового витрат.
2. **`/health/*` nested + short-alias probes** (`/health/liveness`, `/health/readiness`, `/health/startup`, `/livez`, `/readyz`, `/startupz`, `/healthz`) накриті спільним health-SLO §2.1 у `SLO.md`: p95 `< 100ms` через `job:health_p95_5m`. Якщо хоч одна probe-семантика виявиться окремо вартою власного бюджета (типу: `readiness` p95 < 250 ms бо ходить по worker fleet) — додати per-path recording-rules за патерном з PR-06.
