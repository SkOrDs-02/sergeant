---
name: sergeant-ci-watch
description: "Use when checking CI state of a Sergeant PR or branch: gh pr checks, failed-job logs, a 3-line cause. One check after the expected time, no polling loops; UA: що з CI, чому впав CI, перевір чеки."
lang: uk
lang-reason: "Internal docs in Ukrainian (Hard Rule #15); EN trigger phrase in description for routing."
---

# Стан CI для PR

> **Хмарна сесія:** `gh pr checks` закритий, чеки через REST. Команди: [cloud-sessions.md](../../../docs/start/agents/cloud-sessions.md).

## 1. Один чек

```powershell
gh pr checks <n>
```

Основний пайплайн `.github/workflows/ci.yml`; поруч `codeql.yml`, `contract-tests.yml`, `container-scan.yml` та інші з `.github/workflows/`. Якщо чеки ще `pending`, не поллити в циклі: один повторний чек через очікуваний час (для `ci.yml` орієнтовно 8-15 хв, через `ScheduleWakeup`, а не `sleep`).

Без номера PR:

```powershell
gh run list --branch <branch> --limit 5
```

## 2. Лог впалої джоби

```powershell
gh run view <run-id> --log-failed
```

`<run-id>` береться з URL у виводі `gh pr checks` (`.../actions/runs/<run-id>/job/...`). Вивід великий: шукай перший `error`, `FAIL`, `✘`, `Error:` або `exit code`. Шум, який не є причиною: попередження deprecation, `npm warn`, рядки про кеш, кроки `Post ...`, і «cancelled» джоби, скасовані через падіння сусідньої.

## 3. Звіт

Три рядки:

1. Яка джоба і крок впали.
2. Перший справжній рядок помилки (файл:рядок, якщо є).
3. Ймовірна причина: зміна цієї гілки, дрейф `main` (той самий чек червоний на `main`: `gh run list --branch main --workflow ci.yml --limit 3`) чи flaky.

Не перезапускай джоби (`gh run rerun`) без причини вважати їх flaky; повторний прогін ховає реальну поломку.

Playbook виправлення: [`docs/start/instructions/fix-failing-ci.md`](../../../docs/start/instructions/fix-failing-ci.md), для нестабільних тестів [`docs/start/instructions/stabilize-flaky-test.md`](../../../docs/start/instructions/stabilize-flaky-test.md). Каталог: [`docs/start/agents/agent-skills-catalog.md`](../../../docs/start/agents/agent-skills-catalog.md).
