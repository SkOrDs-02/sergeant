#!/usr/bin/env node
// scripts/migration-collision-watch.mjs
//
// Попереджає відкриті PR, чий номер міграції вже зайнятий у `main` або
// іншим відкритим PR. Пише коментар у PR (один на номер), не валить нічого.
//
// Навіщо. `migration-lint` перевіряє PR проти `main` на момент свого
// прогону. Два PR, відкриті паралельно, бачать однаковий максимум і беруть
// однаковий номер; кожен окремо зелений. Так сталось двічі: 091 (2026-07-31,
// #540 і #541) і 186 (2026-12-14, #1808 і #1810, фікс #1817). Перейменувати
// міграцію після накату на прод не можна (раннер веде реєстр за іменем
// файлу), тож ловити треба ДО мержу. Merge queue тут недоступна: репо
// належить користувачу, а не організації.
//
// Тригери (migration-collision-watch.yml): push у `main` і PR, що чіпають
// теку міграцій. Коментар будить сесію Claude, підписану на активність PR.
//
// Usage: GH_TOKEN=... GITHUB_REPOSITORY=owner/repo node scripts/migration-collision-watch.mjs [--dry-run]

import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const MIGRATIONS_DIR = "apps/server/src/migrations";
const UP_RE = /^apps\/server\/src\/migrations\/(\d{3})_[^/]+(?<!\.down)\.sql$/;
const MARKER = "<!-- migration-collision-watch";

/** Номери up-міграцій із переліку шляхів. */
export function migrationNumbers(paths) {
  const out = new Set();
  for (const p of paths) {
    const m = UP_RE.exec(p);
    if (m) out.add(m[1]);
  }
  return [...out].sort();
}

/**
 * @param {string[]} mainNumbers номери на `main`
 * @param {{number:number, added:string[]}[]} prs відкриті PR і номери, які вони додають
 * @returns {{pr:number, num:string, reason:"main"|"pr", other?:number}[]}
 */
export function findCollisions(mainNumbers, prs) {
  const onMain = new Set(mainNumbers);
  const out = [];
  for (const pr of prs) {
    for (const num of pr.added) {
      if (onMain.has(num)) {
        out.push({ pr: pr.number, num, reason: "main" });
        continue;
      }
      for (const other of prs) {
        if (other.number !== pr.number && other.added.includes(num)) {
          out.push({ pr: pr.number, num, reason: "pr", other: other.number });
        }
      }
    }
  }
  return out;
}

export function nextFree(mainNumbers, prs) {
  const all = [...mainNumbers, ...prs.flatMap((p) => p.added)].map(Number);
  return String(Math.max(0, ...all) + 1).padStart(3, "0");
}

export function commentBody(c, free) {
  const where =
    c.reason === "main"
      ? "уже є в `main`"
      : `також додає відкритий PR #${c.other}`;
  return [
    `${MARKER}:${c.num}:${c.reason}:${c.other ?? ""} -->`,
    `**Колізія номера міграції ${c.num}.** Міграція з цим номером ${where}.`,
    "",
    `Після мержу обох \`migration-lint\` на \`main\` почервоніє, а перейменувати міграцію, яку вже накотили на прод, не можна. Онови гілку з \`main\` і перейменуй свою міграцію (up і down) на вільний номер, зараз це \`${free}\`.`,
    "",
    "_Автоматичне попередження, `scripts/migration-collision-watch.mjs`._",
  ].join("\n");
}

function gh(args) {
  return execFileSync("gh", args, { encoding: "utf-8" });
}

/** Усі сторінки списку з GitHub REST, по 100 записів, щонайбільше 30 сторінок. */
function pages(urlFor) {
  const out = [];
  for (let page = 1; page <= 30; page++) {
    const batch = JSON.parse(gh(["api", urlFor(page)]));
    out.push(...batch);
    if (batch.length < 100) break;
  }
  return out;
}

function main(argv) {
  const dry = argv.includes("--dry-run");
  const repo = process.env.GITHUB_REPOSITORY;
  if (!repo) {
    process.stderr.write("GITHUB_REPOSITORY не задано.\n");
    return 2;
  }
  // Стан `main` з робочої теки: воркфлоу робить checkout `main`.
  const mainNumbers = migrationNumbers(
    readdirSync(MIGRATIONS_DIR).map((f) => `${MIGRATIONS_DIR}/${f}`),
  );
  const open = pages(
    (page) => `repos/${repo}/pulls?state=open&per_page=100&page=${page}`,
  );
  const prs = [];
  for (const pr of open) {
    // GitHub віддає до 3000 файлів PR, по 100 на сторінку.
    const files = pages(
      (page) =>
        `repos/${repo}/pulls/${pr.number}/files?per_page=100&page=${page}`,
    );
    const added = migrationNumbers(
      files
        .filter((f) => f.status === "added" || f.status === "renamed")
        .map((f) => f.filename),
    );
    if (added.length) prs.push({ number: pr.number, added });
  }
  const collisions = findCollisions(mainNumbers, prs);
  const free = nextFree(mainNumbers, prs);
  process.stdout.write(
    `main: до ${mainNumbers.at(-1)}; PR з міграціями: ${prs.map((p) => `#${p.number}(${p.added})`).join(", ") || "немає"}; колізій: ${collisions.length}\n`,
  );
  let failed = 0;
  for (const c of collisions) {
    const body = commentBody(c, free);
    const key = body.split("\n")[0];
    const existing = pages(
      (page) =>
        `repos/${repo}/issues/${c.pr}/comments?per_page=100&page=${page}`,
    );
    if (existing.some((x) => x.body?.startsWith(key))) continue;
    process.stdout.write(`#${c.pr}: ${c.num} (${c.reason})\n`);
    if (dry) continue;
    try {
      gh([
        "api",
        "-X",
        "POST",
        `repos/${repo}/issues/${c.pr}/comments`,
        "-f",
        `body=${body}`,
      ]);
    } catch (err) {
      failed++;
      process.stderr.write(
        `Не вдалось прокоментувати #${c.pr}: ${err.message}\n`,
      );
    }
  }
  return failed ? 1 : 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exit(main(process.argv.slice(2)));
}
