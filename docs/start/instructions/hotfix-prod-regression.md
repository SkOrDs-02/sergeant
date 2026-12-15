# Playbook: Hotfix Production Regression

> **Last touched:** 2026-12-15 by @claude (швидкий відкат бекенду `rollback-api.yml`). **Next review:** 2027-02-22.
> **Status:** Active
> **Runtime-specific:** no

**Trigger:** "Прод впав" / користувачі скаржаться / `/health` деградував / Sentry або ops канал показує активну регресію після релізу.

## Owner surface

- Primary surface: production runtime
- Governing skill: `sergeant-deploy-and-observability`

## Required context

- Почни з `sergeant-start-here`, потім відкрий `sergeant-deploy-and-observability`.
- Для root-cause repair у коді переключись на відповідний specialist skill лише після triage.
- Reviewer/incident notes мають посилатись на [review-checklist.md](../../governance/governance/review-checklist.md).

## Steps

### 1. Підтверди інцидент і scope

- Що саме впало: web, API, auth, background workflow, external integration.
- Коли почалось.
- Який останній deploy або config change передував інциденту.

### 2. Визнач безпечний шлях стабілізації

Шляхи в Sergeant, від найшвидшого:

- **Фронт (web, лендінг):** у Vercel промоутни попередній production-деплой (Instant Rollback), без нового коміту.
- **Тумблер:** серверний env-прапорець чи kill-switch з [`feature-flags.md`](../../engineering/architecture/feature-flags.md), якщо зламана поведінка за ним. Зміна env у Coolify діє лише після redeploy.
- **Бекенд, швидкий відкат:** [`rollback-api.yml`](../../../.github/workflows/rollback-api.yml) повертає попередній успішний деплой Coolify за кілька хвилин, без збірки і CI. Запускається сам разом із `rollback.yml` (мітка `revert` на PR) або вручну з вкладки Actions ([`deploy-pipeline.md` § Швидкий відкат бекенду](../../operations/deploy/deploy-pipeline.md#швидкий-відкат-бекенду)).
- **Revert PR у `main`:** `deploy-api` викотить бекенд після зеленого CI (близько 25 хвилин, [ADR-0102](../../governance/adr/0102-github-actions-ci-and-autodeploy.md)); фронт Vercel збере одразу.
- **Ручний деплой бекенду:** `pnpm deploy:api -- --yes`, лише після зеленого CI і лише коли `pnpm deploy:status` показує тільки потрібні коміти (`AGENTS.md` § «Прод не оновлюється сам»).
- **Малий hotfix** тим самим шляхом, що й revert.

Міграції їдуть в ENTRYPOINT образу і назад самі не відкочуються: якщо регресію принесла міграція, revert коду не поверне схему, потрібна down-міграція або нова міграція вперед.

### 3. Мінімізуй blast radius

- Не змішуй hotfix і cleanup/refactor.
- Якщо rollback дешевший і безпечніший, роби rollback першим.
- Якщо є migration dependency або stateful rollout, задокументуй порядок явно.

### 4. Внеси і перевір fix

- Відтвори локально те, що зламалось (прев'ю-деплоїв на PR немає, `AGENTS.md` § Deployment).
- Зроби мінімальний regression fix.
- Онови runbook або incident note, якщо це повторюваний class аварій.

## Verification

- [ ] Incident symptom зрозумілий і підтверджений
- [ ] Є явний rollback/backout plan
- [ ] Цільова перевірка на проблемний surface green
- [ ] Post-fix verification на `/health`, критичному user flow або alert metric виконано; `pnpm deploy:status` показує, що прод на виправленому коміті
- [ ] Якщо змінювався process, docs/runbook оновлено

## When not to use this playbook

- Alert ще не впливає на користувача і вимагає лише розслідування.
- Це локальний CI red або staging-only проблема.

## Related playbooks and skills

- [investigate-alert.md](./investigate-alert.md)
- [add-sql-migration.md](./add-sql-migration.md)
- Skill: `sergeant-deploy-and-observability`
- Skill: `sergeant-bugfix-and-regression`
