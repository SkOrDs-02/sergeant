# Post-deploy smoke tests — runbook

> **Last touched:** 2026-12-15 by @claude (смоук після кожного автодеплою бекенду через `workflow_call` з ci.yml; раніше 2026-09-17: `deployment_status` не спрацьовує для Coolify-деплою API). **Next review:** 2026-12-16.
> **Status:** Active

> **Статус автоматизації:** [`.github/workflows/post-deploy-smoke.yml`](../../../.github/workflows/post-deploy-smoke.yml) закомічений — `deployment_status` + cron 06:30 UTC + `workflow_dispatch`. Локально — CLI [`scripts/post-deploy-smoke.mjs`](../../../scripts/post-deploy-smoke.mjs) + [`scripts/smoke-tests.json`](../../../scripts/smoke-tests.json).

Цей runbook описує, як працюють **post-deploy smoke tests** для Sergeant API — і що робити, коли cron / deploy-hook каже, що щось зламалось.

Sister-сторінки:

- [`docs/engineering/testing/pact-drift-runbook.md`](./pact-drift-runbook.md) — daily staging Pact drift check.
- [`docs/engineering/architecture/api-contracts.md`](../architecture/api-contracts.md) — як працює Pact pipeline загалом.
- [`.github/workflows/post-deploy-smoke.yml`](../../../.github/workflows/post-deploy-smoke.yml) — cron + deploy hook.
- [`scripts/post-deploy-smoke.mjs`](../../../scripts/post-deploy-smoke.mjs) — CLI runner.
- [`scripts/smoke-tests.json`](../../../scripts/smoke-tests.json) — конфіг із списком endpoint-ів.

## TL;DR

| Що бачу                                                                                      | Що це означає                                                                                                             | Перший крок                                                                             |
| -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| GitHub-issue `[Smoke] Post-deploy smoke failed — <env> YYYY-MM-DD` (label `smoke-test-fail`) | `post-deploy-smoke` workflow знайшов ≥1 endpoint з verdict `fail` (status / latency / shape mismatch).                    | Відкрий issue → `smoke-report` artifact → класифікуй failures.                          |
| `post-deploy-smoke` job `failure` на `deployment_status` trigger                             | Deploy завершився, але smoke завалився — кандидат на **rollback**.                                                        | Перевір `GITHUB_STEP_SUMMARY` цього run-у; якщо user-facing → пуш rollback або hotfix.  |
| `post-deploy-smoke` job `failure` на schedule                                                | Drift після deploy, який раніше пройшов smoke (e.g. dep-провайдер outage Mono/Anthropic, або running-handler regression). | Перевір зовнішні dep-status (Mono, Anthropic), Sentry на runtime-помилки, Coolify logs. |
| Issue reopen-ається > 2x за тиждень                                                          | Flaky endpoint **або** real regression, який ще не закомічили.                                                            | Eskalate: pair з owner → patch або тимчасово понизь tier на `extended`.                 |

## Як працює workflow

- Файл: [`.github/workflows/post-deploy-smoke.yml`](../../../.github/workflows/post-deploy-smoke.yml) (§ Workflow YAML — дзеркало).
- Тригери:
  - `workflow_dispatch` з `base_url` / `tier` / `strict` inputs (ad-hoc прогон з UI Actions).
  - `workflow_call` з 2026-12-15: джоба `post-deploy-smoke` у [`ci.yml`](../../../.github/workflows/ci.yml) кличе цей файл після `deploy-api`, лише коли деплой справді викотив коміт. Ціль `https://api.sergeant.com.ua`, тир `critical`, сесійний тест `auth:me-session` пропущено, секрети не передаються (`/healthz` перевіряється як закритий, 401). До цього workflow не мав цілі зовсім: `STAGING_BASE_URL` не задано, і кожен щотижневий прогін падав на конфігу.
  - `deployment_status` — стартує одразу після успішного GitHub deployment-у (e.g. Vercel preview). `if: deployment_status.state == 'success'`. **Застереження (2026-09-17):** для бекенду цей тригер де-факто мертвий — Coolify не створює GitHub deployment і не шле `deployment_status` (див. [`apps/server/AGENTS.md § Health`](../../../apps/server/AGENTS.md)); API-деплой покривають лише cron і `workflow_dispatch`.
  - `schedule: "30 6 * * *"` — 06:30 UTC щодня, на 30 хв пізніше за `pact-drift` (06:00 UTC), щоб триaге-лейн не coalesce-ився.
