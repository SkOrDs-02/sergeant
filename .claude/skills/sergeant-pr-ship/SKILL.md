---
name: sergeant-pr-ship
description: "Use when pushing a Sergeant branch and opening a draft PR, or syncing main into a PR branch. Follows the repo PR template; the agent marks ready, auto-merge.yml merges; UA: відкрити PR, запушити, підтягнути main."
lang: uk
lang-reason: "Internal docs in Ukrainian (Hard Rule #15); EN trigger phrase in description for routing."
---

# Push і draft PR

> **Хмарна сесія:** `gh pr` закритий, PR відкривай через REST. Команди: [cloud-sessions.md](../../../docs/start/agents/cloud-sessions.md).

## 1. Push

```powershell
git push -u origin <branch>
```

Ніколи `--force` у `main` (Hard Rule #6). Для своєї PR-гілки, якщо без цього ніяк, лише `--force-with-lease` і після підтвердження користувача.

## 2. Тіло PR

Шаблон: `.github/PULL_REQUEST_TEMPLATE.md`. Секції по черзі: Summary, Governing Skill, Playbook, Verification, Docs and Governance, Risk and Rollout, Hard Rule #15, Reviewer Notes. Заповни кожну, не видаляй.

- **Verification:** точні команди, які реально запускались, і їхній результат (команда, потім рядок виводу з exit-кодом). Немає доказу: так і напиши, не вигадуй.
- Факти і числа замість оцінок: без «значно покращує», «massively».
- Наприкінці рядок атрибуції, якщо його вимагає системне нагадування сесії.

Пиши тіло у файл у scratchpad і передавай через `--body-file`, а не в командному рядку (лапки й переноси в PowerShell ламаються).

## 3. Draft PR

```powershell
gh pr create --draft --base main --head <branch> --title "<type>(<scope>): <subject>" --body-file <файл>
```

Заголовок за тими ж правилами commitlint, що й коміт (див. `sergeant-commit-gate`).

Після відкриття PR CI-рецензент [`ai-review.yml`](../../../.github/workflows/ai-review.yml) публікує звіт `AI review · раунд 1 з 3`. Далі петля з [`REVIEW.md`](../../../REVIEW.md) § 8: виправ усі BLOCKER і WARNING, на кожне QUESTION відповідай у PR і запуш. Якщо сесія вже завершилась, BLOCKER, WARNING і червоний CI на гілці `claude/` лагодить `ai-autofix.yml`.

**Ready робить агент, мерж робить `auto-merge.yml`** ([`REVIEW.md`](../../../REVIEW.md) § 10). Коли верифікація зелена, переведи PR у ready (`gh pr ready <n>`); push у ready-PR сам запускає повторне ревю. Для червоної смуги заповни в тілі `Backout plan:`. `gh pr merge` руками не запускай, якщо користувач прямо не попросив.

## 4. Підтягнути main у PR-гілку

```powershell
git fetch origin main
$env:SERGEANT_NO_BUMP = "1"
git merge origin/main
Remove-Item Env:SERGEANT_NO_BUMP
```

Без `SERGEANT_NO_BUMP=1` хук `scripts/docs/bump-last-validated.mjs` перепише дату на всіх `.md`, що приніс `main`.

Конфлікти:

- `.md`, де різниця з `main` лише в даті «Last validated»: `git checkout origin/main -- <файл>`.
- `docs/governance/governance/freshness-dashboard.html` зараз у `.gitignore` і конфліктувати не повинен. Якщо стара гілка ще трекає його: `git checkout --theirs <файл>`, потім `pnpm docs:freshness-dashboard`.

Після merge: `git push`, далі CI через `sergeant-ci-watch`.

Playbook рев'ю і merge: [`docs/start/instructions/run-squad-review.md`](../../../docs/start/instructions/run-squad-review.md). Каталог: [`docs/start/agents/agent-skills-catalog.md`](../../../docs/start/agents/agent-skills-catalog.md).
