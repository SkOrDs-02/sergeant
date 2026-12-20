# Агенти в apps/server

> **Status:** Active
> **Last touched:** 2026-12-20 by Codex. **Next review:** 2027-01-17.

Дотримуйся [правил репозиторію](../../AGENTS.md). Перед зміною прочитай відповідний розділ [довідника](./AGENT-REFERENCE.md) із прикладами, обмеженнями й командами. Оновлюй деталі там, щоб цей файл разом із кореневим та вкладеними інструкціями вміщався у 32 КіБ.

## Specialist skill

[`.agents/skills/sergeant-server-api/SKILL.md`](../../.agents/skills/sergeant-server-api/SKILL.md) — `apps/server`, `packages/api-client`, bigint coercion, contract triplet, Kyiv time rules. Для SQL/міграцій додатково підвантаж [`sergeant-data-and-migrations`](../../.agents/skills/sergeant-data-and-migrations/SKILL.md).

## Quick commands

З кореня запусти `pnpm dev:server`, `pnpm --filter @sergeant/server typecheck` або `pnpm --filter @sergeant/server test`. У паралельному дереві звір шлях і порти у `.sergeant-session.json`. Перевір адресу локальної БД і міграцій без друку паролів. [Усі команди](./AGENT-REFERENCE.md#quick-commands).

## Surface-specific gotchas

Перед змінами прочитай [обмеження сервера](./AGENT-REFERENCE.md#surface-specific-gotchas). Для нових полів відповіді узгодь серіалізатор, клієнт і контрактний тест. Перетворюй bigint на number, не виводь сесії чи токени у лог, перевір редагування чутливих полів Pino. Використовуй послідовні міграції та двоетапний DROP.

## Health & deploy

[Робочі проби, сповіщення і процедура випуску](./AGENT-REFERENCE.md#health--deploy). Не запускай деплой для перевірки коду.

## Спостережуваність інтеграцій

[Сигнали та діагностика](./AGENT-REFERENCE.md#спостережуваність-інтеграцій).

## Бета-контур: деплой, який не може оновитись

[Діагностика бета-контуру](./AGENT-REFERENCE.md#бета-контур-деплой-який-не-може-оновитись).

## Deeper docs

[Посилання та додаткові інструкції](./AGENT-REFERENCE.md#deeper-docs).