- Скрипт: [`scripts/post-deploy-smoke.mjs`](../../../scripts/post-deploy-smoke.mjs) — параметри: `--base-url`, `--report`, `--json`, `--config`, `--tier`, `--only`, `--skip`, `--strict`, `--dry-run`, `--concurrency`.
- Конфіг: [`scripts/smoke-tests.json`](../../../scripts/smoke-tests.json) — JSON-список тестів.
- Idempotent issue: один open issue з label `smoke-test-fail` (Mirrors `pact-drift.yml` + `db-backup-verify.yml`).

### Як читається verdict

Скрипт для кожного endpoint-а заміряє **status / latency / shape**, потім reducer вирішує verdict.

| Verdict   | Коли                                                                                                                                                                            | Деталі                                                                                                                                       |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| ✅ `pass` | HTTP-status == `expectedStatus`, latency ≤ `latencyBudgetMs`, response-shape (якщо описана) збігається.                                                                         | —                                                                                                                                            |
| ⚠️ `warn` | Status + shape OK, але latency `budget < latency ≤ 2×budget`.                                                                                                                   | Не блокує merge (без `--strict`). Сигнал «backend deps повільні». Часто dep-driven (Mono Open API throttle, Anthropic queue).                |
| ❌ `fail` | Status mismatch **або** latency > 2×budget **або** shape mismatch (missing field, type mismatch, null замість string) **або** fetch-error (connection refused / DNS / timeout). | Real liveness regression. Створюється issue `smoke-test-fail`. На `deployment_status` тригері — кандидат на rollback (якщо `critical` tier). |
| ⏭️ `skip` | Зарезервовано (наразі не використовується — конфіг включає всі тести; `--skip` flag-ом можна виключити named tests).                                                            | —                                                                                                                                            |

### Exit-коди і життєвий цикл issue (2026-08-23)

| Код | Значення                                           | Наслідок                                                   |
| --- | -------------------------------------------------- | ---------------------------------------------------------- |
| `0` | Усі критичні ендпоінти живі й у межах SLO          | Закриває відкритий `[Smoke]`-issue з коментарем            |
| `1` | ≥1 реальне падіння                                 | Створює / оновлює `smoke-test-fail`-issue, валить workflow |
| `2` | Чекер не запустився (немає `TARGET_BASE_URL` тощо) | Валить workflow **без** issue                              |

Доти гейт стояв на `steps.smoke.outcome == 'failure'`, який зливає `1` і `2`, а закривати issue workflow не вмів узагалі.

