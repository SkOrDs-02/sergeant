# Хмарні сесії агентів: чим відрізняються від локального репо

> **Last touched:** 2027-01-02 by @claude (перевірено в живому хмарному контейнері). **Next review:** 2027-03-02.
> **Status:** Active

Для агента, який працює не на машині власника: тред Claude Projects, Claude Code on the web, Codex cloud. Контейнер отримує лише те, що є в git на GitHub. Скіли й доки репо написані здебільшого під Windows і `D:\Sergeant`; тут відповідники.

## Чого в хмарі немає і чим це замінити

| Локально                                      | У хмарі                                                                                                                                                                                                                                     |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `D:\Sergeant`, `D:\sergeant-wt\…`, PowerShell | Клон у робочій теці, bash. Сесія вже ізольована, worktree не потрібен: гілка від свіжого `origin/main`                                                                                                                                      |
| `gh pr create`, `gh pr view`, `gh pr checks`  | У Claude закриті (GraphQL, 403). Бери REST, див. нижче. `gh run list` і `gh run view` працюють                                                                                                                                              |
| Хуки й дозволи з `.claude/settings.json`      | **Тред проєкту їх не виконує**, звичайна сесія з одним репо виконує. У будь-якому середовищі діють Husky (`pre-commit`, `commit-msg`, `pre-push`) і захист `main` на GitHub. Force push, `--no-verify` і правку злитих міграцій пильнуй сам |
| MCP з `.mcp.json`, плагіни                    | У треді проєкту немає. Граф коду через CLI: [codebase-graph.md](./codebase-graph.md). Плагіни власник вмикає в акаунті (claude.ai/customize/plugins)                                                                                        |
| `memanto`, глобальний `~/.claude/CLAUDE.md`   | Немає. Див. § «Щоб рішення не губились»                                                                                                                                                                                                     |
| `agent-reach` для YouTube і X                 | Немає. Бери вебпошук, а джерело, яке не вдалось прочитати, назви прямо                                                                                                                                                                      |
| `.env` з токенами                             | Немає, і просити його в чат не треба. `pnpm deploy:status` без токенів сам читає GitHub Deployments                                                                                                                                         |
| Повна історія git                             | Клон має 50 комітів. Перед `git log`, `blame`, `merge-base` чи підрахунком комітів: `git fetch --unshallow origin main` (~20 с)                                                                                                             |
| Запущений Docker                              | Docker є, демон не запущений, див. нижче                                                                                                                                                                                                    |

## PR без `gh pr`

```bash
git push -u origin <гілка>
gh api repos/SkOrDs-02/sergeant/pulls -f title='<type>(<scope>): <subject>' -f head='<гілка>' -f base=main -F draft=true -F body=@<файл>
gh api 'repos/SkOrDs-02/sergeant/commits/<sha>/check-runs?per_page=100' --jq '.check_runs[] | [.name, .status, .conclusion] | @tsv'
gh api -X POST repos/SkOrDs-02/sergeant/pulls/<n>/ccr/ready_for_review   # маршрут лише хмарних сесій Claude
```

## Postgres

```bash
(dockerd >/tmp/dockerd.log 2>&1 &) ; sleep 8
docker compose up -d --wait
export DATABASE_URL=postgresql://hub:hub@localhost:5432/hub MIGRATE_DATABASE_URL=postgresql://hub:hub@localhost:5432/hub
pnpm --filter @sergeant/server db:migrate:dev
```

`pnpm dev:db` на свіжому клоні падає: він запускає міграції зі збірки `dist-server/`, якої ще немає. Якщо демон не стартує, є стенд без Docker: [local-environment.md](../../engineering/testing/verification/local-environment.md).

## Щоб рішення не губились

Контейнер тимчасовий: що не запушено, те зникне. Памʼять кожного харнеса бачить лише він сам (`memanto` живе на машині власника, памʼять проєкту Claude доступна лише його тредам), тож спільне для Claude, Codex і локальних сесій місце одне: git.

- Рішення власника про продукт: § «Журнал рішень» канону модуля в `docs/product/modules/`.
- Рішення про процес, інструменти, агентів: рядок у [decisions.md](./decisions.md).
- Записуй у тому ж PR, що реалізує рішення. Репо публічне: без особистих даних і секретів.
- Незавершену роботу пуш у свою гілку й відкривай draft PR до кінця ходу.

## Налаштування середовища

Готує контейнер [`scripts/cloud/setup.sh`](../../../scripts/cloud/setup.sh): gitleaks (без нього pre-commit блокує коміти), граф коду, TypeScript LSP.

**Claude:** setup script середовища (у налаштуваннях середовища, не в репо). Він стартує з теки, де лежать клони, тому шлях із перевіркою:

```bash
if [ -d sergeant ]; then
  (cd sergeant && pnpm install --frozen-lockfile) || echo "pnpm install failed"
  if [ -f sergeant/scripts/cloud/setup.sh ]; then bash sergeant/scripts/cloud/setup.sh || true; fi
fi
```

**Codex cloud:** у полі setup script `pnpm install --frozen-lockfile && bash scripts/cloud/setup.sh`, у maintenance script `pnpm install --frozen-lockfile`. За [документацією](https://learn.chatgpt.com/docs/environments/cloud-environment) інтернет у фазі агента за замовчуванням вимкнено, а секрети доступні лише під час setup, тож усе потрібне ставиться там. Чи виконує Codex cloud `.codex/hooks.json`, документація не каже і ми не перевіряли: розраховуй на Husky і CI.
