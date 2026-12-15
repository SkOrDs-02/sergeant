---
name: sergeant-module-ai
description: "Use when the task touches the AI layer — hub, HubChat tools/executors/action cards, coach advice, weekly digest, ai-memory, prompt cache; UA: задача про AI-шар/HubChat/коуча/дайджест."
lang: uk
lang-reason: "Body is Ukrainian per Hard Rule #15 (internal docs in Ukrainian); the `description:` carries an EN trigger phrase plus the `; UA:` clause so tool-routing stays stable across LLM providers whose attention biases toward English. See `sergeant-writing-skills` § Грамар."
---

# AI-шар — власник модуля

Крос-модульний AI-шар: hub, HubChat (web-асистент), coach, weekly digest, ai-memory. Роутинг двовимірний: цей скіл дає продуктовий контекст і механіку шару; технічні правила поверхні бере відповідний surface-скіл. Поглинув колишній `sergeant-hubchat` — його механіка тепер тут.

## Канон і журнал (читати перед роботою)

- Канон: [docs/product/modules/hub-coach.md](../../../docs/product/modules/hub-coach.md), включно з **§ Журнал рішень** — рішення там уже ухвалені, не перепитуй maintainer-а.
- Розбіжності канон↔код: [docs/work/specs/audits/product-knowledge-hub-coach.md](../../../docs/work/specs/audits/product-knowledge-hub-coach.md).
- PR, що змінює продуктову поведінку AI-шару, оновлює канон (і журнал) **у тому ж PR** — правило `AGENTS.md § See also`.

## Мапа файлів

- Server: `apps/server/src/modules/chat/` (HubChat tool defs, prompt cache, `coach.ts` — коуч живе ТУТ; `modules/mono/` — це Monobank-інтеграція, не AI-шар), `apps/server/src/modules/digest/`, `apps/server/src/modules/ai-memory/`.
- Web (executors): `apps/web/src/core/lib/hubChatActions.ts`, `apps/web/src/core/lib/chatActions/` (per-domain executor-и: `finykActions`, `fizrukActions`, `nutritionActions`, `routineActions`, `serverActions`, `crossActions`, `query*Actions`), `apps/web/src/core/lib/hubChatActionCards.ts`.
- RQ-ключі: `hubKeys`, `coachKeys`, `chatKeys`, `digestKeys`, `aiMemoryKeys` з `apps/web/src/shared/lib/api/queryKeys.ts` (Hard Rule #2).

## HubChat: стандарт інструмента

Tool-и визначаються на сервері, а виконуються на клієнті, і один інструмент займає 17 місць у `packages/shared`, `apps/server` і `apps/web`. Новий, змінений, перейменований чи видалений інструмент іде **лише** за [add-hubchat-tool.md](../../../docs/start/instructions/add-hubchat-tool.md): там анатомія з гейтами, пʼять рішень класифікації (ризик, клас результату, здоровʼя, гарячий чи відкладений, каталог), чесний контракт, кейс стенду й касети, визначення готовності. Власного списку тут не тримай.

## Жорсткі правила

- Сервер НЕ виконує chat-tool side-effect-и у `chat.ts`; клієнтські executor-и використовують наявні storage-врапери або типовані API-клієнти.
- Результати tool-ів, що повертаються моделі, — лаконічні й детерміновані.
- **Prompt cache ([ADR-0039](../../../docs/governance/adr/0039-anthropic-prompt-cache-policy.md) — активна політика):** breakpoint-и і TTL — `apps/server/src/modules/chat/promptCache.ts`, розкладка tools — `toolSearch.ts` (`apps/server/src/lib/anthropic.ts` — лише HTTP-врапер). У контекст їде гарячий набір (`HOT_TOOL_NAMES`), решта — `defer_loading: true`: зміна опису deferred tool-а кеш НЕ інвалідовує, гарячого — інвалідовує. Не став `cache_control` на deferred tool — Anthropic віддає 400. Бюджет префікса тримає `promptPrefixBudget.test.ts`. (ADR-0057 — Historical, не цитуй як чинну політику.)
- **Hard Rule #20:** ніяких OpenClaw PAT-ів у production (`assertStartupEnv()` захищає runtime; не обходь).

## Верифікація

- Інструменти чату: скоуповані команди з § Verification у [add-hubchat-tool.md](../../../docs/start/instructions/add-hubchat-tool.md).
- Інші зміни шару (коуч, дайджест, ai-memory): тести поруч зі зміненим модулем плюс `pnpm --filter @sergeant/server test -- promptPrefixBudget toolSearch`, якщо зачеплено промпт чи реєстр.

## Роутинг далі

- Технічні правила поверхні: `sergeant-server-api` / `sergeant-web-ui`.
- Делегування виконання: агент `ai-owner` (`.claude/agents/ai-owner.md`). Межа: owner працює **всередині AI-шару**; крос-поверхневу фічу по стадіях веде `sergeant-deliver-squad`.
- Playbooks: [add-hubchat-tool.md](../../../docs/start/instructions/add-hubchat-tool.md), [debug-chat-tool.md](../../../docs/start/instructions/debug-chat-tool.md), [enable-prompt-caching.md](../../../docs/start/instructions/enable-prompt-caching.md), [tune-system-prompt.md](../../../docs/start/instructions/tune-system-prompt.md), [rerecord-ai-eval.md](../../../docs/start/instructions/rerecord-ai-eval.md).
- Каталог: [docs/start/agents/agent-skills-catalog.md](../../../docs/start/agents/agent-skills-catalog.md).
- [embedding-provider-migration.md](../../../docs/start/instructions/embedding-provider-migration.md): зміна провайдера ембедингів ai-memory.