Історичний приклад, чому це коштує довіри до сигналу: issue [#378](https://github.com/SkOrDs-02/sergeant/issues/378) (2026-07-21) відрапортував «1 pass / 14 fail» на Preview-оточенні, де **всі** 14 падінь — HTTP 401 із тілом `Protected deployment`. Це Vercel SSO на preview-деплої, а не liveness-регресія. Той конкретний клас хибних спрацювань уже закритий гейтом `vars.SMOKE_ALLOWED_BASE_URL` на рівні `job.if` (див. § Як працює workflow), але issue лишався відкритим ще місяць після фіксу — бо закривати його не було кому.

## Setup

### Required secrets

| Secret                   | Where                                 | Why                                                                                                                                                    |
| ------------------------ | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `STAGING_BASE_URL`       | GitHub → Settings → Secrets → Actions | Default target для cron-у. Override-иться `workflow_dispatch.base_url`.                                                                                |
| `STAGING_SESSION_COOKIE` | GitHub → Settings → Secrets → Actions | Better Auth session cookie (формат `session=...`) для тестів із `"auth": "session"`. Без нього вони ранять анонімно (часто → 401, що теж valid smoke). |

Для PR / preview deployment-ів `TARGET_BASE_URL` беруть із `deployment_status.environment_url` (Vercel populates це). Якщо deploy провайдер не сетить `environment_url` — упади fallback на `STAGING_BASE_URL`.

### Як отримати `STAGING_SESSION_COOKIE`

1. Відкрий staging app у браузері, залогінься як **smoke-test user** (рекомендую окремий dedicated account, не персональний).
2. DevTools → Application → Cookies → знайди `better-auth.session_token` (або тaнк назву ключа, який віддає Better Auth).
3. Скопіюй у форматі `better-auth.session_token=<value>` (з усіма `;`-separated cookie-attributes якщо треба передати кілька). Один-рядковий формат, бо ми кидаємо це у HTTP-header `cookie:`.
4. У GH Secrets збережи як `STAGING_SESSION_COOKIE`.
5. Cookie прострочується раз на ~30 днів — постав reminder продовжити, або налаштуй cron, що поновлює його через scripted login (далеко за межами цієї PR).

## Як прогнати локально

### Dry-run (без HTTP)

```bash
node scripts/post-deploy-smoke.mjs --dry-run
node scripts/post-deploy-smoke.mjs --dry-run --tier critical
```

Друкує список тестів із бюджетами і auth-mode-ами, без жодного HTTP-виклику.

### Проти локального dev-сервера

```bash
pnpm dev:server &  # http://localhost:3000

node scripts/post-deploy-smoke.mjs \
  --base-url http://localhost:3000 \
  --tier critical \
  --report /tmp/smoke-report.md
```

Anonymous-критичні endpoints (`/livez`, `/readyz`, `/api/status`, `/api/push/vapid-public`) мають бути зеленими одразу. `/healthz` і `/health/workers` мають `auth: "metrics"`: із `SMOKE_METRICS_TOKEN` (= серверний `METRICS_TOKEN`, секрет репо `SMOKE_METRICS_TOKEN`) перевіряється форма, без нього тест чекає 401 `unauthorized`, тобто що гейт закритий (sec-40). `auth:me-session` буде або skip-нутий, або 401 без cookie — це нормально для dry-перевірки скрипту.

### Проти staging (як CI)

```bash
export STAGING_BASE_URL=https://staging.sergeant.example.com
export STAGING_SESSION_COOKIE="better-auth.session_token=..."

node scripts/post-deploy-smoke.mjs --tier all --strict
```

`--strict` робить warn → fail (для жорсткої перевірки SLO).

## Як додати новий тест

1. Відкрий [`scripts/smoke-tests.json`](../../../scripts/smoke-tests.json).
2. Додай новий запис у `tests`. Мінімум потрібно `name` і `path`. Решта береться з `defaults`.
3. Поля:
   - `name` — унікальний ID (e.g. `"finyk:transactions-list"`). Використовується у `--only` / `--skip`.
   - `method` — `GET` / `POST` / `PUT` / `PATCH` / `DELETE`. Default: `GET`.
   - `path` — relative-path від `base_url`, можна включати query-string (e.g. `"/api/v1/barcode?barcode=4820010840443"`).
   - `expectedStatus` — number. Default: `200`.
   - `latencyBudgetMs` — SLO. Default: `2500` ms.
   - `timeoutMs` — hard cutoff. Default: `8000` ms.
   - `auth` — `"none"` або `"session"` (передасть `cookie:` header).
   - `tier` — `"critical"` (rollback-candidate) або `"extended"` (informational).
   - `shape` — recursive type-skeleton, e.g. `{ "user": { "id": "string", "email": "string" } }`. Підтримує `"<type>?"` для optional / nullable полів.
   - `expectedBodyContains` — substring для non-JSON endpoints (e.g. `/metrics` має містити `# HELP`).
   - `headers` — додаткові headers.
   - `body` — request body (для POST/PUT/PATCH).
4. Прогон `node scripts/post-deploy-smoke.mjs --dry-run --only <new-name>` для перевірки, що config parse-иться.
5. Прогон проти dev-сервера: `node scripts/post-deploy-smoke.mjs --base-url http://localhost:3000 --only <new-name>`.
6. Open PR. CI прогонить unit-tests на pure-logic частину; новий тест автоматично включається у наступний staging-deploy + 06:30 UTC cron.

## Triage playbook

Якщо `[Smoke] Post-deploy smoke failed` issue з'явився:

1. **Класифікуй failures** з `smoke-report` artifact:
   - `fetch_error` (DNS / connection refused / timeout) — deploy не доступний з GH runner-а: перевір DNS staging-домену, статус деплоя на Coolify/Vercel, чи WAF не блочить GH-IPS.
   - `status_mismatch` (5xx) — runtime crash; перевір Sentry → grouped by `route:<path>`.
   - `status_mismatch` (401 на endpoint, що раніше повертав 200) — `STAGING_SESSION_COOKIE` прострочився; поновіть.
   - `shape_mismatch` — handler змінив response shape; одна з: a) PR-42 contract update забутий, b) infra додала middleware, що нормалізує/обрізає тіло, c) handler bug.
   - `latency_severe_overrun` — DB connection pool exhausted? зовнішній API провайдер повільний? Перевір Coolify Postgres metrics/logs, Anthropic / Voyage / Mono dashboards.
