import { spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";

const HOOK = join(
  import.meta.dirname,
  "..",
  "claude-hooks",
  "block-dangerous-git.mjs",
);

function repoOn(branch) {
  const dir = mkdtempSync(join(tmpdir(), "git-guard-"));
  spawnSync("git", ["-C", dir, "init", "-q", "-b", branch]);
  return dir;
}

function run(command, cwd = repoOn("feature"), env = {}) {
  return spawnSync("node", [HOOK], {
    input: JSON.stringify({ tool_name: "Bash", tool_input: { command }, cwd }),
    encoding: "utf8",
    env: { ...process.env, SERGEANT_HOOK_OVERRIDE: "", ...env },
  }).status;
}

test("blocks hook bypass", () => {
  assert.equal(run('git commit --no-verify -m "x"'), 2);
  assert.equal(run('git commit -nm "x"'), 2);
  assert.equal(run("git add -A && git commit -n -m x"), 2);
  assert.equal(run("git push --no-verify origin feat"), 2);
  assert.equal(run("git -C D:/Sergeant commit --no-verify"), 2);
});

test("blocks force push to main", () => {
  assert.equal(run("git push --force origin main"), 2);
  assert.equal(run("git push -f origin HEAD:main"), 2);
  assert.equal(run("git push --force-with-lease origin master"), 2);
  assert.equal(run("git push origin +main"), 2);
  assert.equal(run("git push -f", repoOn("main")), 2);
});

test("allows normal git", () => {
  assert.equal(run('git commit -m "fix: no-verify docs"'), 0);
  assert.equal(run("git push origin main"), 0);
  assert.equal(run("git push --force-with-lease origin claude/x"), 0);
  assert.equal(run("git push -f", repoOn("claude/x")), 0);
  assert.equal(run("git log -n 5"), 0);
  assert.equal(run("pnpm test"), 0);
});

test("override lets the owner through", () => {
  assert.equal(
    run("git push --force origin main", undefined, {
      SERGEANT_HOOK_OVERRIDE: "1",
    }),
    0,
  );
});
