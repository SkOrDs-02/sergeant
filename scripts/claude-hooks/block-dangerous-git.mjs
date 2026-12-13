#!/usr/bin/env node
/**
 * @scaffolded
 * @owner @Skords-01
 * @nextStep Add `scripts/claude-hooks/*.mjs` to knip's `entry` globs so the
 *           settings.json-invoked hooks count as real entry points, then
 *           delete this tag. See AGENTS.md → Hard Rule #10.
 *
 * Invoked as a subprocess by `.claude/settings.json` and `.codex/hooks.json`
 * (PreToolUse on Bash), never imported. Do NOT delete as dead code.
 */
// PreToolUse hook: зупиняє git-команди, які порушують Hard Rule #6 (force push
// у main/master) і #7 (обхід Husky через --no-verify). Хук Husky на стороні
// git ловить це надто пізно або не ловить зовсім: --no-verify його вимикає.
// Exit 2 + stderr блокує виклик і показує причину агенту.

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const PROTECTED_BRANCH = /^(\+)?(refs\/heads\/)?(main|master)$/;

function tokenize(cmd) {
  return (
    cmd
      .match(/"[^"]*"|'[^']*'|\S+/g)
      ?.map((t) => t.replace(/^["']|["']$/g, "")) ?? []
  );
}

function currentBranch(cwd) {
  try {
    return execFileSync("git", ["-C", cwd, "symbolic-ref", "--short", "HEAD"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "";
  }
}

function findViolation(command, cwd = process.cwd()) {
  for (const segment of command.split(/&&|\|\||;|\|/)) {
    const t = tokenize(segment);
    const g = t.indexOf("git");
    if (g === -1) continue;
    let i = g + 1;
    while (i < t.length && t[i].startsWith("-"))
      i += t[i] === "-C" || t[i] === "-c" ? 2 : 1;
    const sub = t[i];
    const args = t.slice(i + 1);
    const flags = args.filter((a) => a.startsWith("-"));

    if (
      (sub === "commit" || sub === "push" || sub === "merge") &&
      flags.includes("--no-verify")
    ) {
      return `git ${sub} --no-verify обходить Husky-хуки (Hard Rule #7). Виправ причину, а не хук.`;
    }
    if (
      sub === "commit" &&
      flags.some((f) => /^-[a-zA-Z]*n[a-zA-Z]*$/.test(f))
    ) {
      return "git commit -n обходить Husky-хуки (Hard Rule #7). Виправ причину, а не хук.";
    }
    if (sub === "push") {
      const force = flags.some(
        (f) =>
          f === "--force" ||
          f.startsWith("--force-with-lease") ||
          /^-[a-zA-Z]*f[a-zA-Z]*$/.test(f),
      );
      const refs = args.filter((a) => !a.startsWith("-")).slice(1);
      const targets = refs.map((r) => r.split(":").pop());
      const plusMain = targets.some(
        (r) => r.startsWith("+") && PROTECTED_BRANCH.test(r),
      );
      const toMain = targets.some((r) => PROTECTED_BRANCH.test(r));
      const implicitMain =
        refs.length === 0 && PROTECTED_BRANCH.test(currentBranch(cwd));
      if (plusMain || (force && (toMain || implicitMain))) {
        return "Force push у main/master заборонений (Hard Rule #6).";
      }
    }
  }
  return null;
}

let payload;
try {
  payload = JSON.parse(readFileSync(0, "utf8"));
} catch {
  process.exit(0);
}
const command = payload?.tool_input?.command;
const reason =
  typeof command === "string"
    ? findViolation(command, payload?.cwd || process.cwd())
    : null;
if (!reason) process.exit(0);
process.stderr.write(
  `BLOCKED: ${reason}\nЯкщо власник явно дозволив це в цьому ході, задай SERGEANT_HOOK_OVERRIDE=1.\n`,
);
if (process.env.SERGEANT_HOOK_OVERRIDE === "1") {
  process.stderr.write("Override active, allowing.\n");
  process.exit(0);
}
process.exit(2);
