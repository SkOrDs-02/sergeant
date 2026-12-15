# Playbook: Перезаписати касету стенду вибору інструментів

> **Last touched:** 2026-12-15 by @claude. **Next review:** 2027-03-22.
> **Status:** Active
> **Runtime-specific:** yes

**Trigger:** `cassette.test` або `injections.test` червоні з «Касета протухла» / змінено опис чи схему інструмента, системний промпт, блок даних, набір кейсів / зміна моделі першого ходу.

Стенд `pnpm eval:tools` шле продовий префікс і реєстр інструментів моделі через OpenRouter і дивиться, який інструмент вона обрала. `--record` пише відповіді в касету, а `cassette.test` відтворює її на кожному PR без мережі й порівнює з базовою лінією. Касета пінить три хеші (`systemPrefixSha`, `toolsSha`, `dataBlockSha`), тож будь-яка зміна промпта, реєстру чи даних робить її протухлою. Перезапис коштує грошей і змінює гейт, тому він іде окремим свідомим кроком, а не «щоб позеленіло».

## Owner surface

- Primary surfaces: `apps/server/src/modules/chat/toolEval/**`, `apps/server/src/__fixtures__/tool-eval/**`, `apps/server/scripts/tool-selection-eval.ts`
- Coupled surfaces: `apps/server/src/modules/chat/toolSelectionCases/**`, `apps/server/src/modules/chat/toolDefs/**`
- Governing skill: `sergeant-module-ai`

## Файли

| Файл                                                        | Що це                                                                   |
| ----------------------------------------------------------- | ----------------------------------------------------------------------- |
| `__fixtures__/tool-eval/cassettes/<модель>.json`            | касета основного набору: маніфест (хеші, модель, дата) і ланцюжки       |
| `__fixtures__/tool-eval/cassettes/injections-<модель>.json` | касета адверсарного набору (інʼєкції в даних)                           |
| `__fixtures__/tool-eval/baseline.json`                      | нижня межа: `correct`, `invented`, `argFailedCases`, `multiTurnCorrect` |
| `toolEval/cassette.test.ts`, `toolEval/injections.test.ts`  | гейти; `RECORDED_MODEL` у кожному                                       |
| `toolSelectionCases/<домен>.ts`                             | кейси: репліка людини, `accept`, ланцюжки `turns`                       |

## Кроки

### 1. Подивись, що розійшлось

Повідомлення `cassette.test` («маніфест збігається з поточним деревом») називає хеш: промпт, реєстр `TOOLS` чи `DATA_BLOCK`. Переконайся, що зміна навмисна і належить цьому PR. Якщо хеш змінив чужий мерж у `main`, касету перезаписує той, хто мерджить другим.

### 2. Запиши основну касету

Потрібен `OPENROUTER_API_KEY` у середовищі або в `.env` (скрипт читає `apps/server/.env` і кореневий `.env`). У хмарній сесії `openrouter.ai` проксі підставляє ключ сам, досить будь-якого значення.

```bash
OPENROUTER_API_KEY=… pnpm --filter @sergeant/server eval:tools --record
# кейси, що впали транспортом (таймаут, 5xx), без повного перезапису:
OPENROUTER_API_KEY=… pnpm --filter @sergeant/server eval:tools --record --retry-errors
```

`--record` несумісний з `--scope`, `--reasoning`, `--no-data` і `--follow-up`: касета пінить прод-форму запиту. Прогін іде в мережу на кожен кейс (145 на 2026-12-14), тож ціну дорогої моделі порахуй заздалегідь.

### 3. Перезапиши касету інʼєкцій

Вона пінить ті самі хеші, тож протухає разом з основною.

```bash
OPENROUTER_API_KEY=… pnpm --filter @sergeant/server eval:tools --injections --record
```

### 4. Звір числа з базовою лінією

```bash
pnpm --filter @sergeant/server test:tool-eval
```

Тест друкує виміряне число (`[tool-eval] <модель> @ <дата>: …`). Допуску немає: відтворення детерміноване, тож відхилення означає зміну нашого коду, а не моделі.

- Числа не гірші за `baseline.json`: можна підняти базову лінію до нових чисел (рекомендовано, інакше наступна регресія сховається в запасі).
- Числа гірші: спершу розбери кейси, що впали (опис інструмента, `accept` кейсу, промпт). Свідоме просідання (наприклад, кейс став суворішим) опускає `baseline.json` з поясненням у PR.
- Модель повелась інакше на тому самому дереві: це шум живого прогону. Перезапиши ще раз або `--only=<кейс> --repeat=5`, щоб зрозуміти, чи це стабільно.

### 5. Зміна моделі першого ходу

Нова прод-модель у `CHAT_MODEL_DEFAULTS.firstTurn.openrouter` (`apps/server/src/env/chatModels.ts`) означає нову пару касет під її імʼя, `RECORDED_MODEL` в обох тестах і новий `baseline.json` (поле `model`). Стару касету видали в тому ж PR. Порівняння моделей до рішення: `eval:tools --models=a,b --repeat=5` без запису.

### 6. PR

Касета генерується, але її діф великий і рецензент не читає його рядками. В описі PR дай: який хеш розійшовся і чому, числа до і після (`correct`, `invented`, `multiTurnCorrect`), чи змінено `baseline.json`.

## Verification

```bash
pnpm --filter @sergeant/server test:tool-eval
```

- [ ] `cassette.test` і `injections.test` зелені, маніфест збігається з деревом.
- [ ] `toolCoverage.test` зелений (кожен інструмент має кейс).
- [ ] Числа не нижчі за `baseline.json`, або його зміну пояснено в PR.
- [ ] Обидві касети записані на тому самому дереві й тій самій моделі.

## Related

- [add-hubchat-tool.md](./add-hubchat-tool.md) § 5, [debug-chat-tool.md](./debug-chat-tool.md), [tune-system-prompt.md](./tune-system-prompt.md)
- [ADR-0107](../../governance/adr/0107-chat-tool-lifecycle-as-practiced.md) (eval замість KPI у життєвому циклі інструмента)
