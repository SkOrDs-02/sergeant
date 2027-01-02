---
name: memanto-capture
description: "Use when a preference, decision, correction, goal or lesson appears and must persist across sessions: store it via the memanto shell command with full metadata; UA: запамʼятай, збережи в памʼять, рішення на майбутнє."
lang: uk
lang-reason: "Internal docs in Ukrainian (Hard Rule #15); EN trigger phrase in description for routing."
---

# Збереження памʼяті через memanto

memanto це shell-команда, її запускають через Bash, а не описують. Якщо shell недоступний, так і скажи; не вигадуй стан памʼяті.

**Хмарна сесія:** команди `memanto` немає. Рішення, яке має пережити сесію, запиши в git за [cloud-sessions.md § «Щоб рішення не губились»](../../../docs/start/agents/cloud-sessions.md#щоб-рішення-не-губились).

## Команда

```bash
memanto remember "<текст>" --type <type> --confidence <0..1> --provenance <prov> --source claude-code
```

Усі чотири прапорці обовʼязкові, дефолтам не довіряй.

- `--type`: `fact`, `preference`, `instruction`, `decision`, `event`, `goal`, `commitment`, `observation`, `learning`, `relationship`, `context`, `artifact`, `error`. Бери найближчий, нових не вигадуй.
- `--provenance`: `explicit_statement`, `inferred`, `observed`, `corrected`, `validated`, `imported`.
- `--confidence`: `1.0` явні слова користувача; `0.9-0.95` сильний консенсус; `0.8-0.85` патерн, що повторився 3+ рази; `0.6-0.75` новий патерн.

## Коли зберігати

Одразу, в тому ж ході, коли:

- користувач висловив вподобання або дав інструкцію (`preference`/`instruction`, `explicit_statement`, `1.0`);
- ухвалено рішення з причиною (`decision`, додай причину і PR/SHA, якщо є);
- користувач виправив підхід (`learning`, `corrected`, `1.0`);
- підхід провалився з відтворюваною причиною (`error`, `observed`).

Текст самодостатній: хто, що, чому, без «як ми щойно обговорили».

## Що НЕ зберігати

- Архітектуру коду, шляхи файлів, git-історію, рецепти дебагу: це видно з репо (`AGENTS.md`, `docs/`).
- Стан поточної розмови.
- Секрети, токени, ключі, вміст `.env`, персональні дані третіх осіб.

## Перед відповіддю «не знаю»

```bash
memanto answer "<питання>"
memanto recall "<запит>"
```

`answer` для прямого питання («що вирішили про X»), `recall` для збору контексту.

## Якщо бекенд memanto лежить

Рішення, які мають пережити сесію, тимчасово дублюй у глобальний `CLAUDE.md` користувача і збережи в memanto після підняття сервісу.

Каталог скілів репо: [`docs/start/agents/agent-skills-catalog.md`](../../../docs/start/agents/agent-skills-catalog.md).
