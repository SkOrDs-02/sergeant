#!/usr/bin/env node
/**
 * Invoked as a subprocess by `.claude/settings.json` and `.codex/hooks.json`
 * (PreToolUse on Bash) and by `.husky/pre-push` with `--pre-push`, never
 * imported except by its test. Do NOT delete as
 * dead code.
 */
// PreToolUse hook: зупиняє `git push` у гілку, чий PR уже змерджено.
//
// Пастка з AGENTS.md § «Commit and PR conventions»: власник мерджить швидко, і коміт,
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
//
// Режим `--pre-push` (з `.husky/pre-push`) потрібен там, де хуків харнеса немає:
// треди Claude Projects не виконують `.claude/settings.json`.

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const MAIN = /^(main|master)$/;

function tokenize(cmd) {
  return (
    cmd
      .match(/"[^"]*"|'[^']*'|\S+/g)
      ?.map((t) => t.replace(/^["']|["']$/g, "")) ?? []
  );
}

/**
 * Що пушить команда: `{ branch, src, dir }` на кожен refspec. `branch` = `null`
 * означає поточну гілку, `src` - локальний ref, який іде в push (`HEAD`, якщо
 * джерело не назване), `dir` - тека з `git -C` або `null`.
 */
export function pushTargets(command) {
  const out = [];
  for (const segment of command.split(/&&|\|\||;|\|/)) {
    const t = tokenize(segment);
    const g = t.indexOf("git");
    if (g === -1) continue;
    let i = g + 1;
    let dir = null;
    while (i < t.length && t[i].startsWith("-")) {
      // Кілька `-C` застосовуються послідовно, як у самого git.
      if (t[i] === "-C" && t[i + 1])
        dir = dir && !isAbsolute(t[i + 1]) ? join(dir, t[i + 1]) : t[i + 1];
      i += t[i] === "-C" || t[i] === "-c" ? 2 : 1;
    }
    if (t[i] !== "push") continue;
    // Видалення віддаленої гілки після мержу - легальне прибирання.
    if (t.slice(i + 1).some((a) => a === "--delete" || a === "-d")) continue;
    const refs = t
      .slice(i + 1)
      .filter((a) => !a.startsWith("-"))
      .slice(1);
    if (refs.length === 0) out.push({ branch: null, src: "HEAD", dir });
    for (const r of refs) {
      const spec = r.replace(/^\+/, "");
      // `:branch` з порожнім джерелом теж видаляє віддалену гілку.
      if (spec.startsWith(":")) continue;
      const [rawSrc, rawDst = rawSrc] = spec.split(":");
      const src = rawSrc.replace(/^refs\/heads\//, "");
      const dst = rawDst.replace(/^refs\/heads\//, "");
      out.push({
        branch: dst === "HEAD" ? null : dst,
        src: src || "HEAD",
        dir,
      });
    }
  }
  return out;
}

/**
 * Цілі з stdin git-хука `pre-push`: рядки
 * `<local ref> <local sha> <remote ref> <remote sha>`. Теги й видалення
 * (нульовий local sha) пропускаємо.
 */
export function prePushTargets(stdin) {
  return stdin
    .split("\n")
    .map((line) => line.trim().split(/\s+/))
    .filter(
      ([, sha, ref]) =>
        sha && !/^0+$/.test(sha) && ref?.startsWith("refs/heads/"),
    )
    .map(([, sha, ref]) => ({
      branch: ref.slice("refs/heads/".length),
      src: sha,
      dir: null,
    }));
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

function check(targets, cwd, remoteUrl = null) {
  for (const target of targets) {
    const dir = target.dir ? resolve(cwd, target.dir) : cwd;
    const slug = /github\.com[/:]([^/]+)\/([^/]+?)(\.git)?$/.exec(
      remoteUrl ?? sh("git", ["remote", "get-url", "origin"], dir),
    );
    if (!slug) continue;
    const [, owner, repo] = slug;
    const branch =
      target.branch ?? sh("git", ["symbolic-ref", "--short", "HEAD"], dir);
    if (!branch || MAIN.test(branch)) continue;
    const prs = JSON.parse(
      sh(
        "gh",
        [
          "api",
          `repos/${owner}/${repo}/pulls?state=all&head=${owner}:${branch}&per_page=20`,
        ],
        dir,
      ),
    );
    const pr = blockingPr(prs, (sha) => {
      try {
        sh("git", ["merge-base", "--is-ancestor", sha, target.src], dir);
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
    const stdin = readFileSync(0, "utf8");
    if (process.argv[2] === "--pre-push") {
      reason = check(prePushTargets(stdin), process.cwd(), process.argv[3]);
    } else {
      const payload = JSON.parse(stdin);
      const command = payload?.tool_input?.command;
      if (
        typeof command === "string" &&
        /\bgit\b[^|;&]*\bpush\b/.test(command)
      ) {
        reason = check(pushTargets(command), payload?.cwd || process.cwd());
      }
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
