# Agents in Sergeant

> **Last touched:** 2027-01-02 by @claude (хмарні сесії, cloud-sessions.md); раніше 2026-12-29 by @claude (автомерж бере й гілки `codex/`; раніше 2026-12-15: лише правила і маршрути, деталі в доках і скілах). **Next review:** 2027-01-09.
> **Status:** Active

> **If you are an agent:** start with `.agents/skills/sergeant-start-here/SKILL.md`, then load one owner skill for the primary touched surface. Load extra workflow/squad/helper skills only when `docs/start/agents/agent-workflows.md` or the routing catalog explicitly says to. The routing catalog lives in `docs/start/agents/agent-skills-catalog.md`.

## Agent harnesses & routing

Активні харнеси **Claude Code** і **Codex**, обидва читають цей файл і `.agents/skills/`. Їхній конфіг живе поза чекаутом, крім `.agents/harness-versions.json`, `.codex/`, `.claude/` і `.mcp.json` ([harness-config.md](./docs/start/agents/harness-config.md)).

- **Source of truth.** For policy and hard rules this file wins; `CLAUDE.md` is a thin wrapper. One primary owner skill per task, a second only when the catalog or workflow says so.
- **Загальні агенти без контексту репо.** Глобальні engineering-ролі харнеса (frontend, backend, code review тощо) не правлять код у `apps/**` і `packages/**`: вони не знають Hard Rules. Там правлять лише репо-агенти (`.claude/agents/*.md`, для Codex `.codex/agents/*.toml`) і specialist-скіли з таблиці.
- **Tools you don't have.** Інструмент, якого в тебе немає, належить іншому харнесу: бери свій еквівалент. Токени MCP живуть у глобальному конфігу, не в git.

**Routing (module × surface → specialist).** Задача в межах продуктового модуля вантажить **module-owner скіл** (канон, журнал рішень, мапа файлів) **плюс** surface-скіл. Pick the smallest specialist that owns the touched surface; escalate to `sergeant-review-and-merge` only at PR-boundary.