2. **Якщо `deployment_status` тригер + `critical` tier завалився:**
   - **Rollback first, fix second.** GitHub → Deployments → revert.
   - Опен hotfix-PR, recreate smoke вручну через `workflow_dispatch` після hotfix-merge.
3. **Якщо schedule-тригер (06:30 UTC) завалився, але дeplоy 8h тому пройшов smoke:**
   - Зовнішній dep outage (Mono Open API частий suspect).
   - Anthropic queue / RAG endpoint timeout — перевір `pact-drift` (06:00 UTC) — якщо там теж warn-и, це не handler regression, це provider degradation.
4. **Persistent flaky:**
   - Опуст tier на `extended` (інформаційний). Issue має ремаінути open, поки root cause не виправлений.
   - Додай Sentry alert на той endpoint (через `apps/server/src/obs/anthropicBudgetGuard.ts` pattern) — тоді smoke на ньому стане **дублюючим сигналом**, а не primary.

## Як це доповнює pact-drift

| Аспект                  | `pact-drift.yml` (06:00 UTC)                               | `post-deploy-smoke.yml` (deployment + 06:30 UTC)                            |
| ----------------------- | ---------------------------------------------------------- | --------------------------------------------------------------------------- |
| Що ловить               | **Schema** drift (missing/typeswap/extra field).           | **Liveness** drift (5xx, timeout, latency SLO).                             |
| Джерело очікувань       | `packages/api-client/pacts/*.json` (consumer-driven Pact). | `scripts/smoke-tests.json` (curated list of critical endpoints).            |
| Виконується             | Тільки cron + manual.                                      | Cron + manual + **deployment_status** (запускається після кожного deploy).  |
| Critical/optional split | Один tier (всі mutations skipped by default).              | Two tiers: `critical` (rollback-кандидат) + `extended` (информаційний).     |
| Action on fail          | Issue `contract-drift` + tech-debt.                        | Issue `smoke-test-fail` + tech-debt. Можна rollback-нути у deploy provider. |

Обидва running side-by-side — schema drift не блокує deploy (бо ловиться щодня); liveness drift ловиться миттєво після rollout лише там, де приходить `deployment_status` (Vercel). Для API на Coolify події немає, тож «блокує deploy» тут не діє — регресію бекенду побачить ранковий cron або ручний `workflow_dispatch` одразу після деплою.

## Майбутні розширення

