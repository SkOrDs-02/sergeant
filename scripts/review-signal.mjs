#!/usr/bin/env node
// scripts/review-signal.mjs
//
// Скільки знахідок AI-рецензентів автор справді прийняв. Рахує по кожному
// рецензенту (Claude з ai-review.yml і CodeRabbit) рядкові знахідки в PR,
// змерджених за період, і як на них відповів автор.
//
// Навіщо: порівняння Claude і CodeRabbit (заплановане на 2026-12-28) без
// числа зводиться до враження. Дослідження агентних PR показують, що
// 60-70% коментарів AI-рецензентів лишаються без реакції, тож міряти треба
// частку прийнятих, а не кількість коментарів.
//
// Класифікація відповіді автора йде за першим словом (REVIEW.md § 8):
// «Виправлено» = прийнято, «Відхилено» / «Не змінюю» = відхилено, інша
// відповідь = обговорено, без відповіді = без реакції. Підсумок Claude
// (QUESTION без рядкового коментаря) рахується окремо як кількість пунктів
// першого раунду.
//
// Usage: GITHUB_REPOSITORY=owner/repo node scripts/review-signal.mjs [--since YYYY-MM-DD]

import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export const REVIEWERS = {
  "github-actions[bot]": "Claude (ai-review)",
  "claude[bot]": "Claude (ai-review)",
  "coderabbitai[bot]": "CodeRabbit",
};
const CLAUDE_MARKER = "<!-- sergeant-ai-review -->";

/** @returns {"fixed"|"rejected"|"discussed"|"none"} */
export function classifyReply(body) {
  if (body == null) return "none";
  const t = body.trim().toLowerCase();
  if (/^(виправлено|fixed)/.test(t)) return "fixed";
  if (/^(відхилено|не змінюю|rejected|won't fix)/.test(t)) return "rejected";
  return "discussed";
}

/** Пункти списку в першому підсумку Claude (усі рівні). */
export function summaryFindings(body) {
  if (!body?.startsWith(CLAUDE_MARKER)) return 0;
  let level = false;
  let n = 0;
  for (const line of body.split("\n")) {
    if (/^### (BLOCKER|WARNING|QUESTION)/.test(line)) level = true;
    else if (/^#{1,3} /.test(line)) level = false;
    else if (level && /^- /.test(line)) n++;
  }
  return n;
}

/**
 * @param {{id:number, in_reply_to_id?:number, user:{login:string}, body:string}[]} comments
 * @param {string} author логін автора PR
 */
export function tallyInline(comments, author) {
  const out = {};
  const roots = comments.filter(
    (c) => !c.in_reply_to_id && REVIEWERS[c.user.login],
  );
  for (const root of roots) {
    const who = REVIEWERS[root.user.login];
    // Остання явна відповідь («Виправлено»/«Відхилено») перемагає раннє
    // обговорення; без явної береться перша відповідь автора.
    const replies = comments.filter(
      (c) => c.in_reply_to_id === root.id && c.user.login === author,
    );
    const explicit = replies
      .map((c) => classifyReply(c.body))
      .filter((v) => v === "fixed" || v === "rejected");
    const verdict = explicit.at(-1) ?? classifyReply(replies[0]?.body);
    out[who] ??= { fixed: 0, rejected: 0, discussed: 0, none: 0 };
    out[who][verdict]++;
  }
  return out;
}

function gh(path) {
  return JSON.parse(
    execFileSync("gh", ["api", path], {
      encoding: "utf-8",
      maxBuffer: 64 << 20,
    }),
  );
}

/** Усі сторінки списку, по 100 записів, щонайбільше 30 сторінок. */
function ghAll(path) {
  const out = [];
  for (let page = 1; page <= 30; page++) {
    const batch = gh(
      `${path}${path.includes("?") ? "&" : "?"}per_page=100&page=${page}`,
    );
    out.push(...batch);
    if (batch.length < 100) break;
  }
  return out;
}

function main(argv) {
  const repo = process.env.GITHUB_REPOSITORY ?? "SkOrDs-02/sergeant";
  const i = argv.indexOf("--since");
  const since = i >= 0 ? argv[i + 1] : "2026-12-14";
  const total = {};
  let summaryN = 0;
  let prs = 0;
  for (let page = 1; page <= 30; page++) {
    const batch = gh(
      `repos/${repo}/pulls?state=closed&sort=updated&direction=desc&per_page=100&page=${page}`,
    );
    const merged = batch.filter((p) => p.merged_at && p.merged_at >= since);
    for (const pr of merged) {
      prs++;
      const inline = ghAll(`repos/${repo}/pulls/${pr.number}/comments`);
      for (const [who, t] of Object.entries(
        tallyInline(inline, pr.user.login),
      )) {
        total[who] ??= { fixed: 0, rejected: 0, discussed: 0, none: 0 };
        for (const k of Object.keys(t)) total[who][k] += t[k];
      }
      const issue = ghAll(`repos/${repo}/issues/${pr.number}/comments`);
      const first = issue.find((c) => c.body?.startsWith(CLAUDE_MARKER));
      summaryN += summaryFindings(first?.body);
    }
    if (batch.length < 100 || batch.every((p) => p.updated_at < since)) break;
  }
  const rows = Object.entries(total).map(([who, t]) => {
    const n = t.fixed + t.rejected + t.discussed + t.none;
    const pct = n ? Math.round((t.fixed / n) * 100) : 0;
    return `| ${who} | ${n} | ${t.fixed} | ${t.rejected} | ${t.discussed} | ${t.none} | ${pct}% |`;
  });
  process.stdout.write(
    [
      `PR, змерджені з ${since}: ${prs}. Пунктів у першому підсумку Claude: ${summaryN}.`,
      "",
      "| Рецензент | Рядкових знахідок | Виправлено | Відхилено | Обговорено | Без реакції | Прийнято |",
      "| --- | --- | --- | --- | --- | --- | --- |",
      ...rows,
      "",
    ].join("\n"),
  );
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exit(main(process.argv.slice(2)));
}
