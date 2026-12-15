#!/usr/bin/env node
// Owner: @klas149. Прибиральник issue (REVIEW.md § 12): раз на тиждень
// закриває issue, які більше нічого не кажуть.
//
// Навіщо: майже всі issue в репо відкривають workflow-и (нічний аудит, E2E,
// мутації, Pact, свіжість доків). Частина з них сама себе не закриває, тож
// після полагодження алерти висіли місяцями (#127-#305 закрили руками
// 2026-10-05, #18/#68/#967 лише 2026-11-18). Власник код не читає, і такий
// шум ховає справжні сигнали.
//
// Правила (по черзі, issue отримує першу дію, що підійшла):
//   1. Дублікат: відкрите issue бота з такою самою назвою, як новіше відкрите
//      issue бота, закривається з посиланням на новіше. Issue людей не
//      згортаються: однакова назва («Bug») ще не означає ту саму суть.
//   2. Алерт полагоджено: issue від бота з міткою зі SOURCES закривається,
//      якщо останній завершений прогін того workflow на `main` зелений і
//      почався пізніше за створення issue.
//   3. Застарілий алерт: issue від бота без руху BOT_STALE_DAYS днів.
//   4. Issue людини без руху HUMAN_STALE_DAYS днів отримує мітку `stale` і
//      коментар; ще STALE_CLOSE_DAYS днів тиші, і воно закривається. Будь-який
//      коментар людини знімає мітку.
// Не чіпає issue з мітками KEEP (агент над ним працює, закріплене тощо).
//
// Вхід: JSON { now, issues, sources } (stdin або --file), де issues це
// відповіді REST `issues` з полем `last_comment_by_janitor`, а sources це
// { мітка: { conclusion, created_at, html_url } }. Вихід: JSON-масив дій.
// Мережа і GitHub API живуть у .github/workflows/issue-janitor.yml.

import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const MARKER = "<!-- sergeant-issue-janitor -->";
export const BOT_STALE_DAYS = 21;
export const HUMAN_STALE_DAYS = 60;
export const STALE_CLOSE_DAYS = 14;

// Мітка алерту → workflow, чий зелений прогін означає «полагоджено». Нічний
// аудит і смоук закривають свої issue самі, тому їх тут немає.
export const SOURCES = {
  "flaky-extended-e2e": "extended-e2e.yml",
  "mutation-testing": "mutation-testing.yml",
  "contract-drift": "pact-drift.yml",
};

export const KEEP = [
  "agent:go",
  "agent:working",
  "agent:needs-info",
  "pinned",
  "keep",
  "security",
  "needs-owner",
];

const DAY = 24 * 60 * 60 * 1000;

const labelsOf = (issue) =>
  (issue.labels ?? []).map((l) => (typeof l === "string" ? l : l.name));
const isBot = (issue) =>
  issue.user?.type === "Bot" || /\[bot\]$/.test(issue.user?.login ?? "");
const ageDays = (now, iso) => (Date.parse(now) - Date.parse(iso)) / DAY;

export function planActions({ now, issues, sources = {} }) {
  const open = issues.filter((i) => i.state === "open" && !i.pull_request);
  const actions = [];

  const newestByTitle = new Map();
  for (const issue of open.filter(isBot)) {
    const prev = newestByTitle.get(issue.title);
    if (!prev || issue.number > prev.number)
      newestByTitle.set(issue.title, issue);
  }

  for (const issue of [...open].sort((a, b) => a.number - b.number)) {
    const labels = labelsOf(issue);
    // security тримаємо лише для issue людей: нічний аудит теж має цю мітку,
    // але закривається сам, і дублікати його все одно треба згортати.
    const keep = KEEP.some(
      (k) => labels.includes(k) && !(k === "security" && isBot(issue)),
    );
    if (keep) continue;
    const newest = newestByTitle.get(issue.title);

    if (isBot(issue) && newest && newest.number !== issue.number) {
      actions.push({
        number: issue.number,
        action: "close",
        stateReason: "not_planned",
        addLabels: ["duplicate"],
        reason: `дублікат #${newest.number}, там та сама назва і свіжіші дані`,
      });
      continue;
    }

    if (isBot(issue)) {
      const source = labels.map((l) => [l, sources[l]]).find(([, s]) => s);
      if (source) {
        const [label, run] = source;
        if (
          run.conclusion === "success" &&
          Date.parse(run.created_at) > Date.parse(issue.created_at)
        ) {
          actions.push({
            number: issue.number,
            action: "close",
            stateReason: "completed",
            reason: `останній прогін ${SOURCES[label] ?? label} на main зелений (${run.html_url}); наступний збій відкриє новий issue`,
          });
          continue;
        }
      }
      if (ageDays(now, issue.updated_at) >= BOT_STALE_DAYS) {
        actions.push({
          number: issue.number,
          action: "close",
          stateReason: "not_planned",
          reason: `алерт без руху ${BOT_STALE_DAYS}+ днів; якщо проблема лишилась, workflow відкриє новий issue`,
        });
      }
      continue;
    }

    const stale = labels.includes("stale");
    if (stale && !issue.last_comment_by_janitor) {
      actions.push({
        number: issue.number,
        action: "unstale",
        reason: "після мітки stale був рух",
      });
      continue;
    }
    if (stale && ageDays(now, issue.updated_at) >= STALE_CLOSE_DAYS) {
      actions.push({
        number: issue.number,
        action: "close",
        stateReason: "not_planned",
        reason: `${STALE_CLOSE_DAYS} днів тиші після мітки stale; відкрий знову, якщо ще актуально`,
      });
      continue;
    }
    if (!stale && ageDays(now, issue.updated_at) >= HUMAN_STALE_DAYS) {
      actions.push({
        number: issue.number,
        action: "stale",
        reason: `${HUMAN_STALE_DAYS}+ днів без руху; закриється через ${STALE_CLOSE_DAYS} днів, якщо ніхто не відповість (мітка keep залишає його)`,
      });
    }
  }
  return actions;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const i = process.argv.indexOf("--file");
  const raw =
    i > -1
      ? readFileSync(process.argv[i + 1], "utf8")
      : readFileSync(0, "utf8");
  process.stdout.write(
    `${JSON.stringify(planActions(JSON.parse(raw)), null, 2)}\n`,
  );
}