- **Rollback automation:** на `critical`-tier fail після `deployment_status` — автоматичний rollback у Coolify / Vercel API.
- **Latency histograms:** замість єдиного `latencyBudgetMs`, мати p50/p95/p99 budgets, заміряти кілька runs.
- **Sentry route**: окремий alert-route `smoke-test-fail` через server-side alert pipeline `/api/internal/alerts/send` (#2535; n8n WF-98 виведено — ADR-0090).
- **Mutation tests opt-in:** `--include-mutations` для `POST /api/auth/sign-in` із dedicated test-user-ом — щоб ловити Better Auth regression. Зараз skipped, бо мутації забруднюють staging state.

## Workflow YAML

Workflow YAML (дзеркало [`.github/workflows/post-deploy-smoke.yml`](../../../.github/workflows/post-deploy-smoke.yml) — редагуй workflow у `.github/`, потім синхронізуй секцію нижче):

```yaml
name: Post-deploy smoke

# Owner: @klas149 (solo maintainer).
# Triage: if this job fails, an issue tagged `smoke-test-fail` is auto-opened
#         (idempotent — same pattern as pact-drift / db-backup-verify). Runbook:
#         `docs/engineering/testing/smoke-tests.md`.
# Why this workflow exists: complements `pact-drift.yml` (schema regression)
#         with **liveness** regression. Pact-drift catches "wire shape
#         changed"; this catches "endpoint stopped responding / SLO
#         regressed". Triggered after deploys (manual + deployment_status).

# Щотижня і вручну з 2026-09-30 (ADR-0102): на PR і push у main біжить тільки ci.yml.
# З 2026-12-15 ще й після кожного автодеплою бекенду: джоба `post-deploy-smoke`
# у ci.yml викликає цей файл через `workflow_call` з прод-адресою API і тиром
# critical. Секретів вона не передає: сесійний тест пропускається (`skip`),
# а `/healthz` перевіряється як закритий (401). До того workflow ні разу не
# мав цілі: `STAGING_BASE_URL` не задано, і щотижневий прогін падав на конфігу.
on:
  workflow_call:
    inputs:
      base_url:
        required: true
        type: string
      tier:
        required: false
        type: string
        default: critical
      skip:
        description: "Comma-separated test names to skip"
        required: false
        type: string
        default: ""
  workflow_dispatch:
    inputs:
      base_url:
        description: "Target base URL override (default: $TARGET_BASE_URL / $STAGING_BASE_URL)"
        required: false
        type: string
      tier:
        description: "Test tier filter"
        required: false
        type: choice
        options:
          - critical
          - extended
          - all
        default: all
      strict:
        description: "Treat latency-over-budget warnings as failures"
        required: false
        type: boolean
        default: false
  schedule:
    - cron: "30 6 * * 1"

permissions:
  contents: read
  issues: write
  deployments: read

concurrency:
  group: post-deploy-smoke-${{ github.event.deployment_status.environment || inputs.base_url || 'default' }}
  cancel-in-progress: false

jobs:
  smoke:
    name: Run post-deploy smoke tests
    runs-on: ubuntu-latest
    timeout-minutes: 10
    # `environment_url` приходить із payload-у `deployment_status`, який
    # пише будь-хто з правом на deployments — тож пускаємо лише успішний
    # деплой, чий URL починається з дозволеного префікса
    # `vars.SMOKE_ALLOWED_BASE_URL` (порожня змінна = не пускаємо нікого;
    # `secrets` у `jobs.<job_id>.if` заборонені й ламають увесь файл).
    # Vercel preview цей гейт і так не проходить: він закритий ще до
    # роутингу і віддає самі 401.
    if: |
      github.event_name != 'deployment_status' ||
      (github.event.deployment_status.state == 'success' &&
      vars.SMOKE_ALLOWED_BASE_URL != '' &&
      startsWith(github.event.deployment_status.environment_url,
      vars.SMOKE_ALLOWED_BASE_URL))
    env:
      TARGET_BASE_URL: >-
        ${{ inputs.base_url
            || github.event.deployment_status.environment_url
            || secrets.STAGING_BASE_URL }}
      STAGING_SESSION_COOKIE: ${{ secrets.STAGING_SESSION_COOKIE }}
      # Bearer для `auth: metrics` (`/healthz`, `/health/workers`, sec-40).
      # Секрет не задано → ці тести перевіряють, що гейт закритий (401).
      SMOKE_METRICS_TOKEN: ${{ secrets.SMOKE_METRICS_TOKEN }}
      # Другий, незалежний від payload-у бар'єр: скрипт відмовиться слати
      # сесійну куку на хост поза цим списком.
      SMOKE_ALLOWED_HOSTS: >-
        ${{ vars.SMOKE_ALLOWED_BASE_URL || secrets.STAGING_BASE_URL }}

    steps:
      # actions/checkout v6.0.2 (SHA-pinned for supply-chain hardening)
      - uses: actions/checkout@de0fac2e4500dabe0009e67214ff5f5447ce83dd

      # actions/setup-node v6.4.0 (SHA-pinned for supply-chain hardening)
      - uses: actions/setup-node@820762786026740c76f36085b0efc47a31fe5020 # v7.0.0
        with:
          node-version: "20"

      - name: Run smoke checker
        id: smoke
        continue-on-error: true
        # Inputs ідуть через env, а не підстановкою в shell.
        env:
          SMOKE_TIER: ${{ inputs.tier || 'all' }}
          SMOKE_SKIP: ${{ inputs.skip }}
        run: |
          set -euo pipefail

          if [ -z "${TARGET_BASE_URL:-}" ]; then
            echo "::error::TARGET_BASE_URL is not set. Configure STAGING_BASE_URL secret or pass base_url input. See docs/engineering/testing/smoke-tests.md § Setup."
            exit 2
          fi

          mkdir -p dist
          ARGS=(
            --base-url "$TARGET_BASE_URL"
            --report dist/smoke-report.md
            --json dist/smoke-report.json
            --tier "$SMOKE_TIER"
          )
          if [ -n "$SMOKE_SKIP" ]; then
            ARGS+=(--skip "$SMOKE_SKIP")
          fi
          if [ "${{ inputs.strict }}" = "true" ]; then
            ARGS+=(--strict)
          fi

          set +e
          node scripts/post-deploy-smoke.mjs "${ARGS[@]}"
          SMOKE_EXIT=$?
          set -e

          echo "smoke_exit=$SMOKE_EXIT" >> "$GITHUB_OUTPUT"

          {
            echo "### Post-deploy smoke"
            echo ""
            echo "- **Base URL:** \`$TARGET_BASE_URL\`"
            echo "- **Tier:** \`$SMOKE_TIER\`"
            echo "- **Exit code:** \`$SMOKE_EXIT\` (0=clean, 1=failures, 2=script error)"
            echo ""
            echo "<details><summary>Full report</summary>"
            echo ""
            cat dist/smoke-report.md
            echo ""
            echo "</details>"
          } >> "$GITHUB_STEP_SUMMARY"

          exit "$SMOKE_EXIT"

      - name: Upload smoke report
        if: always()
        # actions/upload-artifact v4.4.3 (SHA-pinned for supply-chain hardening)
        uses: actions/upload-artifact@b7c566a772e6b6bfb58ed0dc250532a479d7789f
        with:
          name: smoke-report
          path: dist/smoke-report.*
          retention-days: 14

      - name: Create / refresh smoke-test-fail issue
        # AI-CONTEXT: гейт по `smoke_exit == 1` (реальні падіння), а не по
        # `outcome == 'failure'`, який зливає їх із кодом 2 = чекер не зміг
        # запуститись (немає TARGET_BASE_URL). Помилка конфігурації має
        # валити workflow, а не з'являтись у беклозі як liveness-регресія.
        if: steps.smoke.outputs.smoke_exit == '1' && github.event_name != 'workflow_dispatch'
        # actions/github-script v8.0.0 (SHA-pinned for supply-chain hardening)
        uses: actions/github-script@ed597411d8f924073f98dfc5c65a23a2325f34cd
        env:
          SMOKE_TIER: ${{ inputs.tier || 'all' }}
        with:
          github-token: ${{ secrets.GITHUB_TOKEN }}
          script: |
            const fs = require('node:fs');
            const date = new Date().toISOString().slice(0, 10);

            let report = '';
            try {
              report = fs.readFileSync('dist/smoke-report.md', 'utf-8');
            } catch (err) {
              report = `_No report artifact: ${err.message}_`;
            }

            const trigger = context.eventName;
            const env =
              context.payload?.deployment_status?.environment ?? (process.env.TARGET_BASE_URL || 'staging');
            const tier = process.env.SMOKE_TIER || 'all';
            // Ціль і тир у назві: прод-смоук не закриває issue стейджингу, а
            // тир critical не закриває падіння тесту з ширшого тиру.
            const key = `— ${env} (${tier})`;
            const title = `[Smoke] Post-deploy smoke failed ${key} ${date}`;
            const runUrl = `${context.serverUrl}/${context.repo.owner}/${context.repo.repo}/actions/runs/${context.runId}`;
            const body = [
              '## Post-deploy smoke failed',
              '',
              `**Run:** ${runUrl}`,
              `**Date:** ${new Date().toISOString()}`,
              `**Environment:** \`${env}\``,
              `**Triggered by:** \`${trigger}\``,
              '',
              'One or more critical endpoints returned an unexpected status,',
              'latency above SLO budget, or shape mismatch right after deploy.',
              'This is a **liveness regression** signal — the deployed copy is',
              'not serving the expected contract.',
              '',
              'Follow [`docs/engineering/testing/smoke-tests.md`](../../blob/main/docs/engineering/testing/smoke-tests.md)',
              'for triage. TL;DR:',
              '',
              '1. Open the run above → `smoke-report` artifact for the full table.',
              '2. Classify: dep outage (Anthropic/Mono/Voyage) vs handler regression vs config.',
              '3. If regression — block next deploy + rollback if user-facing.',
              '',
              '---',
              '',
              '<details><summary>Latest report (markdown)</summary>',
              '',
              report,
              '',
              '</details>',
              '',
              'cc @SkOrDs-02',
            ].join('\n');

            const { data: issues } = await github.rest.issues.listForRepo({
              owner: context.repo.owner,
              repo: context.repo.repo,
              state: 'open',
              labels: 'smoke-test-fail',
              per_page: 100,
            });
            const existing = issues.find(
              (i) => i.title.startsWith('[Smoke]') && i.title.includes(key),
            );

            if (existing) {
              await github.rest.issues.createComment({
                owner: context.repo.owner,
                repo: context.repo.repo,
                issue_number: existing.number,
                body: [
                  `### Re-detected on ${date} (${env})`,
                  '',
                  `**Run:** ${runUrl}`,
                  '',
                  '<details><summary>Latest report (markdown)</summary>',
                  '',
                  report,
                  '',
                  '</details>',
                ].join('\n'),
              });
              core.info(`Updated existing issue #${existing.number}.`);
            } else {
              const created = await github.rest.issues.create({
                owner: context.repo.owner,
                repo: context.repo.repo,
                title,
                body,
                labels: ['smoke-test-fail', 'tech-debt'],
              });
              core.info(`Created new issue #${created.data.number}.`);
            }

      - name: Close the smoke-test-fail issue when the deploy is healthy
        # Друга половина храповика — див. той самий крок у pact-drift.yml.
        if: steps.smoke.outputs.smoke_exit == '0' && github.event_name != 'workflow_dispatch'
        # actions/github-script v8.0.0 (SHA-pinned for supply-chain hardening)
        uses: actions/github-script@ed597411d8f924073f98dfc5c65a23a2325f34cd
        env:
          SMOKE_TIER: ${{ inputs.tier || 'all' }}
        with:
          github-token: ${{ secrets.GITHUB_TOKEN }}
          script: |
            const runUrl = `${context.serverUrl}/${context.repo.owner}/${context.repo.repo}/actions/runs/${context.runId}`;
            const env =
              context.payload?.deployment_status?.environment ?? (process.env.TARGET_BASE_URL || 'staging');
            const { data: issues } = await github.rest.issues.listForRepo({
              owner: context.repo.owner,
              repo: context.repo.repo,
              state: 'open',
              labels: 'smoke-test-fail',
              per_page: 100,
            });
            const tier = process.env.SMOKE_TIER || 'all';
            // Закриває лише issue тієї самої цілі, і лише тир, який цей прогін
            // покрив: прогін `all` покриває будь-який тир, `critical` лише свій.
            const covers = (t) =>
              t.includes(`— ${env} (${tier})`) ||
              (tier === 'all' && t.includes(`— ${env} (`));
            for (const issue of issues.filter(
              (i) => i.title.startsWith('[Smoke]') && covers(i.title),
            )) {
              await github.rest.issues.createComment({
                owner: context.repo.owner,
                repo: context.repo.repo,
                issue_number: issue.number,
                body: [
                  `### Recovered — ${new Date().toISOString().slice(0, 10)} (${env})`,
                  '',
                  `Post-deploy smoke пройшов чисто: ${runUrl}`,
                  '',
                  'Закрито автоматично. Якщо liveness-регресія повернеться,',
                  'workflow відкриє новий issue.',
                ].join('\n'),
              });
              await github.rest.issues.update({
                owner: context.repo.owner,
                repo: context.repo.repo,
                issue_number: issue.number,
                state: 'closed',
                state_reason: 'completed',
              });
              core.info(`Closed issue #${issue.number}`);
            }

      - name: Fail the job on smoke failure or checker error
        if: steps.smoke.outcome == 'failure'
        run: |
          if [ "${{ steps.smoke.outputs.smoke_exit }}" = "1" ]; then
            echo "::error::Post-deploy smoke detected ≥1 failure. See dist/smoke-report.md."
          else
            echo "::error::post-deploy-smoke checker could not run (exit '${{ steps.smoke.outputs.smoke_exit }}'). Це помилка конфігурації, не liveness-регресія — див. docs/engineering/testing/smoke-tests.md § Setup."
          fi
          exit 1
```
