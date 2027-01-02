# Agents

> **Last touched:** 2027-01-02 by @dimastahov16012003. **Next review:** 2027-04-08.
> **Status:** Active

Операційний розділ для AI-агентів у Sergeant — це **operating system для AI-агентів, які працюють у репо**, а не AI-фічі продукту (HubChat, AI Coach, Mono-classifier тощо живуть під `apps/web` і `apps/server` і документуються в окремих модулях). Тут навігація по repo-owned skills, decision trees для типових flow і design specs.

> **History:** до 2026-05-04 цей розділ називався `docs/work/specs/superpowers/`. Перейменовано в межах initiative 0009 PR 2.2 для усунення термінологічної плутанини між «agent-OS surface» (цей розділ) і product-side AI features. 2026-05-05: підпапка `specs/` (design specs для нетривіальних product-side фіч) переїхала в [`docs/design/design/specs/`](../../design/design/specs) — це product/UI design surface, а не agent-OS.

## З чого починати агенту

1. Відкрий [`AGENTS.md`](../../../AGENTS.md) для hard rules і ownership.
2. Стартуй з [`sergeant-start-here`](../../../.agents/skills/sergeant-start-here/SKILL.md).
3. Звір [`decisions.md`](./decisions.md) — усталені рішення/вподобання, щоб не перепитувати вже вирішене.
4. За таблицею в [`agent-skills-catalog.md`](./agent-skills-catalog.md) вибери рівно один specialist skill.
5. Для flow-level роботи звіряйся з [`agent-workflows.md`](./agent-workflows.md).

## Підрозділи

| Підрозділ                                                      | Призначення                                                                                                                         |
| -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| [`onboarding.md`](./onboarding.md)                             | Перші 30 хвилин агента в Sergeant: секрети, БД, hard-rule навігація, plop.                                                          |
| [`decisions.md`](./decisions.md)                               | Курований журнал усталених рішень/вподобань — щоб агент не перепитував вже вирішене (Initiative 0020).                              |
| [`agent-skills-catalog.md`](./agent-skills-catalog.md)         | Scenario -> skill -> what it enforces.                                                                                              |
| [`agent-workflows.md`](./agent-workflows.md)                   | Decision trees для feature, bugfix, review, migration, release.                                                                     |
| [`cloud-sessions.md`](./cloud-sessions.md)                     | Хмарні сесії Claude і Codex: чого там немає порівняно з машиною власника, відповідники команд, підготовка середовища.               |
| [`codex-capabilities.md`](./codex-capabilities.md)             | Що Codex у цьому репо вміє, що запускається автоматично, а що потребує явної команди.                                               |
| [`orchestration-guide.md`](./orchestration-guide.md)           | Режими багатоагентної роботи в Claude Code: коли який брати, як викликати, робітник і перевіряльник, як стандартизувати рецепт.     |
| [`specialists-mapping.md`](./specialists-mapping.md)           | Runtime `SpecialistAgent` ↔ governance skill ↔ primary playbook ↔ ADR.                                                              |
| [`skills-evolution-roadmap.md`](./skills-evolution-roadmap.md) | Discovery roadmap: запозичення з agent-skills ecosystem (anthropics, supabase, obra) — 9 PR-послідовність.                          |
| [`skill-authoring-guide.md`](./skill-authoring-guide.md)       | Конвенція `references/` (3-tier disclosure): naming, обов'язковий frontmatter, enforcement у `lint:skills`.                         |
| [`loops/LOOP.md`](./loops/LOOP.md)                             | Manifest автономних agent loops (scheduled / per-PR / per-batch) + `loops/loop-budget.md` і machine-readable `loops/registry.yaml`. |

## Політика skill system

- Repo-owned skills мають бути короткими, project-specific і enforce-ити Sergeant policy.
- Generic browser, design, planning, or ecosystem encyclopedia skills не підтримуються як частина Sergeant surface.
- Якщо потрібна загальна capability, агент використовує можливості своєї платформи, а потім застосовує Sergeant specialist skill.
