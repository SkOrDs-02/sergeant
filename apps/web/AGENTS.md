# Агенти в apps/web

> **Status:** Active
> **Last touched:** 2026-12-20 by Codex. **Next review:** 2027-01-17.

Дотримуйся [правил репозиторію](../../AGENTS.md). Перед зміною прочитай відповідний розділ [довідника](./AGENT-REFERENCE.md) із прикладами, обмеженнями й командами. Оновлюй деталі там, щоб цей файл разом із кореневим та вкладеними інструкціями вміщався у 32 КіБ.

## Specialist skill

[`.agents/skills/sergeant-web-ui/SKILL.md`](../../.agents/skills/sergeant-web-ui/SKILL.md) — apps/web, PWA, Tailwind, a11y, opacity scale, `-strong` fills, storage wrappers, query keys.

## Quick commands

З кореня запусти `pnpm dev:web`, `pnpm --filter @sergeant/web typecheck` або `pnpm --filter @sergeant/web test`. У паралельному дереві звір шлях і порти у `.sergeant-session.json`. Не використовуй чужий сервер. [Усі команди](./AGENT-REFERENCE.md#quick-commands).

## Surface-specific gotchas

- **RQ keys (Hard Rule #2):** only via `apps/web/src/shared/lib/api/queryKeys.ts` factories (`finykKeys`, `nutritionKeys`, `silpoKeys`, `hubKeys`, `coachKeys`, `chatKeys`, `digestKeys`, `pushKeys`, `syncKeys`, `strategicKeys`, `billingKeys`, `aiMemoryKeys`, `chatReminderKeys`). No inline `queryKey: [...]`. Повноту списку стереже `node scripts/check-rq-keys-catalog.mjs`.

Перевір [обмеження поверхні](./AGENT-REFERENCE.md#surface-specific-gotchas) перед змінами SQLite, синхронізації, кешу, навігації, теми чи компонентів. Для дизайну використовуй [DESIGN.md](../../DESIGN.md).

## Touch targets

На coarse pointer забезпеч мінімум 44×44 px для елементів керування. Перевір клавіатуру, фокус, вузький екран і збільшення тексту. Для UI потрібен скріншот. [Viewport-тести та винятки](./AGENT-REFERENCE.md#touch-targets).

## Bundle budget

Звір [бюджети](../../AGENTS.md#performance-budgets) і [команди перевірки](./AGENT-REFERENCE.md#bundle-budget). Підняття eager-бюджету потребує рішення власника.

## Lighthouse CI (perf-budget gate)

[Маршрути, запуск і пороги](./AGENT-REFERENCE.md#lighthouse-ci-perf-budget-gate).

## E2E smoke (Playwright)

Для E2E прочитай [скіл](../../.agents/skills/sergeant-e2e-testing/SKILL.md) та [інструкцію smoke](./AGENT-REFERENCE.md#e2e-smoke-playwright). Тестові дані тримай окремо від робочої БД.

## A11y lane (axe-core)

[Перевірка доступності](./AGENT-REFERENCE.md#a11y-lane-axe-core).

## Repeatable E2E States

[Відтворювані стани](./AGENT-REFERENCE.md#repeatable-e2e-states).

## Deeper docs

[Посилання та додаткові інструкції](./AGENT-REFERENCE.md#deeper-docs).
