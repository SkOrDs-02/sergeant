---
name: sergeant-commit-gate
description: "Use before any git commit in Sergeant: commitlint scope, one commit at a time, per-surface commits with bigger heap, never --no-verify, lint-staged stash recovery; UA: закомітити, коміт, хук впав."
lang: uk
lang-reason: "Internal docs in Ukrainian (Hard Rule #15); EN trigger phrase in description for routing."
---

# Коміт за правилами репо

## Формат повідомлення

`.husky/commit-msg` запускає `pnpm exec commitlint --edit`. Конфіг `commitlint.config.js`: `@commitlint/config-conventional` + обовʼязковий scope з переліку:

`web`, `server`, `mobile`, `mobile-shell`, `shared`, `api-client`, `finyk-domain`, `fizruk-domain`, `nutrition-domain`, `routine-domain`, `insights`, `design-tokens`, `config`, `db-schema`, `dualwrite-core`, `eslint-plugins`, `migrations`, `agents`, `deps`, `docs`, `ci`, `root`.

Шаблон: `<type>(<scope>): <subject>`, type з conventional (`feat`, `fix`, `chore`, `docs`, `refactor`, `test`, `perf`, `ci`, `build`, `style`, `revert`), заголовок до 100 символів. Scope `claude` не існує: зміни в `.claude/` і `.agents/` йдуть під `agents`. Перелік у конфігу дзеркалить AGENTS.md Hard Rule #5; якщо він змінився, вір конфігу.

## Правила

1. **Один `git commit` за раз в одному worktree.** `.husky/pre-commit` запускає `scripts/pre-commit-timing.mjs` (lint-staged) і `scripts/pre-commit-gitleaks.mjs`. lint-staged робить stash-бекап; паралельний коміт (фонова задача + новий) перемішує індекс, і чужі файли потрапляють не в той коміт. Дочекайся завершення хука, потім наступний.
2. **Ніколи `--no-verify`** (Hard Rule #7). Хук упав: прочитай вивід, полагодь причину (eslint, prettier, typecheck, gitleaks), `git add` виправлене, новий коміт. Не `--amend` попереднього.
3. **Кілька поверхонь (web + server + mobile):** один типізований eslint на всі файли впирається в V8-heap ~2 ГБ і падає з «heap out of memory» через 10-27 хв. Коміть по поверхнях послідовно, зі збільшеним heap:

   ```powershell
   $env:NODE_OPTIONS = "--max-old-space-size=4096"
   git add apps/web
   git commit -m "feat(web): ..."
   git add apps/server
   git commit -m "feat(server): ..."
   Remove-Item Env:NODE_OPTIONS
   ```

   У bash: `NODE_OPTIONS=--max-old-space-size=4096 git commit -m "..."`.

4. **Зміни зависли в stash `lint-staged automatic backup`** (після падіння або перерваного хука):

   ```powershell
   git stash list
   git stash apply <sha>
   ```

   `apply`, не `pop`: якщо застосування конфліктне, бекап лишається цілим.

5. **Мерж `main` у PR-гілку** робиться з `SERGEANT_NO_BUMP=1`. Інакше хук `scripts/docs/bump-last-validated.mjs` ставить сьогоднішню дату на всіх `.md`, що приніс `main`, і хук на мерж-коміті йде 10-37 хв:

   ```powershell
   $env:SERGEANT_NO_BUMP = "1"
   git merge origin/main
   Remove-Item Env:SERGEANT_NO_BUMP
   ```

6. `MEMORY.md` у корені worktree у коміт не потрапляє: додавай файли явними шляхами, не `git add -A`, якщо він лежить у дереві.

Playbook при червоному CI після коміту: [`docs/start/instructions/fix-failing-ci.md`](../../../docs/start/instructions/fix-failing-ci.md). Каталог: [`docs/start/agents/agent-skills-catalog.md`](../../../docs/start/agents/agent-skills-catalog.md).
