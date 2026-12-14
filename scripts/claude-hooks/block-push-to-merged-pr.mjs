#!/usr/bin/env node
/**
 * Invoked as a subprocess by `.claude/settings.json` and `.codex/hooks.json`
 * (PreToolUse on Bash), never imported except by its test. Do NOT delete as
 * dead code.
 */
// PreToolUse hook: зупиняє `git push` у гілку, чий PR уже змерджено.
//
// Пастка з AGENTS.md § «Де живе код»: власник мерджить швидко, і коміт,
// дописаний у гілку після мержу, доїжджає в гілку, але не в `main`, а
// `git push` при цьому каже `ok`. Механічна перевірка жила в хуку Husky і
// читала Bitbucket API; її зняли разом із переїздом на GitHub, тож пастка
// лишилась без гейта.
//
// Блокує, лише коли локальний HEAD містить голову змердженого PR (тобто
// гілка продовжує вже змерджену роботу) і відкритого PR для неї немає.
// Перезапуск гілки від свіжого `main` під тим самим імʼям проходить: у ньому
// старої голови немає. Будь-яка помилка (немає `gh`, мережі, remote не
// GitHub) пропускає push: хук не має ламати роботу офлайн.

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const MAIN = /^(main|master)$/;

function tokenize(cmd) {
  return (
    cmd
      .match(/"[^"]*"|'[^']*'|\S+/g)
      ?.map((t) => t.replace(/^["']|["']$/g, "")) ?? []
  );
}

/** Гілки, у які пушить команда; `null` означає поточну гілку. */
export function pushTargets(command) {
  const out = [];
  for (const segment of command.split(/&&|\|\||;|\|/)) {
    const t = tokenize(segment);
    const g = t.indexOf("git");
    if (g === -1) continue;
    let i = g + 1;
    while (i < t.length && t[i].startsWith("-"))
      i += t[i] === "-C" || t[i] === "-c" ? 2 : 1;
    if (t[i] !== "push") continue;
    // Видалення віддаленої гілки після мержу - легальне прибирання.
    if (t.slice(i + 1).some((a) => a === "--delete" || a === "-d")) continue;
    const refs = t
      .slice(i + 1)
      .filter((a) => !a.startsWith("-"))
      .slice(1);
    if (refs.length === 0) out.push(null);
    for (const r of refs) {
      const dst = r
        .split(":")
        .pop()
        .replace(/^\+/, "")
        .replace(/^refs\/heads\//, "");
      out.push(dst === "HEAD" ? null : dst);
    }
  }
  return out;
}

/**
 * @param {{number:number, state:string, merged_at:string|null, head:{sha:string}}[]} prs
 * @param {(sha:string)=>boolean} headContains
 * @returns {{number:number, merged_at:string}|null} змерджений PR, що блокує push
 */
export function blockingPr(prs, headContains) {
  if (prs.some((p) => p.state === "open")) return null;
  const merged = prs
    .filter((p) => p.merged_at)
    .sort((a, b) => b.merged_at.localeCompare(a.merged_at));
  return merged.find((p) => headContains(p.head.sha)) ?? null;
}

function sh(cmd, args, cwd) {
  return execFileSync(cmd, args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    timeout: 8000,
  }).trim();
}

function check(command, cwd) {
  const targets = pushTargets(command);
  if (targets.length === 0) return null;
  const slug = /github\.com[/:]([^/]+)\/([^/]+?)(\.git)?$/.exec(
    sh("git", ["remote", "get-url", "origin"], cwd),
  );
  if (!slug) return null;
  const [, owner, repo] = slug;
  for (const target of targets) {
    const branch =
      target ?? sh("git", ["symbolic-ref", "--short", "HEAD"], cwd);
    if (!branch || MAIN.test(branch)) continue;
    const prs = JSON.parse(
      sh(
        "gh",
        [
          "api",
          `repos/${owner}/${repo}/pulls?state=all&head=${owner}:${branch}&per_page=20`,
        ],
        cwd,
      ),
    );
    const pr = blockingPr(prs, (sha) => {
      try {
        sh("git", ["merge-base", "--is-ancestor", sha, "HEAD"], cwd);
        return true;
      } catch {
        return false;
      }
    });
    if (pr) {
      return (
        `PR #${pr.number} для гілки ${branch} уже змерджено (${pr.merged_at}). ` +
        "Новий коміт доїде в гілку, але не в main. Перезапусти гілку від свіжого " +
        `origin/main (git checkout -B ${branch} origin/main, cherry-pick своїх комітів) ` +
        "і відкрий новий PR."
      );
    }
  }
  return null;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let reason = null;
  try {
    const payload = JSON.parse(readFileSync(0, "utf8"));
    const command = payload?.tool_input?.command;
    if (typeof command === "string" && /\bgit\b[^|;&]*\bpush\b/.test(command)) {
      reason = check(command, payload?.cwd || process.cwd());
    }
  } catch {
    reason = null;
  }
  if (!reason) process.exit(0);
  process.stderr.write(
    `BLOCKED: ${reason}\nЯкщо власник явно дозволив це в цьому ході, задай SERGEANT_HOOK_OVERRIDE=1.\n`,
  );
  if (process.env.SERGEANT_HOOK_OVERRIDE === "1") {
    process.stderr.write("Override active, allowing.\n");
    process.exit(0);
  }
  process.exit(2);
}
