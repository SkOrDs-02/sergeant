# Граф коду (codebase-memory) для агентів

> **Last touched:** 2027-01-02 by @claude (setup script середовища викликає `scripts/cloud/setup.sh` за шляхом). **Next review:** 2027-03-02.
> **Status:** Active

Для питань «де живе X», «хто викликає Y», «що зачепить зміна» спершу граф, потім `Grep`/`Glob`: `search_graph` (функції, класи, роути; `query` природною мовою), `trace_path` (ланцюги викликів і потоки даних), `get_code_snippet`, `query_graph`. Інструменти deferred: завантаж їх одним `ToolSearch` на старті сесії, до першого пошуку по коду.

- **Локально проєкт завжди `D-Sergeant`.** Індекс один, з трунку `D:\Sergeant` на `main`, оновлюється щоночі рутиною `graph-reindex-nightly`. Worktree не індексуй (~150 МБ на кожен): змін своєї гілки в графі немає, їх читай файлами.
- **Свіжість перевіряй, а не припускай.** Не знаходить символ, який точно є в `main`, значить індекс відстає: скажи про це і переходь на `Grep`. Рутина пропускає оновлення, коли трунк не на `main` або брудний.
- **Сабагентам** з кодовою задачею пиши в брифі, що граф доступний і з яким проєктом. Репо-агенти в `.claude/agents/` мають інструменти графа у своєму `tools:`; агент без них у списку граф викликати не може. **Хмарна сесія (Claude Code on the web) граф має,** якщо в мережевій політиці середовища дозволено github.com:
  - бінарник ставить setup script середовища через `scripts/cloud/setup.sh` ([cloud-sessions.md § «Налаштування середовища»](./cloud-sessions.md#налаштування-середовища)); немає бінарника, запусти `bash scripts/cloud/setup.sh` сам (~5 с);
  - **тред проєкту (Claude Projects) не вантажить `.mcp.json`, хуки й `enabledPlugins` з `.claude/settings.json`** ([документація](https://code.claude.com/docs/en/claude-projects.md#what-threads-pick-up-from-your-repositories)), тож MCP-інструментів графа там немає. Граф працює через CLI в `Bash`: `which codebase-memory-mcp`, далі `codebase-memory-mcp cli --quiet index_repository '{"repo_path":"'$PWD'"}'` (~30 с, 98 тис. вузлів) і `codebase-memory-mcp cli --quiet search_graph '{"project":"home-user-sergeant","name_pattern":"..."}'` (так само `trace_path`, `get_code_snippet`, `query_graph`). Бінарника немає, тоді `Grep`/`Glob`. Плагіни для тредів вмикаються в акаунті (claude.ai/customize/plugins), не в репо;
  - звичайна хмарна сесія з одним репо вантажить `.mcp.json` і SessionStart-хук: хук будує індекс у фоні з гілки сесії й пише в контекст, чи граф піднявся. Назва проєкту там не `D-Sergeant`: візьми її з `list_projects`.
