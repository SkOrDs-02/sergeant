# Playbook: Додати інструмент чату (HubChat tool)

> **Last touched:** 2026-12-15 by @claude. **Next review:** 2027-04-11.
> **Status:** Active
> **Runtime-specific:** no

**Trigger:** "Дай асистенту нову дію" / "Додай tool в HubChat" / новий, перейменований або видалений інструмент чату, зміна його опису, схеми, виконавця чи картки.

Це єдине джерело правил для інструментів чату. Скіл `sergeant-module-ai`, агент `ai-owner`, `apps/server/src/modules/chat/CLAUDE.md` і [`REVIEW.md`](../../../REVIEW.md) посилаються сюди і власних копій списку не тримають. Звідки взялись пункти: реальні PR, що додавали інструменти (`clear_pantry` #725, улюблені продукти й програми `854c1c290`), і аудит [`ai-layer-2026-12-03.md`](../../work/specs/audits/ai-layer-2026-12-03.md) § L6, L12.

## Owner surface

- Primary surfaces: `apps/server/src/modules/chat/**`, `apps/web/src/core/lib/chatActions/**`, `packages/shared/src/hubchat/**`
- Coupled surfaces: `packages/shared/src/lib/{toolRisk,assistantCatalogue}.ts`, `apps/web/src/core/hub/chat/toolCallSchema.ts`, `apps/web/src/core/lib/hubChatActionCards*.ts`
- Governing skill: `sergeant-module-ai`

## Анатомія інструмента

Інструмент визначається на сервері, а виконується на клієнті. Один інструмент займає 17 місць у чотирьох шарах. Колонка «Гейт» каже, що впаде, якщо місце забути; «немає» означає, що відповідальність лише на авторі й рецензенті.

| #   | Місце                                                                          | Що вирішуєш                                                  | Гейт                                                          |
| --- | ------------------------------------------------------------------------------ | ------------------------------------------------------------ | ------------------------------------------------------------- |
| 1   | `packages/shared/src/hubchat/toolNames.ts`                                     | імʼя і група (модуль, query, cross, utility, memory)         | `toolNamesRegistry.test`, `toolNames.test`, `toolParity.test` |
| 2   | `packages/shared/src/lib/toolRisk.ts` (`TOOL_RISK`)                            | підтвердження (`destructive`), undo (`reversible`) чи нічого | `toolRisk.test`                                               |
| 3   | `packages/shared/src/hubchat/toolOutcomeClass.ts`                              | `state-mutating` чи `advice`                                 | `toolOutcomeClass.test` (кожне імʼя)                          |
| 4   | `packages/shared/src/lib/assistantCatalogue.ts`                                | рядок можливості, приклад, `serverTool`, швидка дія          | `assistantCatalogue.test`, `toolRisk.test`                    |
| 5   | `apps/server/src/modules/chat/toolDefs/<домен>.ts`                             | опис, `input_schema`, `strict`                               | `registry-shape.test`, `strict.test`, старт (≤20 strict)      |
| 6   | `apps/server/src/modules/chat/toolDefs/systemPrompt.ts`                        | `SYSTEM_PROMPT_VERSION` і рядок журналу версій               | `systemPrompt.test` (знімок)                                  |
| 7   | `apps/server/src/modules/chat/toolSearch.ts` (`HOT_TOOL_NAMES`)                | гарячий чи відкладений                                       | `promptPrefixBudget.test`                                     |
| 8   | `apps/server/src/modules/chat/tools.ts` + `healthGate.ts`                      | вердикт про дані здоровʼя                                    | `healthGate.test` (кожне імʼя має рівно один вердикт)         |
| 9   | група модуля в `tools.ts` (`TOOL_NAMES_BY_MODULE`)                             | звужений реєстр за модулем екрана                            | `toolsByModule.test`, `chatToolScope.test`                    |
| 10  | `apps/web/src/core/hub/chat/toolCallSchema.ts`                                 | zod-схема входу мутатора                                     | імʼя так; схема мутатора немає                                |
| 11  | `apps/web/src/core/lib/chatActions/types.<домен>.ts`, `types.ts`               | тип дії                                                      | typecheck                                                     |
| 12  | `apps/web/src/core/lib/chatActions/<домен>Actions.ts`                          | виконавець                                                   | `toolParity.test`                                             |
| 13  | undo у виконавці, `KNOWN_NO_UNDO`                                              | як дію скасувати                                             | `toolUndoInvariant.test`                                      |
| 14  | `apps/web/src/core/lib/hubChatActionCards.ts`, `hubChatActionCardsRegistry.ts` | картка в чаті, підсумок                                      | `hubChatActionCards.test` (кожне імʼя має картку)             |
| 15  | `apps/server/src/modules/chat/toolSelectionCases/<домен>.ts` + касети          | кейс стенду вибору                                           | `toolCoverage.test`, `cassette.test`                          |
| 16  | `apps/server/src/modules/chat/toolDefs/toolContractHonesty.test.ts`            | неочевидні межі опису                                        | немає (рядок додаєш сам)                                      |
| 17  | `docs/product/modules/hub-coach.md` і канон модуля                             | продуктова поведінка, журнал рішень                          | немає                                                         |

## Steps

### 0. Чи потрібен новий інструмент

- Нова поведінка, більша за дрібний фікс, починається зі спеки (`sergeant-spec`). Спека називає імʼя, групу, мутацію і рішення з кроку 2.
- Спершу перевір, чи це не параметр наявного інструмента. Кожна пачка нових інструментів додає близько 12% до ціни першого ходу для моделей шлюзу без tool search (аудит L12), а пари-дублі (`set_goal` і `set_daily_plan`, `set_budget_limit` і `update_budget`) вже є.
- Інструмент, що лише змінює формулювання промпта, сюди не належить: [`tune-system-prompt.md`](./tune-system-prompt.md).

### 1. Чесний контракт

Найчастіший дефект шару: опис обіцяє одне, виконавець робить інше (аудит L6 виправив 11 таких виконавців). До коду випиши й звір:

- `name` у snake_case, дієслово першим для мутаторів, `query_*` для читання.
- `description` каже, коли викликати і що інструмент **не** робить. Без реклами можливостей, без обіцянок, яких виконавець не тримає.
- Обовʼязкові поля лише ті, без яких дія неможлива. Модель не вигадує значення: необовʼязкове поле без даних лишається порожнім, а не «2000 ккал» чи «80 кг».
- id для наступного кроку: якщо інструмент знаходить запис, який потім змінюють або видаляють, його вихід друкує id (`query_workouts` → `copy_workout`). Опис мутатора за id відсилає до query-інструмента, звідки той id береться.
- День-ключ особистих записів за годинником пристрою, не Europe/Kyiv ([ADR-0078](../../governance/adr/0078-day-boundary-device-local.md)).
- Вихід для моделі короткий і детермінований, без технічних id там, де їх побачить людина.
- Неочевидну межу закріпи рядком у `toolContractHonesty.test.ts` (місце 16): так опис не поповзе назад.

### 2. Імʼя і класифікація (місця 1-4, 7-9)

1. Додай імʼя у відповідну групу `toolNames.ts` **першим**: від нього рахуються паритетні тести обох боків.
2. Ухвали пʼять рішень і запиши їх у PR:
   - **Ризик** (`TOOL_RISK`): видалення чи перезапис, яке не скасувати, це `destructive` і підтвердження. Решта мутацій повертає `undo` і в `TOOL_RISK` не потрапляє. «Про всяк випадок» не додавай: зайве підтвердження вчить клацати «Так» не читаючи.
   - **Клас результату** (`toolOutcomeClass.ts`): `state-mutating`, якщо дія відбулась на клієнті; `advice`, якщо цінність у синтезі другого туру.
   - **Здоровʼя**: група Фізрука чи Харчування блокується без згоди автоматично. Комора й покупки Харчування йдуть у `NON_HEALTH_NUTRITION_TOOLS` (`tools.ts`). Крос-модульний, utility- чи memory-інструмент отримує або `case` у `healthGate.ts::classifyToolUse` плюс запис у `INPUT_DEPENDENT_HEALTH_TOOL_NAMES` (вердикт залежить від входу), або запис із причиною в `HEALTH_NEUTRAL_TOOL_NAMES` (вихід даних про здоровʼя не несе). Без вердикту `healthGate.test` червоний, а в проді невідоме імʼя блокується без згоди.
   - **Гарячий чи відкладений**: за замовчуванням відкладений. У `HOT_TOOL_NAMES` лише те, що потрібне майже кожному першому ходу; зміна гарячого набору інвалідовує кеш префікса ([ADR-0039](../../governance/adr/0039-anthropic-prompt-cache-policy.md)).
   - **Каталог** (`assistantCatalogue.ts`): рядок можливості з прикладом. З нього генерується список інструментів у системному промпті, тож крок 3 змінить знімок.

### 3. Сервер (місця 5, 6)

- Визначення в `toolDefs/<домен>.ts` за доменом, крос-модульне в `toolDefs/crossModule.ts`, утиліти в `toolDefs/utility.ts`.
- `strict: true` лише для мутатора з простою схемою: на запит їх не більше 20 (`tools.ts` падає на старті), а query-інструменти лишаються non-strict (`registry-shape.test`).
- Каталог змінив промпт: підніми `SYSTEM_PROMPT_VERSION`, додай рядок у журнал версій над ним і онови знімок `systemPrompt.test`.
- Сервер не виконує side-effect-и інструмента в `chat.ts`: виконує клієнт.

### 4. Веб (місця 10-14)

- Тип дії в `chatActions/types.<домен>.ts` і обʼєднанні `types.ts`.
- Мутатор отримує zod-схему в `toolCallSchema.ts`: без неї вхід перевіряється лише структурно, і гейту на це немає.
- Виконавець поряд з інструментами свого домену, через обгортки сховища (`ls`, `lsSet`, typed-store) або типовані API-клієнти, без сирого `localStorage`.
- Мутатор повертає `undo` або має запис у `TOOL_RISK`. Виняток у `KNOWN_NO_UNDO` тільки з причиною.
- Картка: запис у `hubChatActionCardsRegistry.ts`, за потреби в `QUERY_TOOLS` або `DELETION_TOOLS` у `hubChatActionCards.ts`. Успіх і помилка відрізняються текстом. UA-текст за `sergeant-copy-and-tone`.

### 5. Стенд вибору і касети (місце 15)

- Кейс у `toolSelectionCases/<домен>.ts`: репліка людини і `accept` з усіма розумними інструментами. Для інструмента за id додай ланцюжок: query-хід з `result`, потім мутатор з id з цього результату.
- Будь-яка зміна опису, схеми, промпта чи набору кейсів робить касету протухлою (`cassette.test`: «маніфест збігається з поточним деревом»). Перезапис коштує грошей, тож спершу подивись, що розійшлось, потім:

  ```bash
  OPENROUTER_API_KEY=… pnpm --filter @sergeant/server eval:tools --record
  ```

- Числа відтворення не мають просісти проти базової лінії (`cassette.test`). Просіли: розбери кейси, перш ніж правити опис. Повний порядок перезапису, касета інʼєкцій і `baseline.json`: [rerecord-ai-eval.md](./rerecord-ai-eval.md).

### 6. Канон (місце 17)

Нова чи змінена продуктова поведінка оновлює `docs/product/modules/hub-coach.md` і канон модуля (з рядком у § Журнал рішень) у тому ж PR.

## Verification

Скоуповані прогони, які покривають усі гейти з анатомії: (у свіжому чекауті веб-тести спершу потребують `pnpm --filter @sergeant/db-schema build`, інакше падають на `@sergeant/db-schema/sqlite`):

```bash
pnpm --filter @sergeant/shared test -- toolNames toolRisk toolOutcomeClass assistantCatalogue
pnpm --filter @sergeant/server test -- toolNamesRegistry registry-shape strict systemPrompt promptPrefixBudget toolSearch toolsByModule chatToolScope healthGate toolCoverage toolContractHonesty toolEval
pnpm --filter @sergeant/web test -- toolParity toolUndoInvariant toolCallSchema hubChatActionCards chatActions/<домен>
pnpm --filter @sergeant/web typecheck && pnpm --filter @sergeant/server typecheck
```

Визначення готовності (переноситься в опис PR):

- [ ] Імʼя в `toolNames.ts`, визначення, виконавець і картка мають однаковий контракт; паритетні тести зелені
- [ ] Пʼять рішень кроку 2 записані в PR: ризик, клас, здоровʼя, гарячий чи відкладений, каталог
- [ ] Опис обіцяє рівно те, що робить виконавець; query-вихід несе id для наступного кроку; день за пристроєм; жодних вигаданих значень
- [ ] Мутатор має zod-схему і `undo`, запис у `TOOL_RISK` або виняток у `KNOWN_NO_UNDO` з причиною
- [ ] Кейс стенду додано, касети перезаписані, числа не просіли
- [ ] `SYSTEM_PROMPT_VERSION` піднято, знімок оновлено
- [ ] Happy path і щонайменше один error path виконавця покриті тестом
- [ ] Канон оновлено, якщо змінилась продуктова поведінка

## Видалення і перейменування

Ті самі 17 місць у зворотному порядку. Перейменування, видалення і нове обовʼязкове поле йдуть двома PR за [ADR-0107](../../governance/adr/0107-chat-tool-lifecycle-as-practiced.md) п. 7, бо фронт викочується раніше за бекенд, а невідоме імʼя чи вхід поза схемою валить весь пакет викликів: при видаленні перший PR прибирає інструмент із бекенду, другий з фронту; при перейменуванні перший додає нове імʼя і лишає старе на фронті, другий прибирає старе. При цьому касети й кейси стенду перезаписуються, а старе імʼя прибирається з `TOOL_RISK`, `KNOWN_NO_UNDO` і `toolContractHonesty.test` (як `add_program_day`, рішення 2026-10-20).

## When not to use this playbook

- Лише формулювання системного промпта без нового інструмента: [`tune-system-prompt.md`](./tune-system-prompt.md).
- Інструмент поводиться не так, як описано: [`debug-chat-tool.md`](./debug-chat-tool.md).

## Related playbooks and skills

- Skill: `sergeant-module-ai` (власник шару), агент `ai-owner` для делегованого виконання
- Skill: `sergeant-web-ui`, `sergeant-server-api` (правила поверхонь)
- Playbooks: [`debug-chat-tool.md`](./debug-chat-tool.md), [`enable-prompt-caching.md`](./enable-prompt-caching.md), [`tune-system-prompt.md`](./tune-system-prompt.md)
- Ревю: [`REVIEW.md`](../../../REVIEW.md) § «Інструменти чату»
- Рішення про життєвий цикл: [ADR-0107](../../governance/adr/0107-chat-tool-lifecycle-as-practiced.md)

<!-- AUTO-GENERATED: PR-BACKLINKS-START -->

## Recent PRs

| PR                                                     | Title                                                                | Merged     |
| ------------------------------------------------------ | -------------------------------------------------------------------- | ---------- |
| [#895](https://github.com/SkOrDs-02/sergeant/pull/895) | fix(agents): полірування агентного шару після розкатки module-owners | 2026-08-28 |
| [#892](https://github.com/SkOrDs-02/sergeant/pull/892) | feat(agents): module-owner і службові Claude-агенти                  | 2026-08-27 |
| [#891](https://github.com/SkOrDs-02/sergeant/pull/891) | feat(agents): скіли-дисципліни                                       | 2026-08-27 |
| [#890](https://github.com/SkOrDs-02/sergeant/pull/890) | feat(agents): інфра module-скіли і nested-роутинг                    | 2026-08-27 |
| [#889](https://github.com/SkOrDs-02/sergeant/pull/889) | feat(agents): продуктові module-owner скіли                          | 2026-08-27 |

_Auto-derived from `docs/governance/pr-ledger/index.json`. Top 5 most recent PRs touching this file._
<!-- AUTO-GENERATED: PR-BACKLINKS-END -->
