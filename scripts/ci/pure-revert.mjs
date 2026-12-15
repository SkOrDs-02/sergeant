#!/usr/bin/env node
// Owner: @klas149. Чи є голова PR чистим відкатом змердженого коміту
// (REVIEW.md § 11).
//
// Навіщо: відкати auto-merge.yml мерджить без AI-ревю, смуги й ліміту
// розміру. До 2026-12-15 відкатом вважався будь-який PR з гілки
// `claude/revert-*` з міткою `revert-pr`, тож довільний діф під цією назвою
// (або коміт, дописаний у гілку справжнього відкату) пройшов би в `main` за
// самими лише зеленими чеками. Тепер швидкий шлях відкритий тільки тому, що
// будує rollback.yml: один коміт поверх `main`, дерево якого дорівнює
// `git revert` мерж-коміту від того самого батька.
//
// Дерево рахує `git merge-tree` (база: мерж-коміт, наш бік: батько голови,
// їхній: батько мерж-коміту), тож робочий каталог і індекс не чіпаються.
//
// Виклик: node scripts/ci/pure-revert.mjs --head <sha> --merge <sha>
//           [--main origin/main] [--cwd <репо>]
// Код виходу: 0 чистий відкат, 1 ні (причина в stdout), 2 перевірити не
// вдалося (немає коміту в клоні, збій git).

import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

function git(cwd, args) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function ok(cwd, args) {
  try {
    git(cwd, args);
    return true;
  } catch {
    return false;
  }
}

/**
 * @param {{ cwd: string, head: string, merge: string, main?: string }} input
 * @returns {{ status: "pure" | "not-pure" | "unknown", reason: string }}
 */
export function checkPureRevert({ cwd, head, merge, main = "origin/main" }) {
  const unknown = (reason) => ({ status: "unknown", reason });
  const notPure = (reason) => ({ status: "not-pure", reason });

  for (const [name, rev] of [
    ["голови PR", head],
    ["мерж-коміту", merge],
    ["main", main],
  ]) {
    if (!ok(cwd, ["cat-file", "-e", `${rev}^{commit}`]))
      return unknown(`у клоні немає ${name} (${rev})`);
  }

  if (!ok(cwd, ["merge-base", "--is-ancestor", merge, main]))
    return notPure("коміт, який відкочують, не в main");

  let parents;
  let headTree;
  try {
    parents = git(cwd, ["rev-list", "--parents", "-n", "1", head])
      .split(" ")
      .slice(1);
    headTree = git(cwd, ["rev-parse", `${head}^{tree}`]);
  } catch (error) {
    return unknown(`git: ${String(error?.message ?? error).split("\n")[0]}`);
  }
  if (parents.length !== 1)
    return notPure("голова PR не є одним звичайним комітом");
  const parent = parents[0];

  if (!ok(cwd, ["merge-base", "--is-ancestor", parent, main]))
    return notPure("у PR більше одного коміту поверх main");
  if (!ok(cwd, ["merge-base", "--is-ancestor", merge, parent]))
    return notPure("гілку відведено від main, де цієї зміни ще не було");

  let expectedTree;
  try {
    expectedTree = git(cwd, [
      "merge-tree",
      "--write-tree",
      `--merge-base=${merge}`,
      parent,
      `${merge}^1`,
    ]).split("\n")[0];
  } catch (error) {
    // Код 1: конфлікт злиття. Інший код: збій самого git.
    if (error?.status === 1)
      return notPure("revert цього коміту від батька голови конфліктує");
    return unknown(`git: ${String(error?.message ?? error).split("\n")[0]}`);
  }

  if (expectedTree !== headTree)
    return notPure("діф PR відрізняється від revert-а змердженого коміту");
  return { status: "pure", reason: "діф дорівнює revert-у змердженого коміту" };
}

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : undefined;
}

function main() {
  const head = arg("head");
  const merge = arg("merge");
  if (!head || !merge) {
    process.stdout.write("потрібні --head <sha> і --merge <sha>\n");
    process.exit(2);
  }
  const result = checkPureRevert({
    cwd: arg("cwd") ?? process.cwd(),
    head,
    merge,
    main: arg("main") ?? "origin/main",
  });
  process.stdout.write(result.reason + "\n");
  process.exit(
    result.status === "pure" ? 0 : result.status === "not-pure" ? 1 : 2,
  );
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
