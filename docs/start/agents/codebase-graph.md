# Граф коду (codebase-memory) для агентів

> **Last touched:** 2026-12-08 by @claude (винесено з `CLAUDE.md`, щоб обгортка вмістилась у 40 рядків гейту `check-agents-family-sync.mjs`; текст без змін). **Next review:** 2027-01-09.
> **Status:** Active

Для питань «де живе X», «хто викликає Y», «що зачепить зміна» спершу граф, потім `Grep`/`Glob`: `search_graph` (функції, класи, роути; `query` природною мовою), `trace_path` (ланцюги викликів і потоки даних), `get_code_snippet`, `query_graph`. Інструменти deferred: завантаж їх одним `ToolSearch` на старті сесії, до першого пошуку по коду.

- **Локально проєкт завжди `D-Sergeant`.** Індекс один, з трунку `D:\Sergeant` на `main`, оновлюється щоночі рутиною `graph-reindex-nightly`. Worktree не індексуй (~150 МБ на кожен): змін своєї гілки в графі немає, їх читай файлами.
- **Свіжість перевіряй, а не припускай.** Не знаходить символ, який точно є в `main`, значить індекс відстає: скажи про це і переходь на `Grep`. Рутина пропускає оновлення, коли трунк не на `main` або брудний.
- **Сабагентам** з кодовою задачею пиши в брифі, що граф доступний і з яким проєктом. Репо-агенти в `.claude/agents/` мають інструменти графа у своєму `tools:`; агент без них у списку граф викликати не може. **Хмарна сесія (Claude Code on the web) граф має,** якщо в мережевій політиці середовища дозволено github.com:
  - бінарник ставить setup script середовища (вміст `scripts/cloud/setup.sh`, вставлений у налаштування середовища цілком: setup бере гілку за замовчуванням, де файлу може не бути, і робоча тека не гарантована);
  - **тред проєкту (Claude Projects) не вантажить `.mcp.json`, хуки й `enabledPlugins` з `.claude/settings.json`** ([документація](https://code.claude.com/docs/en/claude-projects.md#what-threads-pick-up-from-your-repositories)), тож MCP-інструментів графа там немає. Граф працює через CLI в `Bash`: `which codebase-memory-mcp`, далі `codebase-memory-mcp cli --quiet index_repository '{"repo_path":"'$PWD'"}'` (~30 с, 98 тис. вузлів) і `codebase-memory-mcp cli --quiet search_graph '{"project":"home-user-sergeant","name_pattern":"..."}'` (так само `trace_path`, `get_code_snippet`, `query_graph`). Бінарника немає, тоді `Grep`/`Glob`. Плагіни для тредів вмикаються в акаунті (claude.ai/customize/plugins), не в репо;
  - звичайна хмарна сесія з одним репо вантажить `.mcp.json` і SessionStart-хук: хук будує індекс у фоні з гілки сесії й пише в контекст, чи граф піднявся. Назва проєкту там не `D-Sergeant`: візьми її з `list_projects`.
