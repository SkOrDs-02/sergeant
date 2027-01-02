---
name: sergeant-deploy-verify
description: "Use after a merge to main in Sergeant to confirm prod caught up: pnpm deploy:status, the deploy-api CI job, /health on the API. Read-only, never prints secrets; UA: чи доїхав деплой, перевір прод."
lang: uk
lang-reason: "Internal docs in Ukrainian (Hard Rule #15); EN trigger phrase in description for routing."
---

# Перевірка прод-деплою

> **Хмарна сесія:** `pnpm deploy:status` працює без токенів, за даними GitHub Deployments; решта через REST. Команди: [cloud-sessions.md](../../../docs/start/agents/cloud-sessions.md).

Скіл лише читає стан. Викочування (`pnpm deploy:api -- --yes` тощо) не входить: це рішення власника, див. [deploy-pipeline.md](../../../docs/operations/deploy/deploy-pipeline.md) § «Прод не оновлюється сам».

## Як деплоїться

- **Бекенд** (`sergeant-api-v2`, Coolify): джоба `Deploy API (after green CI)` у `.github/workflows/ci.yml`, лише на push у `main` і після `needs: [check, critical-flow, migration-lint, migration-down-drill]`. Вона викликає reusable `.github/workflows/deploy-api.yml`, який сам звіряє статус `finished`, задеплоєний коміт і `/health`.
- **Фронт** web і лендінг викочує Vercel з `main`, не CI.

## 1. Розрив прод ↔ main

```powershell
pnpm deploy:status
```

`scripts/deploy-status.mjs` сам читає токени з `D:\Sergeant\.env`, а де файлу немає, бере GitHub Deployments через `gh`. Не передавай токени аргументами, не друкуй `.env` і не згадуй імена токенів у командах. Вердикт по бекенду точний (Coolify знає коміт), по фронту з токенами це оцінка за часом, а за GitHub Deployments теж коміт.

## 2. Джоба деплою

```powershell
gh run list --branch main --workflow ci.yml --limit 3
gh run view <run-id> --json jobs --jq '.jobs[] | select(.name | startswith("Deploy API")) | {conclusion, url}'
```

`skipped`/зелена з позначкою «пропущено» без деплою: немає секретів `COOLIFY_URL`/`COOLIFY_TOKEN` або впала обовʼязкова джоба. Червона: `gh run view <run-id> --log-failed` (скіл `sergeant-ci-watch`).

## 3. Живі ендпоінти

`curl` заборонений у `.claude/settings.json`, тому PowerShell:

```powershell
(Invoke-WebRequest -UseBasicParsing https://api.sergeant.com.ua/health).StatusCode
(Invoke-WebRequest -UseBasicParsing https://app.sergeant.com.ua).StatusCode
(Invoke-WebRequest -UseBasicParsing https://sergeant.com.ua).StatusCode
```

- API: `/health` віддає `200` і тіло `ok` (`apps/server/src/http/health.ts`). Версії він не знає, тому коміт звіряй через `pnpm deploy:status`. Публічні також `/livez` і `/readyz`; `/healthz` і `/metrics` закриті `METRICS_TOKEN`, їх не чіпай.
- Прод-origin-и web: `PROD_ORIGINS` у `apps/server/src/http/cors.ts` (`app.sergeant.com.ua`, `sergeant.vercel.app`); канонічні хости web у `apps/web/src/core/observability/deployEnvironment.ts`. Їх узгодженість стереже `scripts/check-canonical-hosts.mjs`. Якщо домени змінились, бери їх звідти, а не з цього скіла.

## 4. Звіт

Бекенд: коміт у проді vs `main`, стан джоби, код `/health`. Фронт: вердикт `deploy:status`. Якщо прод відстає більше, ніж на коміти цієї сесії, назви кількість комітів і поверхні, рішення про ручний деплой за власником.

Owner-скіл: [`.agents/skills/sergeant-deploy-and-observability/SKILL.md`](../../../.agents/skills/sergeant-deploy-and-observability/SKILL.md). Playbook: [`docs/start/instructions/release.md`](../../../docs/start/instructions/release.md), регресія в проді [`docs/start/instructions/hotfix-prod-regression.md`](../../../docs/start/instructions/hotfix-prod-regression.md).
