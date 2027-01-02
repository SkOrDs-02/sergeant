# Ресерч: екосистема AI-агентів для кодингу, жовтень-грудень 2026

> **Last touched:** 2026-12-13 by @claude (перший зріз). **Next review:** 2027-01-13.
> **Status:** Reference

Зріз станом на 2026-12-13. Метод: workflow `deep-research` (5 напрямів пошуку, 15 джерел, кожне твердження перевіряли три агенти, і щоб зняти твердження, треба було 2 голоси з 3) по Claude Code і Codex, плюс чотири окремі пошукові агенти по решті екосистеми без адверсарної перевірки. Позначки: **[✓]** підтверджено первинним джерелом, **[~]** вторинні джерела або дата виведена, **[?]** не підтверджено.

## 1. Claude Code (v2.1.346, 11 грудня)

- **[✓] v2.1.346 (11.12).** Додано `sandbox.allowNewRepositories` (лише macOS) і `OTEL_LOG_SYSTEM_PROMPTS` (за замовчуванням вимкнено). Зламаний скіл або кастомна команда тепер дає `claude -p` код виходу 1. Скрипти, що викликають `claude -p`, перестануть мовчки зеленіти. [CHANGELOG](https://raw.githubusercontent.com/anthropics/claude-code/main/CHANGELOG.md)
- **[✓] v2.1.345 (10.12).** Впалий або зупинений воркфлоу відновлюється клавішею `p` у `/workflows`, і завершені агенти не перезапускаються. Хуки tool/permission/Stop отримують поля `model` і `context_window.context_window_size`. `/release-notes` тепер зветься `/changelog`.
- **[✓] v2.1.337-339 (4-7.12).** З'явилися `/plugin install <git-адреса>` і «Run in background» для скілів у Desktop, cloud і Remote Control (вимкнути: `background: false` у frontmatter). Нововстановлені плагіни підхоплюються без `/reload-plugins`. [docs changelog](https://code.claude.com/docs/en/changelog)
- **[✓] v2.1.335 (2.12).** Хмарні сесії вантажать плагіни й моди з `.claude/skills` репо. Хук, що виходить за теку плагіна через `../`, падає.
- **[✓] v2.1.332-333 (кінець листопада).** MCP-сервери можуть постачати скіли (бета, в меню вони виглядають як `server:skill`). Додано хук `PreSkillShellCommand`. Mods отримали велику хвилю API: `$.http.stream`, `ifVersion` на запис, події `session.*`. [анонс](https://claude.com/changelog/mcp-servers-now-deliver-skills)
- **[~] Жовтень.** `onFailure: block` для command- і HTTP-хуків (2.1.295). Параметр `effort` в інструменті Agent (2.1.292). Fork-субагенти увімкнені за замовчуванням (2.1.302, вимикає `CLAUDE_CODE_FORK_SUBAGENT=0`). `CLAUDE_CODE_SUBAGENT_EFFORT` (2.1.316). `claude plugin install --marketplace` (2.1.292).
- **[✓] Agent SDK.** Субагенти можуть породжувати своїх субагентів з обмеженнями: `CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH` (3), `CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS` (≥20), `maxBudgetUsd`. [docs](https://code.claude.com/docs/en/agent-sdk/subagents.md)
- **[✓] 22.10.** Agent Skills передано в Agentic AI Foundation (Linux Foundation), тож формат `SKILL.md` тепер нейтральний щодо вендора. [changelog](https://claude.com/changelog/agent-skills-agentic-ai-foundation)
- Відхилено (0-3): «Workflow-інструмент Agent SDK на сотні агентів, TS 0.3.149». Застаріле джерело: claudefa.st (закінчується на травні 2026).

## 2. OpenAI Codex CLI (0.177.3, 11 грудня)

- **[✓] 0.177.x (11.12).** GPT-6.3 Astra стала моделлю за замовчуванням у каталозі (також є на Bedrock і Vertex). З'явився пошук плагінів через `/plugins` і перемикання розмов без втрати живого виводу. [changelog](https://developers.openai.com/codex/changelog)
- **[✓] 0.175.0 (9.12).** `codex exec --cloud` для скриптів, з resume і JSON-виводом. Agent Plugins можуть оголошувати хуки в `plugin.json`. **`codex cloud` і `codex apply` видалено**, тож скрипти на них зламаються.
- **[✓] 0.174.0 (4.12).** `codex --cloud` і `codex resume --cloud` (з `--env`).
- **[✓] 0.173.0 (2.12).** MCP-з'єднання спільні за замовчуванням. Синхронні хуки з `onFailure: "block"` можуть зупинити інструмент.
- **[✓] 0.172.0 (24.11).** Необов'язкові stdio MCP-сервери стартують ліниво.
- **[~] Плагіни Codex.** Структура: `.codex-plugin/plugin.json` + `skills/<name>/SKILL.md`, маркетплейс у `.agents/plugins/marketplace.json`. Скіли лише для репо можуть жити просто в `.agents/skills/`, і саме так Sergeant уже влаштований. [docs](https://developers.openai.com/codex/plugins/build/)

**Висновок:** обидва харнеси сходяться до одних і тих самих примітивів: плагіни, хуки з блокуванням, MCP, cloud-сесії і скіли за стандартом AAIF.

## 3. Стандарти: MCP spec 2026-07-28

- **[✓] Що змінилося.** Сесії, `Mcp-Session-Id` і handshake `initialize` прибрали, тепер кожен запит несе версію протоколу й можливості клієнта в `_meta`. Додано `server/discover` і `subscriptions/listen`, а також кеш-підказки `ttlMs`/`cacheScope`. Server-initiated запити замінили на MRTR (`input_required`). Tasks винесено в розширення. Roots, Sampling, Logging і HTTP+SSE оголошено deprecated (вікно щонайменше 12 місяців). DCR замінюють на Client ID Metadata Documents. В `_meta` тепер передається OTel trace context. [changelog](https://modelcontextprotocol.io/specification/2026-07-28/changelog)
- **[?]** Наступні ревізії, за непідтвердженими даними, заплановані на березень і вересень 2027.

## 4. IDE-агенти

- **[✓] Cursor.** 20.10: Agent SDK (агенти як теки з кодом, evals, тригери GitHub/Slack/cron). 7.12: Multiplayer Agents у Slack, Teams і PR. Також голосовий чат і хостинг внутрішніх застосунків. Для Bugbot з жовтня по грудень нічого нового. **[?]** Банер «Cursor is now Grok Build» і чутки про угоду з xAI. [changelog](https://cursor.com/changelog)
- **[✓] Windsurf → «Devin Desktop».** 9.12: worktree-сесії на SSH і WSL, хук `SessionTitle`. 12.10: підтримка MCP 2026-07-28. [changelog](https://docs.devin.ai/desktop/changelog)
- **[✓] GitHub Copilot.** 10.12: **Programmatic tool calling** (preview): модель пише JS-програму, яка ланцюжком викликає інструменти й фільтрує великий вивід, тож менше раундів і менше контексту. [post](https://blog.github.com/changelog/2026-12-10-programmatic-tool-calling-in-github-copilot/). 16.11: VS Code прибирає Local harness у лютому 2027. Нові моделі: Gemini 4 Neon/Hydrogen, GPT-6.2/6.3 Astra, MAI Code 2.
- **[✓] Google.** **Jules закривається**: з 11.11 тільки читання, 31.12 повне вимкнення, експорт через `@google/jules`. Gemini CLI з травня переходить в Antigravity CLI (там є скіли, хуки, субагенти й плагіни). Сімейство Gemini 4 вийшло 10-18.11. [Jules](https://jules.google/docs/changelog)
- **JetBrains Junie:** з жовтня по грудень нічого не знайдено.

## 5. Open-source і інді CLI-агенти

| Агент | Що нового | Вердикт |
| --- | --- | --- |
| **OpenCode** | v2.5.0-2.5.1 (9.12): спільне з'єднання для remote MCP, політика `plugin.use`, native-клієнт у preview | найактивніший, варто 30 хв проби |
| **Crush (Charm)** | **v1.0.0 (10.12)**: спільні з агентом термінали, план у `.crush/plans/`, плагіни на bash | спробувати заради TUI |
| **Goose (Block)** | v1.63 (10.12): за замовчуванням Sonnet 5.5, імпорт MCP `server.json`, recipes | дублює наявне |
| **Qwen Code** | v0.29.10 (12.12): хуки з правилом `if`, Desktop, TS SDK | дешевий другий агент, якість не перевірена |
| **Cline** | v4.1.28 (26.11): оновлення каталогу моделей і дрібна полірування | дублює наявне |
| **Kilo Code** | v7.8.44 (6.12): орг-політики, автодоповнення прибрано | для команд |
| **Amp** | Windows-застосунок (17.11), Threads HTTP API (2.12) | закритий код |
| **Roo Code / Aider** | останні релізи травень і серпень | фактично стоять |

## 6. Memory, code-graph, оркестрація

- **Memory.** **[~] claude-mem** (хуки сесії, SQLite і векторний пошук, працює і з Claude Code, і з Codex, v15.x). Ліцензію джерела називають по-різному (AGPL або Apache), тож перевір перед встановленням. Обережно з форком `sloki13/claude-mem`, у ньому промо токена. Mem0, Zep і Letta це SDK або окремі рантайми, а не надбудови над харнесом. Їхні бенчмарки здебільшого запускав сам вендор.
- **Code-graph.** codebase-memory-mcp у вас уже стоїть. Спільнота радить таку пару: граф для розвідки, **Serena** (на LSP) для правок і перейменувань у TS. **[?]** ttsc graph (TypeScript-Go), не читав.
- **Оркестрація.** **[✓] Meta купила Conductor** (4.11), підтримку згортають. Vibe Kanban віддали спільноті після закриття Bloop. Claude Squad: tmux плюс worktree. Нативний `claude --worktree` закриває більшу частину потреби.
- **Спільнота (HN).** Найчастіша скарга: ліміти Claude Code на планах за $100-200. Частина людей розподіляє навантаження між Claude і Codex, бо в Codex більше використання за долар, але є й повідомлення про урізання лімітів Codex. Усе це анекдоти, і дати тредів не підтверджені. Reddit і X не покриті.

## 7. Топ-10 для Sergeant

1. **Хуки з `onFailure: block`** в обох харнесах: перенести частину pre-commit-гейтів (наприклад, заборону `--no-verify` чи прямого push у main) у PreToolUse, щоб агент спинявся до виконання.
2. **Відновлення воркфлоу клавішею `p` у `/workflows`**: дорогі прогони на зразок deep-research або review-squad більше не треба перезапускати з нуля.
3. **`claude -p` з кодом виходу 1** на зламаному скілі: перевірити крони і скрипти, які викликають `claude -p`.
4. **Codex: прибрати `codex cloud`/`codex apply`** зі скриптів і доків, перейти на `codex exec --cloud`.
5. **Скіли через MCP (бета)**: дає змогу роздавати скіли Sergeant обом харнесам з одного джерела.
6. **Codex-маркетплейс у репо** (`.agents/plugins/marketplace.json`): той самий `.agents/skills` як плагін для Codex, без дублювання.
7. **`effort` і `CLAUDE_CODE_SUBAGENT_EFFORT`**: дешеві субагенти для механічної роботи. Це вже ваше правило в CLAUDE.md, тепер для нього є готові параметри.
8. **Serena** поруч із codebase-memory для TS-рефакторингу (перейменування в монорепо).
9. **Патерн programmatic tool calling** (Copilot): для MCP з великим виводом (Sentry, Postgres) фільтрувати результат скриптом, а не тягнути його весь у контекст.
10. **Аудит MCP під spec 2026-07-28**: які з ваших серверів досі на HTTP+SSE або DCR.

## 8. Хайп або не для вас

- Бенчмарки memory-шарів (їх запускав вендор на одній розмові) і зірки на GitHub (для claude-mem цифри розходяться від 46k до 84k).
- Сторонні GUI-оркестратори: їхніх вендорів купують або закривають (Conductor, Bloop).
- Мегакаталоги плагінів (claude-code-plugins-plus-skills, близько 3,7k скілів): гортати можна, ставити масово не варто. Ваш CLAUDE.md і так забороняє bulk-бандли.
- Cursor Multiplayer, хостинг застосунків у Cursor, Amp на Apple Watch: орієнтовані на команди або це іграшки.
- Cline, Kilo, Goose, Roo, Aider як заміна Claude Code: нічого нового за можливостями.

## Обмеження

Дати багатьох жовтневих релізів Claude Code взяті з агрегаторів, бо первинний changelog читався обрізано. Рік у релізах Codex на GitHub виведено з вторинних джерел. Розділи 3-6 агенти перевіряли без адверсарної перевірки. Reddit, X, Sourcegraph і стан офіційних awesome-claude-code та anthropics/skills не покриті. Темп у цій сфері кілька релізів на тиждень, тому перед впровадженням звіряй з актуальним changelog.