| Signal in the task                                                   | Load                                  |
| -------------------------------------------------------------------- | ------------------------------------- |
| Задача згадує finyk: бюджети, транзакції, чеки, готівку              | `sergeant-module-finyk` + surface     |
| Задача згадує nutrition: їжу, калорії, комору, страви                | `sergeant-module-nutrition` + surface |
| Задача згадує fizruk: тренування, відновлення, травми, вагу          | `sergeant-module-fizruk` + surface    |
| Задача згадує routine: звички, стріки, щоденні відмітки              | `sergeant-module-routine` + surface   |
| AI-шар: hub, HubChat (tools/executors), coach, digest, ai-memory     | `sergeant-module-ai`                  |
| Sync, оп-лог, LWW-конфлікти, `dualwrite-core`                        | `sergeant-module-sync`                |
| Billing: тарифи, квоти, LiqPay, pricing                              | `sergeant-module-billing`             |
| Зовнішні інтеграції: silpo / telegram / transcribe / webhooks        | `sergeant-module-integrations`        |
| Push-сповіщення: web push, APNs, FCM, fan-out                        | `sergeant-module-push`                |
| UA-текст інтерфейсу: кнопки, помилки, тости, empty states            | `sergeant-copy-and-tone`              |
| Написання або оновлення ADR, індекс рішень, supersede                | `sergeant-adr`                        |
| Фіче-прапорці: додати/змінити/зняти тумблер                          | `sergeant-feature-flags`              |
| PostHog-івенти, аналітика, дашборд-манифести                         | `sergeant-analytics`                  |
| Touches `apps/web/**`, RQ keys, design tokens, a11y                  | `sergeant-web-ui`                     |
| Touches `apps/server/**`, API contract, `api-client`, pino, OpenAPI  | `sergeant-server-api`                 |
| Touches `apps/mobile/**` or `apps/mobile-shell/**`, Expo, EAS        | `sergeant-mobile-expo`                |
| Touches `db-schema/`, migrations, drill-down, index audit            | `sergeant-data-and-migrations`        |
| Coolify / Vercel / Sentry / alerting/SLO / CI workflow change        | `sergeant-deploy-and-observability`   |
| Writing or running E2E (Playwright/Vitest browser)                   | `sergeant-e2e-testing`                |
| Security review, vuln triage, secret scan, dependency CVE            | `sergeant-security-audit`             |
| Написання спеки на фічу або розширення скоупу наявної спеки          | `sergeant-spec`                       |
| New feature, new screen, endpoint, workflow, behavior change         | `sergeant-feature-delivery`           |
| Unsure where code belongs, shared extraction, package boundary       | `sergeant-monorepo-boundaries`        |
| Backend architecture, CQRS, Temporal, Saga, service boundary design  | `sergeant-backend-architecture`       |
| Auth/session/cookie/account lifecycle                                | `better-auth-best-practices`          |
| Regression, hotfix, "this used to work"                              | `sergeant-bugfix-and-regression`      |
| Refactor, dead code, Knip baseline, eslint baseline reduction        | `sergeant-tech-debt`                  |
| Creating or editing `.agents/skills/**/SKILL.md`                     | `sergeant-writing-skills`             |
| Touches `tools/**`, `scripts/**`, ops tooling (snapshot, ci-скрипти) | `sergeant-tech-debt`                  |
| PR review, squash-merge, release-cut, changelog                      | `sergeant-review-and-merge`           |
| Before claiming done/green/fixed: фінальна перевірка перед звітом    | `sergeant-verify-before-done`         |
| PR review touching 3+ governed surfaces                              | `sergeant-review-squad`               |
| Feature across 2+ surfaces with contract dependencies                | `sergeant-deliver-squad`              |
| Full QA across all surfaces in parallel                              | `sergeant-qa-squad`                   |
| Independent evidence about the running app (oracle + verifier)       | `sergeant-verify-squad`               |
| Founder needs multi-perspective product/strategy/UX advice           | `sergeant-council`                    |
| Execute a batch of planning tasks via parallel agents                | `sergeant-planning-batch`             |

> **Мобільний контур на паузі** ([ADR-0094](./docs/governance/adr/0094-mobile-web-first-freeze.md)), і це стосується всіх маршрутів, включно з `sergeant-feature-delivery`: продуктовий розвиток `apps/mobile` і `apps/mobile-shell` лише за рішенням власника; баг-фікси дозволені, typecheck і Jest далі гейтять `main`.

If two surfaces overlap (e.g. web + e2e), load the **owner** first. Full catalog: [`docs/start/agents/agent-skills-catalog.md`](./docs/start/agents/agent-skills-catalog.md).

## Agent operating system (project)

- Start here: [`.agents/skills/sergeant-start-here/SKILL.md`](.agents/skills/sergeant-start-here/SKILL.md)
- 30-minute onboarding: [`docs/start/agents/onboarding.md`](./docs/start/agents/onboarding.md)
- Skill routing catalog: `docs/start/agents/agent-skills-catalog.md`
- Workflow decision trees: [`docs/start/agents/agent-workflows.md`](./docs/start/agents/agent-workflows.md)
- Execution recipes: [`docs/start/instructions/README.md`](./docs/start/instructions/README.md)
- Playbook lookup: [`docs/start/instructions/playbook-catalog.md`](./docs/start/instructions/playbook-catalog.md)
- Skill authoring: [`sergeant-writing-skills`](./.agents/skills/sergeant-writing-skills/SKILL.md)

## Quick commands

`pnpm check` = `pnpm check:ci` (`format:check`, `lint`, `check:typecheck-and-test`, `build`) + `check-e2e-seed-boundary.mjs`. Той самий ланцюжок біжить у джобі `check` на кожному PR і push у `main`.

