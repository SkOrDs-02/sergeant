# Де живе код: GitHub, дзеркало, архівні remote

> **Last touched:** 2026-12-15 by @claude (винесено з `AGENTS.md` § «Де живе код» і § «Commit and PR conventions» без змін змісту, спека agents-md-slim). **Next review:** 2027-03-15.
> **Status:** Active

Хости коду, remote-и, захист `main` і хуки, що залежать від трунку. Правила комітів і PR лишаються в [`AGENTS.md` § Commit and PR conventions](../../../AGENTS.md#commit-and-pr-conventions).

## Хости і remote-и

Код живе на **GitHub**: [`SkOrDs-02/sergeant`](https://github.com/SkOrDs-02/sergeant), **публічне** репо (GitHub знову основний хост з 2026-09-29, [ADR-0101](../../governance/adr/0101-github-primary-host-ci-returns.md); CI і автодеплой бекенду з 2026-09-30, [ADR-0102](../../governance/adr/0102-github-actions-ci-and-autodeploy.md)). `origin` = `https://github.com/SkOrDs-02/sergeant.git`, і пушить він одразу у дві адреси: GitHub і bare-дзеркало `sergeant-mirror:/srv/git/sergeant.git` (резервна копія). `sergeant-mirror` - SSH-alias, визначений у `~/.ssh/config` власника (хост, користувач і ключ живуть там, не в репо): адресу сервера й SSH-користувача в публічних доках не пишемо. Coolify збирає бекенд із GitHub напряму, тож дзеркало в ланцюгу деплою не бере участі.

Bitbucket (`skords01/sergeant`, remote `bitbucket`) був основою 2026-09-23..29 і тепер лише архів: його PR #1..#105 і посилання `bitbucket.org/.../pull-requests/NNN` у доках читаються як історія. Архівні GitHub-remote `oldgh` і `deadgh-zaebal` теж **не видаляй**: у них лежать refs, яких немає більше ніде (локальний `oldgh` на 731 ref). Посилання `github.com/Skords-01/Sergeant/pull/NNN` - історія старого репо, нумерація PR там своя.

## Захист `main`

Захист `main` на GitHub: заборонені force-push і видалення, required-чеки `check`, `Critical-flow E2E (Playwright)`, `Migration lint (AGENTS rule #4)`, `Migration down drill (AGENTS rule #4)`, `Commit messages (commitlint)` і `Secret scan (gitleaks)` (з 2026-10-01; `Lighthouse CI` прибрано, бо на PR він не запускається). Required-чек звіряється з `name:` джоби буквально: перейменував джобу в `ci.yml` - онови список у налаштуваннях `main` тим самим кроком, інакше PR чекатимуть на чек, якого більше немає. Апрувів не вимагається.

## Трунк і `pre-push`

`pre-push` хук на кожному пуші освіжає `main` у **трунку** `D:\Sergeant` ([`scripts/lib/refresh-trunk-main.mjs`](../../../scripts/lib/refresh-trunk-main.mjs)). Уся робота йде через worktree, тож у трунк не заходять місяцями, а залежить від нього більше, ніж здається: `core.hooksPath` указує на `.husky/_` саме трунку, тобто застарілий трунк означає застарілі хуки в усіх worktree. Помилка тут мовчазна і пуш не зупиняє.

## Реєстр PR

Реєстр PR (Hard Rule #26): писач `update-pr-backlinks.mjs` з 2026-10-08 знову читає GitHub REST API (Bitbucket лишився архівним `--host bitbucket`), а `pr-backlinks.yml` після мержу відкриває follow-up PR, але лише за змінної репо `PR_LEDGER_ON_GITHUB=true`. Доки її не ввімкнено, реєстр сам не дописується. Бекфіл і деталі в [правилі 26](../../governance/governance/rules/26-pr-ledger-update-on-merge.md).
