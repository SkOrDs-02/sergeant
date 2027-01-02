---
name: sergeant-worktree-start
description: "Use when starting isolated work in Sergeant: /wt, new worktree, separate branch for a task. Creates D:/sergeant-wt/<topic> from fresh origin/main and installs one surface; UA: новий worktree, окрема гілка під X."
lang: uk
lang-reason: "Internal docs in Ukrainian (Hard Rule #15); EN trigger phrase in description for routing."
---

# Новий worktree під задачу

> **Хмарна сесія:** worktree не потрібен, працюй у клоні на гілці від свіжого `origin/main`. Команди: [cloud-sessions.md](../../../docs/start/agents/cloud-sessions.md).

Трунк `D:\Sergeant` не для роботи над фічами: там бувають чужі незакомічені зміни. Кожна задача отримує власний worktree на `D:` від свіжого `origin/main`.

## 1. Перевір pnpm store

```powershell
pnpm store path
```

Шлях має бути на `D:` (очікувано `D:\pnpm-store\v3`). Якщо інший том, **зупинись і скажи користувачу**: install піде фізичною копією через USB без hardlinks (≈1.3 ГБ на worktree). Не правити `.npmrc` самостійно.

Якщо тому `D:` немає (диск відʼєднано), не створюй дерево на `C:`, а скажи про це.

## 2. Створи worktree від свіжого main

```powershell
git -C D:\Sergeant fetch origin main
git -C D:\Sergeant worktree add D:\sergeant-wt\<topic> -b <branch> origin/main
```

- `<topic>`: коротка kebab-case назва задачі.
- `<branch>`: `claude/<short-desc>` (AGENTS.md § Soft rules: `<harness>/<short-desc>`).
- Перед цим `git -C D:\Sergeant worktree list`: якщо гілка вже має worktree, працюй там, другий не створюй.

## 3. Install лише потрібної поверхні

```powershell
pnpm -C D:\sergeant-wt\<topic> install --frozen-lockfile --filter @sergeant/<app>... --prefer-offline
```

`<app>`: `web`, `server`, `mobile`, `mobile-shell`, `landing`. Повний install (без `--filter`) лише якщо зміна зачіпає кілька поверхонь або кореневі скрипти `scripts/*` (наприклад `pnpm lint`, хуки `.husky/pre-commit`). На USB-диску це довго: запускай у фоні.

**Ніколи два `pnpm install` в одному worktree одночасно** (свій чи іншого агента): вони блокуються на pnpm-lock і лишають дерево напівзібраним. Серіалізуй.

## 4. Робота

- `MEMORY.md` у корені worktree створює memanto sync. Це не робота: ігноруй при оцінці «чистий/брудний» і не додавай у коміт.
- Коміти: скіл `sergeant-commit-gate`. Push і draft PR: `sergeant-pr-ship`. Прибирання після merge: `sergeant-worktree-cleanup`.

Каталог скілів: [`docs/start/agents/agent-skills-catalog.md`](../../../docs/start/agents/agent-skills-catalog.md).