```bash
pnpm install --frozen-lockfile        # exact deps from lockfile (Hard Rule, see CONTRIBUTING.md)
pnpm dev:db                           # docker postgres + run migrations
pnpm dev:server                       # backend  → http://localhost:3000
pnpm dev:web                          # frontend → http://localhost:5173

pnpm format:check && pnpm lint && pnpm check:typecheck-and-test && pnpm build  # = pnpm check:ci
pnpm --filter @sergeant/web test      # focus a single workspace
```

Surface quick references: [`apps/web/AGENTS.md`](./apps/web/AGENTS.md), [`apps/server/AGENTS.md`](./apps/server/AGENTS.md), [`apps/mobile/AGENTS.md`](./apps/mobile/AGENTS.md).

## Repo overview

**pnpm 9.15.1** + **Turborepo**, **Node 22.x**, **TypeScript 6**; 5 apps + 13 packages ([repo-map.md](./docs/engineering/architecture/repo-map.md)). Pre-commit: Husky + `lint-staged` ([`CONTRIBUTING.md`](./CONTRIBUTING.md#pre-commit-hooks)).

## Module ownership map

Власник усіх шляхів `@klas149`, secondary-рецензенти поки `TBD`. Мапа по шляхах: [`module-ownership.md`](./docs/engineering/architecture/module-ownership.md); власник недоступний: [`operational-continuity.md`](./docs/start/instructions/operational-continuity.md).

## Hard rules (do not break)

Категорії (`blocker-invariant`, `lint-enforced-convention`, `active-initiative`): [ADR-0045](./docs/governance/adr/0045-hard-rules-taxonomy.md); зняті правила: [ADR-0099](./docs/governance/adr/0099-retired-hard-rules-registry.md). Реєстр [`hard-rules.json`](./docs/governance/governance/hard-rules.json), матриця [`hard-rules-matrix.md`](./docs/governance/governance/hard-rules-matrix.md), тексти з прикладами в [`rules/NN-*.md`](./docs/governance/governance/rules/) за номером правила; синхрон гейтить `pnpm lint:hard-rules-registry`.

| #   | Rule                                                                                  | Category                   |
| --- | ------------------------------------------------------------------------------------- | -------------------------- |
| 1   | DB types: coerce `bigint` to `number` in serializers                                  | `blocker-invariant`        |
| 2   | RQ keys: only via centralized factories                                               | `blocker-invariant`        |
| 3   | API contract: server response shape ↔ `api-client` types ↔ test                       | `blocker-invariant`        |
| 4   | SQL migrations: sequential, no gaps, two-phase for DROP                               | `blocker-invariant`        |
| 5   | Conventional Commits: explicit scope enum                                             | `lint-enforced-convention` |
| 6   | No force push to main/master                                                          | `blocker-invariant`        |
| 7   | Pre-commit hooks via Husky — do not skip                                              | `blocker-invariant`        |
| 10  | Lifecycle markers — every file/doc declares its status                                | `lint-enforced-convention` |
| 15  | Read governance before coding; update docs alongside code; internal docs in Ukrainian | `lint-enforced-convention` |
| 18  | Module-size discipline — `max-lines: 600` for web TS/TSX and server TS/JS             | `lint-enforced-convention` |
| 19  | Strict-mode flag canonical — `noUncheckedIndexedAccess: true` по всьому monorepo      | `lint-enforced-convention` |
| 20  | No OpenClaw PATs in production                                                        | `blocker-invariant`        |
| 21  | Pino redaction policy enforced                                                        | `blocker-invariant`        |
| 22  | Skill body security scan — no injection/exfiltration patterns in SKILL.md             | `lint-enforced-convention` |
| 23  | Documentation history — no local archive trees                                        | `lint-enforced-convention` |
| 25  | Auto-generated docs must start with `<!-- AUTO-GENERATED -->` marker                  | `lint-enforced-convention` |
| 26  | Merged PRs touching canonical docs must update `docs/governance/pr-ledger/index.json` | `lint-enforced-convention` |

## Design conventions

Візуальні конвенції живуть у design tokens, Storybook і design-review ([ADR-0081](./docs/governance/adr/0081-repository-simplification.md)); портативний конфіг для агентів [`DESIGN.md`](./DESIGN.md) (гейт `pnpm design:check-md`). Тач-таргети ≥44×44 на coarse pointer і viewport-аудит: [`apps/web/AGENTS.md` § Touch targets](./apps/web/AGENTS.md#touch-targets).

## AI markers

Five comment prefixes: `AI-NOTE` (pointer hint), `AI-CONTEXT` (architectural rationale future AI must know), `AI-DANGER` (high-risk zone: confirm before changing), `AI-GENERATED: <generator>` (file is generated: edit the generator), `AI-LEGACY: expires YYYY-MM-DD` (temporary code with deadline). Enforced by `sergeant-design/ai-marker-syntax`. `AI-LEGACY` expiry перевіряє `.github/workflows/ai-legacy-scan.yml` (щопонеділка за розкладом і вручну (`workflow_dispatch`)) і `pnpm lint:ai-legacy`; у ланцюжку `pnpm lint` його немає. Lifecycle status semantics for files/docs (Active / Scaffolded / Deprecated / Reference / Draft); see [Rule #10](./docs/governance/governance/rules/10-lifecycle-markers.md).

## Domain invariants

Single source of truth: **Europe/Kyiv** for time **display, server-side reports and financial periods**, але **НЕ** для межі особистої доби: день-ключ відмітки звички, логу їжі й денного запису визначається годинником **пристрою** ([ADR-0078](./docs/governance/adr/0078-day-boundary-device-local.md)). Далі: **minor units (kopiykas) as `number`** for money, **Better Auth opaque strings** for user IDs (not UUID). Day key format is `YYYY-MM-DD` (device-local for personal entities, Kyiv for server reports); week start Monday (ISO 8601). Anti-patterns from past bugs and the AI-tool execution path: [`docs/engineering/architecture/domain-invariants.md`](./docs/engineering/architecture/domain-invariants.md).

## RQ keys factory

Single source: `apps/web/src/shared/lib/api/queryKeys.ts`. Factories: `finykKeys`, `nutritionKeys`, `silpoKeys`, `hubKeys`, `coachKeys`, `chatKeys`, `digestKeys`, `pushKeys`, `syncKeys`, `strategicKeys`, `billingKeys`, `aiMemoryKeys`, `chatReminderKeys`. Список звіряє з кодом `node scripts/check-rq-keys-catalog.mjs` (у `pnpm lint`). Hard Rule #2: full text + BAD/GOOD examples in [`02-rq-keys-via-centralized-factories.md`](./docs/governance/governance/rules/02-rq-keys-via-centralized-factories.md).

## Performance budgets

CI гейтить бюджети щопонеділка і вручну, не на PR і не в `pnpm check`; локальні команди й Lighthouse у [`apps/web/AGENTS.md`](./apps/web/AGENTS.md#bundle-budget), червоний бюджет: [`fix-red-bundle-budget.md`](./docs/start/instructions/fix-red-bundle-budget.md), уроки й історія ратчетів: [`bundle-budget-ratchet-log.md`](./docs/work/specs/tech-debt/bundle-budget-ratchet-log.md).

| Metric                                           | Budget                                        |
| ------------------------------------------------ | --------------------------------------------- |
| `apps/web` JS total (brotli)                     | **≤ 1.73 MB**                                 |
| `apps/web` CSS (brotli)                          | **≤ 40 kB**                                   |
| `apps/web` **eager** JS (критичний шлях, brotli) | **≤ 262 kB**                                  |
| `apps/web` LCP (median, 4 LHCI routes)           | **≤ 3000 ms** (`error` у `lighthouserc.json`) |
| `apps/web` FCP (median, 4 LHCI routes)           | **≤ 1500 ms** (warn)                          |
| `apps/web` TBT (median, 4 LHCI routes)           | **≤ 200 ms** (warn)                           |
| Backend `/health` p95                            | < 100 ms                                      |
| `/api/chat` **перший хід** p95 повної відповіді  | **< 15 s** (стеля-детектор)                   |
| `/api/chat` **тур синтезу** p95 first token      | < 1.5 s                                       |

Підняти ліміт можна лише в тому ж PR, що його потребує, із записом у журнал ратчетів і поясненням в описі; eager ратчетиться тільки вниз, виняток лише рішенням власника.

## Soft rules (preferred)

- Branch naming: `<harness>/<short-desc>`, на практиці `claude/<desc>-<suffix>`.
- Tests next to code: `foo.ts` + `foo.test.ts` in the same folder (Vitest).
- Use path aliases (`@shared/*`, `@finyk/*`, etc.) instead of relative `../../../`.
- Dependency bumps: separate PRs (don't mix with features).
- When deleting a file: first `grep` its imports across the entire monorepo.

## Commit and PR conventions

Conventional Commits with **explicit scope** (Hard Rule #5). Scope enum: `web`, `server`, `mobile`, `mobile-shell`, `shared`, `api-client`, `finyk-domain`, `fizruk-domain`, `nutrition-domain`, `routine-domain`, `insights`, `design-tokens`, `config`, `db-schema`, `dualwrite-core`, `eslint-plugins`, `migrations`, `agents`, `deps`, `docs`, `ci`, `root`; canonical list in [`commitlint.config.js`](./commitlint.config.js). Invalid scopes блокує локальний Husky-хук `commit-msg` (commitlint) і на PR джоба `Commit messages (commitlint)` у `ci.yml`.

Приклади (= назва squash-мержу PR): `feat(web): add HubChat reset action`, `fix(server): coerce bigint balance to number in /sync`, `docs(agents): add subproject AGENTS.md for apps/*`.

PR body follows [`.github/PULL_REQUEST_TEMPLATE.md`](./.github/PULL_REQUEST_TEMPLATE.md): Summary → Governing Skill → Playbook → Verification → Docs and Governance → Risk and Rollout → Hard Rule #15 acknowledgement. Do **not** force-push to `main`/`master` (Hard Rule #6) and do **not** skip Husky pre-commit hooks (Hard Rule #7).

- **Хмарна сесія** (Claude Projects, Codex cloud): немає `D:\`, `.env` і `memanto`, у Claude ще й `gh pr`; відповідники в [`cloud-sessions.md`](./docs/start/agents/cloud-sessions.md).
- **PR відкривай через `gh pr create`** (тіло кирилицею файлом, `--body-file`) як draft; коли верифікація зелена, агент сам переводить у ready. Мерджить [`auto-merge.yml`](./.github/workflows/auto-merge.yml) за [`REVIEW.md` § 10](./REVIEW.md#10-смуги-ризику-і-автомерж) з гілок `claude/` і `codex/`, поки змінна `AUTO_MERGE` = `on` (інакше власник); PR, що чекає рішення власника, лишай draft або став `no-automerge`; власник код не читає і просить лише відкат ([`REVIEW.md` § 11](./REVIEW.md#11-відкат)).
- **Ревю.** Рубрика одна: [`REVIEW.md`](./REVIEW.md). [`ai-review.yml`](./.github/workflows/ai-review.yml) ставить статус `AI review verdict` (без success автомержу немає), [`ai-autofix.yml`](./.github/workflows/ai-autofix.yml) лагодить знахідки й червоний CI до трьох раундів, далі `needs-owner`.
- **PR мерджиться швидко, часто поки сесія ще працює.** Перед дописуванням у гілку звір стан PR: у змерджений PR push скаже `ok`, але в `main` не доїде. Тоді нова гілка від свіжого `main`. Ловить хук [`block-push-to-merged-pr.mjs`](./scripts/claude-hooks/block-push-to-merged-pr.mjs).
- Хости коду, дзеркало, архівні remote (не видаляй), required-чеки `main` (перейменував джобу, онови налаштування `main`), трунк і реєстр PR (Hard Rule #26): [`git-hosting.md`](./docs/operations/deploy/git-hosting.md).

## Verification before PR

На PR і push у `main` біжать `check`, `Critical-flow E2E (Playwright)`, `migration-lint`, `migration-down-drill`, `commitlint`, `secret-scan`; `tool-eval` і `rag-eval` на PR, коли діф чіпає їхні шляхи; на `main` ще `deploy-api` і `post-deploy-smoke`. Решта джоб і workflow щопонеділка або вручну ([ADR-0102](./docs/governance/adr/0102-github-actions-ci-and-autodeploy.md), [`release-policy.md`](./docs/governance/governance/release-policy.md)). Локально проганяй скоуповано, вердикт бери з CI. UI-зміна: скріншот. Кеш лінту: скіл [`sergeant-tech-debt`](./.agents/skills/sergeant-tech-debt/SKILL.md).

## Deployment & test users

Повний опис: [`deploy-pipeline.md`](./docs/operations/deploy/deploy-pipeline.md), процедура: скіл `sergeant-deploy-and-observability`.

- Web і лендінг викочує в прод Vercel з `main` сам; бекенд (Coolify, Hetzner) викочує `deploy-api` лише після зелених обовʼязкових джоб, тож фронт може кілька хвилин говорити зі старим API: несумісна зміна контракту потребує кроку, сумісного з обома боками.
- Міграції застосовуються в ENTRYPOINT образу з нового коду; `pre_deployment_command` у Coolify лишається порожнім.
- `pnpm deploy:api|web|landing` без `--yes` лише друкують прев'ю; не запускай `deploy:*` заради перевірки коду.
- **Агент, який мерджив у `main`, проганяє `pnpm deploy:status` перед завершенням сесії.** Деплой викочує весь `main`: якщо розрив більший за твої коміти, назви власнику, що поїде, і дочекайся рішення.
- Репо публічне: реальні user ID, фінансові дані й секрети не комітимо; тестові акаунти живуть поза репо.

## Повторювані верифікації

Повторні перевірки й передача QA між сесіями: [`verification/README.md`](docs/engineering/testing/verification/README.md) (`pnpm verification list`), реєстр знахідок: [`audits/verification/`](docs/work/specs/audits/verification/README.md).

## See also

- [`docs/product/modules/`](docs/product/modules/): продуктові канони модулів; PR, що змінює продуктову поведінку, оновлює канон у тому ж PR, а розділи `[ІНТЕРВ'Ю]` агент не редагує без рішення founder-а. Парасолька: [`product-overview.md`](docs/product/model/product-overview.md).
- [Тон UA-копі](docs/product/copy/style-guide.uk.md), [реєстр тумблерів](docs/engineering/architecture/feature-flags.md) (перед новим прапорцем), [свіжість доків](docs/governance/governance/doc-freshness.md), [вразливості без фіксу](docs/governance/security/audit-exceptions.md), [архітектура](docs/engineering/architecture/), техборг [frontend](docs/work/specs/tech-debt/frontend.md) і [backend](docs/work/specs/tech-debt/backend.md).

## Harness version

Харнес (AGENTS.md, скіли, Hard Rules, `eslint-plugin-sergeant-design`, хуки, `tools/agent-snapshot`) версіонується в [`.agents/harness-versions.json`](.agents/harness-versions.json) ([правила bump](docs/governance/governance/harness-versioning.md), [ADR-0072](docs/governance/adr/0072-harness-versioning.md)). **Current:** see `current` field in `.agents/harness-versions.json`. Перед PR, що чіпає AGENTS.md, скіл, Hard Rule чи ESLint-правило дизайну, запусти `node scripts/ci-bump-harness-version.mjs`.
