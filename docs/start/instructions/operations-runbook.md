# Operations runbook — як оперувати Sergeant без `@Skords-01`

> **Update 2026-07-21:** Backend на **Hetzner/Coolify** ([ADR-0074](../../governance/adr/0074-hosting-hetzner-coolify.md)); OpenClaw decommissioned ([ADR-0075](../../governance/adr/0075-openclaw-gateway-decommissioned.md)). Railway CLI/дашборд нижче — **historical**, де не позначено Coolify.

> **Last touched:** 2026-10-03 by @claude (Renovate PR-batch → PR Dependabot, ADR-0103). **Next review:** 2027-01-01.
> **Status:** Active
> **Runtime-specific:** yes

Цей runbook — bus-factor мітигація: коли єдиний оператор `@Skords-01`
тимчасово недоступний (відпустка, sick-leave, hand-off), цей документ дає
другому інженеру **точку входу в усі підсистеми Sergeant** так, щоб не
довелося реверсити архітектуру з git-blame-у. PR-37 з
[`docs/work/specs/planning/pr-plan-2026-05.md`](https://github.com/Skords-01/Sergeant/blob/d068c73a2f21881d5c1305544fe99f3ea8be81f4/docs/90-work/planning/archive/pr-plan-2026-05.md).

> **Не дублює** інші runbook-и, а служить **routing-картою** до них.
> Канонічні «як саме виконати» команди живуть у:
>
> - [`docs/operations/observability/runbook.md`](../../operations/observability/runbook.md) — production incident-flow, alert-decoder
> - [`docs/start/instructions/database-backup-restore.md`](./database-backup-restore.md), [`./database-connection-pooling.md`](./database-connection-pooling.md), [`./postgres-read-replica.md`](./postgres-read-replica.md), [`./encryption-key-rotation.md`](./encryption-key-rotation.md) — конкретні DB-операції
> - [`docs/operations/deploy/`](../../operations/deploy/README.md) — Coolify / Vercel deploy walkthrough-и (OpenClaw doc — archived)
> - [`docs/start/instructions/`](./README.md) — repeatable процедури (incident, release, rotation, hotfix)

## 0. TL;DR — що зробити, якщо щось горить

1. **Підтвердь incident:** перевір `https://api.sergeant/healthz` (детальний JSON) і `https://api.sergeant/health/workers` (обидва з `Authorization: Bearer $METRICS_TOKEN`, без нього 401). Якщо `status: unhealthy` — incident; якщо `healthy` — швидше за все user-error / Vercel-side проблема.
2. **Дізнайся що саме впало:** [§7 «Куди дивитися першим»](#7-куди-дивитися-першим).
3. **Знайди відповідний runbook:** [`docs/operations/observability/runbook.md`](../../operations/observability/runbook.md) має алерт-decoder («Що робити, якщо ALERT-NAME триггериться»).
4. **Якщо runbook відсутній або не допомагає:** [`docs/start/instructions/declare-incident.md`](./declare-incident.md) — escalation flow + Telegram комунікація.
5. **Backout-варіант завжди є:** [§5 «Як зробити rollback»](#5-як-зробити-rollback).

## 1. Доступи і креденшали — що потрібно отримати

Перш ніж брати on-call, новий оператор повинен мати:

| Доступ                    | Куди                                                 | Що дає                                                                                                                                                                                                                                                   |
| ------------------------- | ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **GitHub repo write**     | `Skords-01/Sergeant`                                 | PR / merge / branch protection bypass для hotfix-у. Required reviewer лишається `@Skords-01`, тому emergency-merge через admin-override (GitHub repo → Settings → Branches → відключити protection на час hotfix-у) — тільки за direct запит у Telegram. |
| **Coolify (Hetzner VPS)** | CX23 VPS + Coolify UI                                | API deploy (server-side build, `pnpm deploy:api`), env-vars, Postgres/Redis, logs. Міграції — ENTRYPOINT образу, не Coolify pre-deploy. ADR → [0074](../../governance/adr/0074-hosting-hetzner-coolify.md).                                              |
| ~~**Railway workspace**~~ | _(decommissioned 2026-07)_                           | Historical — API/OpenClaw/n8n раніше тут. n8n виведено ([ADR-0090](../../governance/adr/0090-n8n-decommissioned.md)).                                                                                                                                    |
| **Vercel team**           | `skords-01` team                                     | Деплой / env-vars `apps/web`. Edge proxy `/api/*` → Coolify backend (`BACKEND_URL`).                                                                                                                                                                     |
| **Sentry org**            | `sergeant-ops`                                       | Errors / replay для web + server + console. Alert-routing через server-side shipper (`/api/internal/alerts/send`).                                                                                                                                       |
| **PostHog project**       | `Sergeant`                                           | Product analytics. Канонічні events — у [`packages/shared/src/lib/analyticsEvents.ts`](../../../packages/shared/src/lib/analyticsEvents.ts).                                                                                                             |
| **Telegram bot tokens**   | 1Password vault `sergeant-bots`                      | `TELEGRAM_ALERT_BOT_TOKEN` (Sergeant_alert_bot для server-side alert shipper). ~~`OPENCLAW_BOT_TOKEN`~~ — removed (ADR-0075).                                                                                                                            |
| **Monobank API token**    | 1Password vault `sergeant-monobank`                  | Webhook-rotation. Не для daily ops — тільки setup нових юзерів finyk.                                                                                                                                                                                    |
| **Anthropic API key**     | Coolify app env (API service)                        | HubChat + server AI paths. Quota — у [Anthropic console](https://console.anthropic.com/).                                                                                                                                                                |
| **Voyage API key**        | Coolify app env (API service)                        | AI memory embeddings. Quota — у Voyage dashboard ([voyageai.com](https://www.voyageai.com/) → sign-in).                                                                                                                                                  |
| **PostgreSQL prod DSN**   | Coolify Postgres service (`DATABASE_URL` on API app) | НЕ для daily ops — тільки для emergency `psql`-investigation. Звичайні запити йдуть через `apps/server` API.                                                                                                                                             |

> **Hard rule:** Ніколи не commit-ити жодного з токенів вище в репо.
> `.env.production` НЕ існує в git. Локальний `.env` має `.env.example` як
> reference. Rotation API-токенів — [`docs/start/instructions/rotate-secrets.md`](./rotate-secrets.md);
> rotation encryption-ring-у — [`./encryption-key-rotation.md`](./encryption-key-rotation.md).

## 2. Топологія — що де живе

```
┌─────────────────────────────────────────────────────────────────────┐
│  Production runtime (2026-07) — Vercel web + Coolify backend         │
└─────────────────────────────────────────────────────────────────────┘

Vercel ──── apps/web (PWA)          Hetzner CX23 + Coolify
            ↓                       ┌─ apps/server (API, білд на сервері)
            HTTPS /api/* proxy ──── ├─ Postgres pgvector:pg18
                                    └─ Redis 7.2
```

Прод оновлюється сам: web і лендінг викочує Vercel з `main`, бекенд викочує `deploy-api` після зеленого CI. Розрив від `main` виміряй через `pnpm deploy:status`; `pnpm deploy:api` / `pnpm deploy:web` з `--yes` лише запасний шлях. Деталі: [`deploy-pipeline.md`](../../operations/deploy/deploy-pipeline.md).

Surface-і та їх deploy targets:

- `apps/web` → Vercel, ручний `pnpm deploy:web` (без Git-інтеграції, без прев'ю) — [`docs/operations/deploy/vercel.md`](../../operations/deploy/vercel.md)
- `apps/server` → Coolify Docker app, білд на сервері з `Dockerfile.api`, ручний `pnpm deploy:api` — [ADR-0074](../../governance/adr/0074-hosting-hetzner-coolify.md)
- ~~`tools/openclaw`~~ → removed (ADR-0075)
- `apps/mobile` → Expo / TestFlight — [`release.md` § Expo](./release.md#3-expo)
- `apps/mobile-shell` → App Store / Play Store wrap — [`release.md` § Mobile shell](./release.md#2-mobile-shell-capacitor)

Канонічна service-таблиця з alerts/runbook/rollback per surface — [`docs/engineering/architecture/service-catalog.md`](../../engineering/architecture/service-catalog.md).

## 3. Daily операції — що дивитися щоранку

5-min health-check на початку дня:

1. **Sentry weekly digest** (Telegram `Sergeant_ops:⚙ Контрол-план`, тема `incidents`) — будь-які `level: fatal` за ніч?
2. **PostHog dashboards** — [`docs/operations/observability/posthog-ftux-dashboards.md`](../../operations/observability/posthog-ftux-dashboards.md). Drop ≥ 30% у `signup_completed` = щось зламалось у auth flow.
3. **`/health/workers`** (PR-31): `curl -H "Authorization: Bearer $METRICS_TOKEN" https://api.sergeant/health/workers | jq '.workers.aiMemoryIngest.jobCounts.failed'` — має бути 0 або тренд-вниз. Якщо росте >24h — Anthropic / Voyage incident.
4. **Coolify / API logs** — Coolify UI → API app → Logs, або `docker logs` на VPS. Шукай `level: error` / `level: fatal`.
5. **Серверні таймери** — pino-логи `sergeant-api` за іменем таймера (ADR-0089).

Тижневий ритуал:

- **Вівторок** — PR Dependabot. [`docs/engineering/integrations/dependabot-usage.md`](../../engineering/integrations/dependabot-usage.md): автомерджу немає, кожен PR мерджиться вручну після зеленого CI; breaking change — [`docs/operations/observability/runbook.md` §«Як обробити PR Dependabot із breaking change»](../../operations/observability/runbook.md#як-обробити-pr-dependabot-із-breaking-change).
- **Четвер** — backup smoke-test (на staging БД, не production): `pg_dump`-snapshot і restore-репетиція за кроками [`./database-backup-restore.md`](./database-backup-restore.md) § 1 «Pre-migration snapshot» і § 6 «Validation». _(Скрипта `pnpm db:backup` у репо немає — 2026-09-17.)_
- **Неділя** — pre-week governance pass: `pnpm lint`, `pnpm docs:check-links`. Лежать у repo, не в CI.

## 4. Як задеплоїти hot-fix без `@Skords-01`

```bash
# 1. Branch + fix + PR
git checkout main && git pull origin main
git checkout -b hotfix/$(date +%s)-<short-description>
# ... fix ...
git commit -m "fix(<scope>): <subject>"  # scope enum: AGENTS.md § Commit and PR conventions
git push -u origin hotfix/...
gh pr create --base main --title "fix(<scope>): <subject>" --body-file <заповнений-шаблон>.md  # шаблон: .github/PULL_REQUEST_TEMPLATE.md

# 2. CI має пройти. Required-чеки `main` зелені → власник мерджить через
#    "Squash and merge"; апрув не вимагається (docs/operations/deploy/git-hosting.md).
#    Якщо required-чек червоний з причини поза фіксом і incident severity
#    SEV-1/SEV-2:
#    - адмін override через Settings → Branches (потрібні admin права на repo)
#    - АБО merge through admin-bypass і одразу post у Telegram з посиланням на PR
#    - повний flow → docs/start/instructions/hotfix-prod-regression.md

# 3. Прод оновлюється сам (Vercel з main, бекенд через deploy-api після зеленого CI).
#    Спершу pnpm deploy:status; вручну лише якщо автодеплой пропущено чи впав
#    (docs/operations/deploy/deploy-pipeline.md):
pnpm deploy:api -- --yes   # server-side build на Coolify, ~4 хв; без --yes лише прев'ю
pnpm deploy:web -- --yes   # локальний Vercel CLI, прямо в прод; без --yes лише прев'ю

# 4. Smoke-verify:
curl -H "Authorization: Bearer $METRICS_TOKEN" https://api.sergeant/healthz | jq '.status'         # "healthy"
curl -H "Authorization: Bearer $METRICS_TOKEN" https://api.sergeant/health/workers | jq '.status'  # "healthy"
curl -I https://app.sergeant.bot/                        # 200 OK + COOP header
```

Якщо CI fail-ить на hotfix-PR-і — НЕ скіпай Husky (`--no-verify` заборонено
hard-rule-ом #15). Виправ root-cause; якщо нема часу — залиш PR-чернетку
і запропиши інженеру з review-доступу руки на руль.

Канонічний repeatable-recipe: [`docs/start/instructions/hotfix-prod-regression.md`](./hotfix-prod-regression.md).

## 5. Як зробити rollback

| Surface           | Швидкий rollback                                                                                                                                          | Тривалість  |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| **`apps/web`**    | Vercel UI → Deployments → попередній зелений → «Promote to Production». Або revert PR + auto-deploy.                                                      | ~30 сек     |
| **`apps/server`** | Coolify UI → app `sergeant-api-v2` → Deployments → попередній деплой → «Redeploy». Або revert коміт у `main` + `pnpm deploy:api` (новий білд на сервері). | ~1-2 хв     |
| **DB schema**     | НЕ запускати `down.sql` у production. Compensating migration → див. AGENTS.md hard-rule #4 (two-phase DROP).                                              | години-доба |
| **Feature flag**  | Coolify app env → toggle → Redeploy (no code change). Окрема `flags.ts` змінна.                                                                           | ~2 хв       |

Загальне правило: **rollback — single-step операція; recovery — багато-step**.
Якщо incident активний, спочатку rollback, потім root-cause-investigate.

## 6. Періодичні задачі (колишні n8n workflow-и)

n8n-шар виведено з репо ([ADR-0090](../../governance/adr/0090-n8n-decommissioned.md)); історичні workflow-JSON — у [permalink-снапшоті](https://github.com/SkOrDs-02/sergeant/blob/ffdf694cb60dcfeebc2c1de14887c5a8a1d71e6b/ops/n8n-workflows/).

1. **Субстрат:** серверні таймери / outbox за таблицею вибору в [ADR-0089](../../governance/adr/0089-job-substrates-outbox-broker-timer.md).
2. **Алерти:** server-side shipper `/api/internal/alerts/send` → Telegram ([`alert-bot-routing.md`](../../operations/observability/alert-bot-routing.md)).
3. **Деплой змін:** звичайний PR у `apps/server` → merge у `main` → вручну `pnpm deploy:api -- --yes` (автодеплою немає).

## 7. Куди дивитися першим

Decision-tree коли щось «не працює»:

```
                    ┌─ user-facing 5xx? ─────────► Sentry [server] + Coolify app logs
                    │
                    ├─ user-facing 4xx? ─────────► PostHog → user_session timeline
                    │
                    ├─ analytics drop? ──────────► PostHog → events page (signup_completed, etc)
                    │
"щось не так"  ─────┼─ alert у Telegram? ────────► docs/operations/observability/runbook.md §alert-decoder
                    │
                    ├─ DB / pool issue? ─────────► /health + ./database-connection-pooling.md
                    │
                    ├─ background job stuck? ────► /health/workers + Sentry [server]
                    │
                    ├─ HubChat / AI assistant? ──► Sentry [server] + `/api/chat` logs (OpenClaw decommissioned — ADR-0075)
                    │
```

Точкові посилання:

- **Sentry:** `https://sergeant-ops.sentry.io/issues/?project=<id>` — окремі projects per surface (web, server).
- **PostHog:** `https://app.posthog.com/project/<id>/events` — funnel breakdown за подіями з `analyticsEvents.ts`.
- **Coolify logs:** Coolify UI → app `sergeant-api-v2` → Logs (або SSH на VPS → `docker logs`). Historical: `railway logs` більше не актуальний для API.
- **Prometheus / Grafana:** **є.** Сервер експонує `GET /metrics` (bearer `METRICS_TOKEN`), `grafana-alloy` під Coolify скрейпить його і шле у **Grafana Cloud**; alert-rules з [`prometheus/alert_rules.yml`](../../operations/observability/prometheus/alert_rules.yml) залиті в Mimir і оцінюються в реальному часі, сигнал іде в Telegram. Дашборди й конфіг — у [`ops/`](../../../ops). Канон стека — [ADR-0015](../../governance/adr/0015-observability-stack.md); поточний зріз wiring-у — [`SLO.md § Статус wiring`](../../operations/observability/SLO.md#статус-wiring-чесний-зріз-2026-07-26), сценарії розслідування — [`observability/runbook.md`](../../operations/observability/runbook.md). Додаткові сигнали: Sentry + PostHog + Coolify healthchecks + n8n executions.
- **Postgres shell:** Coolify → Postgres resource → connection string (internal). **НЕ** використовуй для writes без compensating migration.

## 8. Routine maintenance

Регулярні задачі, які не повинні зупинитися без `@Skords-01`:

| Завдання                                       | Частота               | Runbook                                                                                                                             |
| ---------------------------------------------- | --------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| DB backup smoke-test                           | Тижнева               | [`./database-backup-restore.md`](./database-backup-restore.md)                                                                      |
| Encryption key rotation                        | Раз на 90 днів        | [`./encryption-key-rotation.md`](./encryption-key-rotation.md)                                                                      |
| API token rotation (Anthropic / Voyage / Mono) | Раз на 90 днів        | [`docs/start/instructions/rotate-secrets.md`](./rotate-secrets.md)                                                                  |
| Monobank token re-bind (per-user)              | On-demand (юзер-flow) | `apps/server/src/modules/mono/connection.ts` — endpoint `POST /api/mono/connect` (route у `apps/server/src/routes/mono-webhook.ts`) |
| PR Dependabot                                  | Тижнева (вівторок)    | [`docs/engineering/integrations/dependabot-usage.md`](../../engineering/integrations/dependabot-usage.md)                           |
| `pnpm docs:check-links`                        | Перед-merge per PR    | CI робить sам; локально для draft-PR-ів                                                                                             |
| Disaster-recovery drill                        | Раз на 6 місяців      | [`docs/start/instructions/test-backup-restore.md`](./test-backup-restore.md)                                                        |
| Migration `down.sql` drill                     | Per-PR (CI)           | [§ 8.1 «Migration down drill»](#81-migration-downsql-drill)                                                                         |
| Two-phase DROP authoring                       | Per-PR (CI)           | [§ 8.2 «Two-phase DROP»](#82-two-phase-drop-authoring)                                                                              |
| DB index audit (prod-replica snapshot)         | Раз на квартал        | [§ 9 «Index hygiene»](#9-index-hygiene)                                                                                             |
| Access review (хто має які доступи)            | Квартальна            | [`access-governance.md` § Periodic access review](./access-governance.md#3-periodic-access-review)                                  |

### 8.1. Migration `down.sql` drill

PR-32 з [`docs/work/specs/planning/pr-plan-2026-05.md`](https://github.com/Skords-01/Sergeant/blob/d068c73a2f21881d5c1305544fe99f3ea8be81f4/docs/90-work/planning/archive/pr-plan-2026-05.md). Repo policy в Hard Rule #4 ([`docs/governance/governance/rules/04-sql-migrations-sequential-two-phase.md`](../../governance/governance/rules/04-sql-migrations-sequential-two-phase.md)): production **ніколи не запускає `.down.sql`** — production rollback завжди = compensating migration. Але `apps/server/src/migrations/NNN_*.down.sql` лишається обов'язковим інструментом для local rollback-у під час incident response / hotfix testing / DBA-recovery без backup-у.

Раніше `.down.sql` валідувалися виключно `pnpm lint:migrations` (формальні `DROP`-правила два-фази + sequential numbering — статичний lint, що не виконує SQL). Drift в самих down-файлах — `DROP COLUMN` під колонку, яку перейменували, або забутий `DROP INDEX`, що дублює auto-drop через `CASCADE` — мовчав до моменту, коли DBA би відкочував руками вночі.

`pnpm db:drill:down` (на CI — job `Migration down drill (AGENTS rule #4)` у [`.github/workflows/ci.yml`](../../../.github/workflows/ci.yml)) виконує round-trip drill на свіжому `pgvector/pgvector:pg17` (SHA-pinned, ідентичний docker-compose):

1. **Phase A** — `DROP SCHEMA public CASCADE` → apply усі `NNN_*.sql` у lexicographic order → знімок схеми (tables, columns, indexes, constraints, sequences, enums) → SHA-256 fingerprint.
2. **Phase B** — у **зворотному порядку** apply `NNN_*.down.sql` для кожної міграції. Міграції без `.down.sql` — info-skip (legacy baseline 001–005, 007, 011, 034, 047, 056, 057, де down не потрібен).
3. **Phase C** — `DROP SCHEMA` ще раз → apply усі ups → знімок → fingerprint.
4. **Phase D** — порівняння fingerprint-ів A vs C. Не співпали → drill валиться, в логи летить JSON-diff (`onlyInA` / `onlyInB` per category — tables/columns/indexes/...).

**Локальний запуск** (швидше, ніж чекати CI):

```bash
pnpm db:up                                            # docker postgres
DATABASE_URL=postgresql://hub:hub@127.0.0.1:5432/hub \
  pnpm db:drill:down                                  # ~30s на 59 ups + 48 downs
```

Exit code `0` + останній рядок `drill_ok` з digest = pass. Exit code `1` + `drill_fingerprint_mismatch` або `drill_migration_failed` = впав; `file` поле каже, на якому `*.down.sql` зламалося.

**Що drill не покриває:** seed data (drill бере чистий schema), partition state (нові партиції `module_data_*` створюються динамічно за межами `.sql`), application-level invariants (RLS policies, тригери, що залежать від app-state). Для них діє окремий `database-backup-restore` runbook ([§ 8 «Disaster-recovery drill»](#8-routine-maintenance)) — повний restore production-snapshot-у на read-replica раз на 6 міс.

### 8.2. Two-phase DROP authoring

Hard Rule #4 ([`docs/governance/governance/rules/04-sql-migrations-sequential-two-phase.md`](../../governance/governance/rules/04-sql-migrations-sequential-two-phase.md)): **destructive `DROP TABLE` / `ALTER TABLE … DROP COLUMN` мають проходити дві фази, розведені у часі мінімум на 14 днів.** Сенс правила — дати running app-у час перестати читати/писати в колонку/таблицю перед тим, як її фізично прибрати. Один-PR-DROP частіше = production incident.

**Phase 1 (deprecate).** Окремий PR, що deploy-ить новий код, який більше не reads/writes до колонки/таблиці. Може бути за тиждень-два до Phase 2 — головне, щоб **на дату merge Phase 2 PR-у Phase 1 уже стояв на проді як мінімум 14 днів** (для відкату при необхідності).

**Phase 2 (drop).** Окрема міграція `apps/server/src/migrations/NNN_*.sql` робить `DROP`. У шапці міграції — машино-перевіряємий header:

```sql
-- NNN: коментар про контекст міграції
-- TWO-PHASE-DROP: introduced 2026-04-01 as deprecation; safe to drop after 2026-04-15

ALTER TABLE foo DROP COLUMN unused_blob;
```

Парсер `scripts/lint-migrations.mjs` (`pnpm lint:migrations`) перевіряє:

- `introduced YYYY-MM-DD` — день merge-у Phase 1 PR-у. Date має парситись як реальний календарний день (`2026-02-30` reject-иться).
- `safe to drop after YYYY-MM-DD` — день merge-у Phase 2 PR-у (або раніше). Має бути `≤` сьогодні **на CI-run**.
- Gap між двома датами `≥ 14` днів (константа `MIN_DEPRECATION_DAYS` у `lint-migrations.mjs`).
- Header регулярно case-insensitive, толерантний до whitespace, але точний у синтаксисі.

**Що CI ловить (`pnpm lint:migrations`):**

```text
❌ Migration NNN_xxx.sql contains destructive DROP without two-phase header.
   Hard Rule #4: see docs/start/instructions/operations-runbook.md § 8.2.

   First non-comment DROP line: apps/server/src/migrations/NNN_xxx.sql:42:
     DROP TABLE legacy_thing;

   Add (after the file header comment block):
     -- TWO-PHASE-DROP: introduced YYYY-MM-DD as deprecation; safe to drop after YYYY-MM-DD

   The two dates must be ≥ 14 days apart, and
   "safe to drop after" must already be in the past on merge day.
```

Інші режими fail:

- `TWO-PHASE-DROP header is malformed.` — є рядок `-- TWO-PHASE-DROP:`, але не матчить shape (пропущена дата, неправильний формат, типос).
- `TWO-PHASE-DROP header validation failed.` — header валідний, але `soak window` < 14 днів, OR одна з дат — не реальний календарний день, OR `safe to drop after` ще в майбутньому.

**Що CI допускає без header-а:**

- `DROP INDEX` — переоборотний (`CREATE INDEX` y тому самому файлі або у `.down.sql`).
- `DROP FUNCTION` — переоборотний з тіла міграції.
- `DROP` у `.down.sql` файлах — окрема перевірка (`isEmptyDownMigration`), header не потрібен.

**Legacy escape hatch (`-- ALLOW_DROP: <reason>`).** Прийнятий для backward-сumісності з міграціями, які лежали на main до запровадження структурованого header-у (e.g. `046_drop_module_data.sql`, `059_ai_usage_daily_est_cost_usd.down.sql`). Новий код **повинен** використовувати `TWO-PHASE-DROP:` — dates валідовуються машинно, ALLOW_DROP — ні.

**Workflow для нового DROP:**

1. **Tag day 0 (Phase 1):** open PR, що видаляє code-references до колонки/таблиці. Merge. Запам'ятати дату — це `introduced`.
2. **Wait ≥ 14 days.** За цей час якщо app проявить regression (читає видалену колонку) — Phase 1 rollback тривіальний (`git revert`), data ще на місці.
3. **Tag day N (Phase 2):** open PR з міграцією `NNN_drop_foo.sql`, header:
   ```sql
   -- TWO-PHASE-DROP: introduced YYYY-MM-DD (day 0) as deprecation; safe to drop after YYYY-MM-DD (today або раніше)
   ALTER TABLE … DROP COLUMN …;
   ```
4. CI прогонить `lint:migrations` + `migration-down-drill`. Drill також виконає `.down.sql` (для DROP COLUMN — `ADD COLUMN` зворотній), тож rollback procedure також тестується.
5. Merge Phase 2. Coolify pre-deploy (`node dist-server/migrate.js`) apply-нить міграцію на redeploy.

**Якщо забув про 14-day soak window:**

- Не подовжуй date-и руками щоб обійти лінтер — це опасно. Натомість: rebase Phase 2 PR-у та чекай.
- Якщо це абсолютно невідкладний security/data-loss fix — використай `-- ALLOW_DROP: <reason> (security incident YYYY-MM-DD)` як explicit override + посилання на postmortem. Lint пропустить, але reviewer має явно затвердити нестандартний шлях.

**Локальний прогон:**

```bash
pnpm lint:migrations         # парсер + всі pure-checks
node --test scripts/__tests__/lint-migrations.test.mjs   # unit + integration тести
```

### 8.3. Три сироти в `schema_migrations` — рішення: лишити

**Симптом.** `schema_migrations` у проді містить **131** запис при **128** forward-міграціях в образі. Розбіжність знайдено 2026-08-28 звіркою `/healthz` → `schemaDrift`; чек відпрацював правильно, це не його баг.

**Сироти** (запис є, файлу немає):

| Запис у леджері                | Що сталося                                                  |
| ------------------------------ | ----------------------------------------------------------- |
| `047_tg_topic_archive.sql`     | перейменовано в `048_…` (комміт `831ea60ad`)                |
| `096_fizruk_injuries.sql`      | перейменовано в `097_…` (комміт `989061f5d`)                |
| `097_finyk_fizruk_pk_text.sql` | перейменовано в `096_…` (комміти `0f8bd3c17` / `5e979d216`) |

Причина одна на всі три: перейменування вже застосованої міграції. Раннер трекає застосовані міграції за іменем файлу, тож під новим іменем той самий SQL виконався вдруге. Механіка й гейт, що це тепер блокує, — [Rule #4 § Перейменування вже застосованої міграції](../../governance/governance/rules/04-sql-migrations-sequential-two-phase.md).

**Пошкоджень немає.** Обидва повторні прогони пройшли успішно (раннер пише ім'я в леджер лише після виконання, тож невдалий прогін узагалі не лишив би запису): `097_fizruk_injuries` весь під `IF NOT EXISTS`, а `096_finyk_fizruk_pk_text` витримує повтор випадково — DROP+recreate FK і `ALTER … TYPE text` на вже-`text` колонці.

**Рішення: лишити записи як є.** Не видаляти.

- Функціонального ефекту нуль: раннер читає імена лише щоб пропустити вже застосовані файли, а ім'я без файлу не зіставляється ні з чим ніколи.
- Леджер — це журнал того, що фактично виконалось. Кожен із трьох рядків — правдиве твердження. `DELETE` стер би єдиний слід трьох інцидентів заради косметики.
- Ручний `DELETE` на проді — ненульовий ризик із нульовим виграшем.

**Єдина реальна ціна** — розбіжність 131 vs 128 у діагностиці. Закривається цим записом: наступний, хто побачить mismatch, читає таблицю вище замість повторного розслідування. Якщо кількість сиріт колись зросте вище трьох — це вже сигнал, що rename-гейт обійшли, і привід розслідувати, а не чистити.

## 9. Index hygiene

Постійний моніторинг DB indexes — щоб (а) часті queries не падали на seq-scan-ах при рості таблиць, (б) zero-scan indexes не з'їдали disk + INSERT/UPDATE write-amplification, (в) duplicate / overlapping indexes не накопичувалися від PR до PR.

Два компоненти, які працюють разом:

1. **Static heuristic linter** — `pnpm lint:db-indexes` (CI WARN-only). Сканує **нові** `*.up.sql` migrations у diff поточного PR-а проти `origin/main`. Шукає колонки виду `*_id` та `... REFERENCES <table>(...)`, які НЕ покриті жодним index-ом (inline `PRIMARY KEY` / `UNIQUE`, table-level constraint, окремий `CREATE INDEX` зі leading-column == FK column). У `--all` режимі сканує всю історію (baseline-audit). У `--strict` — fail-stop (поки що не enabled у CI; майбутній opt-in після baseline-cleanup-у).

   ```bash
   pnpm lint:db-indexes               # diff-режим (CI defaults)
   pnpm lint:db-indexes --all         # baseline audit (43 known warnings на 2026-05-13)
   pnpm lint:db-indexes --all --strict   # exit 1 на будь-якому warning
   ```

   Heuristic свідомо conservative — flag-ає FK без leading-column index навіть якщо є composite index, де FK column не на першому місці (Postgres-planner використає leading-column index для inequality / range queries, але point-lookup на FK column окремо seq-scan-не).

2. **Runtime audit script** — `pnpm db:index-audit` (manual, поза CI). Опитує `pg_stat_user_indexes` + `pg_stat_user_tables` живої БД і генерує markdown report з трьома секціями:
   - **Heavy seq-scan tables**: `seq_scan ≥ 1`, `live_rows ≥ 1000`, `seq_scan / max(idx_scan, 1) ≥ 0.5`. Сортовано за `seq_scan desc`.
   - **Unused indexes**: `idx_scan = 0`, non-unique, non-primary. Сортовано за `pg_relation_size desc` (найбільший waste — нагорі).
   - **Overlapping indexes**: пари `(a, b)` на одній таблиці, де `a.columns` — префікс `b.columns`. Postgres-planner може використати `b` для лук-апів `a` (якщо немає партикулярних INCLUDE / WHERE clause).

   ```bash
   # Read-only replica preferred — audit не пише.
   export DATABASE_URL=postgresql://<audit-user>:***@prod-replica:5432/sergeant
   pnpm db:index-audit > /tmp/audit.md            # stdout
   pnpm db:index-audit --write                     # docs/start/instructions/db-index-audit-YYYY-MM-DD.md
   ```

   Template + format: [`db-index-audit-template.md`](./db-index-audit-template.md).

### Як триажити audit-report

Для кожного row з 3-х секцій ухвали одне з:

- **Add index** (heavy seq-scan): окремий PR з `feat(server):` / `chore(server):`. Нова `NNN_add_<table>_<col>_idx.sql` міграція. `pnpm lint:db-indexes` має одразу зелено пройти для PR-а.
- **Drop unused index**: this is a DROP — **Hard Rule #4 two-phase обов'язковий**. Phase 1: deprecation marker (не пишемо, просто spec у PR-описі що це Phase 1 — index активно ловиться seq-scan-ом ≥14 днів). Phase 2: окремий PR з header `-- TWO-PHASE-DROP: introduced YYYY-MM-DD as deprecation; safe to drop after YYYY-MM-DD` ([§ 8.2](#82-two-phase-drop-authoring)).
- **Drop redundant overlapping index**: те ж саме — `DROP INDEX` через `-- TWO-PHASE-DROP:` header. Винятки: shorter index має INCLUDE-stored columns longer не має, або partial WHERE — manual confirm `EXPLAIN ANALYZE`.
- **Keep as-is з reason**: додай рядок у секцію `## Triage notes` audit-report-а: `idx_scan=0 because: <reason>` (e.g. `seasonal traffic — Q4 only`, `feature flag not yet activated`, `enforces uniqueness`).

### Чому НЕ автоматизувати

Auto-create / auto-drop indexes на основі stat-ів — anti-pattern:

- Stat-counter-и Postgres зануляються на restart / `pg_stat_reset()`. Restart Postgres-контейнера на VPS (Coolify upgrade) — і ти стер пам'ять про використання index-у. CI-decision на цій базі = вистрелити собі в ногу.
- INDEX на high-write table зі складною query-pattern-ою (наприклад, `mono_transaction` зі специфічним partial scope) — рішення повинна приймати людина з knowledge query-патернів. Heuristic тільки підсвічує candidates.
- Drop unused index без 14-day soak-вікна = guaranteed-incident, якщо у production raptam з'явиться seasonal-query, яка раніше йшла через цей index.

## 10. Як написати postmortem

Якщо incident → SEV-2+ або duration > 30min → обов'язково postmortem.

1. Branch: `postmortem/YYYY-MM-DD-<incident-name>`.
2. Файл: `docs/operations/postmortems/YYYY-MM-DD-<incident-name>.md` з template-ом з [`docs/start/instructions/write-postmortem.md`](./write-postmortem.md).
3. Структура: timeline (UTC) → impact (users + revenue) → root cause → fix → action items.
4. Action items → GitHub issues з label `postmortem-action-item`.
5. Review через PR (звичайний flow); merge після того, як `@Skords-01` (або acting on-call) одобрив.

## 11. Що НЕ робити

- ❌ `git push --force` у `main` або захищених гілках. Branch protection блокує, але не у admin-override-режимі — не override-и без incident.
- ❌ `pnpm db:migrate -- --rollback` у production. `down.sql` — для local rollbacks. Production rollback = compensating migration.
- ❌ Commit `.env`, `.env.production`, `*.pem`, `*.key`, `credentials.json`. `.gitignore` ловить більшість, але не все.
- ❌ Skip Husky hooks (`--no-verify`, `--no-gpg-sign`). Hard-rule #15. Якщо hook падає — fix root cause.
- ❌ Direct write у Postgres з psql-shell-у без compensating migration на наступний deploy. State drift = silent regressions.
- ❌ Rotate API-токен без оновлення відповідного env-var у Coolify/Vercel + redeploy. Production миттєво почне 401-ити upstream.
- ❌ Merge в `main` PR-и з failed CI. Branch protection блокує, але не у admin-override.

## Cross-links

- [AGENTS.md](../../../AGENTS.md) — repo policy, hard rules, scope enum, conventional-commit format.
- [`docs/operations/observability/runbook.md`](../../operations/observability/runbook.md) — production incident-flow, alert-decoder, PR Dependabot із breaking change.
- [`docs/engineering/architecture/service-catalog.md`](../../engineering/architecture/service-catalog.md) — surface-by-surface deploy + healthcheck + rollback table.
- [`docs/governance/security/disaster-recovery.md`](../../governance/security/disaster-recovery.md) — RPO/RTO targets, disaster classes.
- [`docs/governance/governance/incident-severity-policy.md`](../../governance/governance/incident-severity-policy.md) — SEV-1/2/3/4 mapping.
- [`docs/work/specs/planning/pr-plan-2026-05.md`](https://github.com/Skords-01/Sergeant/blob/d068c73a2f21881d5c1305544fe99f3ea8be81f4/docs/90-work/planning/archive/pr-plan-2026-05.md) — поточний 90-day roadmap (PR-37 — це він).

<!-- AUTO-GENERATED: PR-BACKLINKS-START -->

## Recent PRs

| PR                                                              | Title                                                                                                             | Merged     |
| --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | ---------- |
| [#92](https://bitbucket.org/skords01/sergeant/pull-requests/92) | fix(server,web): живий прогін AI-пайплайнів: обірвані відповіді OpenRouter, зламаний чат, дайджест і формат чисел | 2026-09-28 |
| [#88](https://bitbucket.org/skords01/sergeant/pull-requests/88) | fix(web): виправлення за браузерним web-аудитом 2026-09-27                                                        | 2026-09-28 |
| [#61](https://bitbucket.org/skords01/sergeant/pull-requests/61) | docs(docs): синк реєстру PR (#41-#64)                                                                             | 2026-09-26 |
| [#42](https://bitbucket.org/skords01/sergeant/pull-requests/42) | fix(web): фаза 0 аналітики Фініка v2: чесність чисел (Р4-Р7)                                                      | 2026-09-24 |
| [#13](https://bitbucket.org/skords01/sergeant/pull-requests/13) | docs(agents): вирівняти governance з фактом після переїзду на Bitbucket                                           | 2026-09-23 |

_Auto-derived from `docs/governance/pr-ledger/index.json`. Top 5 most recent PRs touching this file._
<!-- AUTO-GENERATED: PR-BACKLINKS-END -->
