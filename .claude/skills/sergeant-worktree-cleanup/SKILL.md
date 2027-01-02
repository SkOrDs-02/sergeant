---
name: sergeant-worktree-cleanup
description: "Use when removing a Sergeant worktree after its PR merged: verify PR state, clean tree, no live session, then remove with the Windows fallback; UA: прибрати worktree, видалити worktree після merge."
lang: uk
lang-reason: "Internal docs in Ukrainian (Hard Rule #15); EN trigger phrase in description for routing."
---

# Видалення worktree після merge

> **Хмарна сесія:** worktree немає, прибирати нічого. Команди: [cloud-sessions.md](../../../docs/start/agents/cloud-sessions.md).

Worktree одноразовий: після merge PR його прибирають. Видаляти лише коли пройдено **всі три** перевірки.

## 1. PR змерджено

```powershell
gh pr view <branch> --json number,state,mergedAt,headRefName
```

Потрібно `state: MERGED`. Не перевіряй через `git merge-base --is-ancestor`: PR часто зливаються squash-ем, і коміти гілки в `main` не потрапляють. `CLOSED` без merge: спитай користувача, чи робота більше не потрібна.

## 2. Дерево чисте

```powershell
git -C <шлях> status --porcelain
```

Порожньо, або лише `?? MEMORY.md` (артефакт memanto sync, ігнорується). Будь-що інше: зупинись і покажи користувачу список файлів. Також `git -C <шлях> rev-parse HEAD` має збігатися з `headRefOid` з `gh pr view <branch> --json headRefOid`: так перевіряється, що нічого незапушеного, навіть якщо GitHub уже видалив віддалену гілку. Не збігається або команда впала: зупинись і спитай користувача, не роби `branch -D`.

## 3. У worktree ніхто не працює

Через `mcp__ccd_session_mgmt__list_sessions` подивись `cwd` живих сесій. Якщо якась сидить у цьому шляху, не видаляй, скажи користувачу.

## 4. Видалення

```powershell
git -C D:\Sergeant worktree remove <шлях>
```

Windows-fallback, якщо `remove` (навіть `--force`) падає на read-only hardlink-бінарниках у `node_modules`:

```powershell
cmd /c "del /f /s /q <шлях>"
cmd /c "rmdir /s /q <шлях>"
git -C D:\Sergeant worktree prune
```

Потім локальна гілка:

```powershell
git -C D:\Sergeant branch -d <branch>
```

Після squash-merge `-d` відмовить («not fully merged»). `-D` лише після того, як пункт 1 підтвердив `MERGED`.

**Віддалену гілку** (`git push origin --delete <branch>`) видаляй тільки після явного підтвердження користувача в цій сесії. GitHub часто вже видалив її сам при merge.

Суміжний playbook: [`docs/start/instructions/cleanup-codex-branch-after-pr.md`](../../../docs/start/instructions/cleanup-codex-branch-after-pr.md). Каталог: [`docs/start/agents/agent-skills-catalog.md`](../../../docs/start/agents/agent-skills-catalog.md).
