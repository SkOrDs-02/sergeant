// scripts/__tests__/ci-auto-merge-select.test.mjs
//
// Які PR бере auto-merge.yml (REVIEW.md § 10): з гілок `claude/` і `codex/`
// цього ж репо, не draft і лише в `main`. База важлива: Codex складає PR
// стосом, і без неї автомерж злив би PR у чужу робочу гілку.
//
// Фільтр береться з воркфлоу і виконується справжнім jq.
//
// Run with:  node --test scripts/__tests__/ci-auto-merge-select.test.mjs

import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const workflow = readFileSync(
  resolve(root, ".github/workflows/auto-merge.yml"),
  "utf-8",
);
const REPO = "owner/repo";
// У CI jq має бути завжди, тож там його відсутність валить тест.
const skip =
  !process.env.CI && spawnSync("jq", ["--version"]).error
    ? "немає jq у PATH; постав jq, щоб перевірити фільтр автомержу локально"
    : false;

const pr = (number, ref, extra = {}) => ({
  number,
  draft: extra.draft ?? false,
  head: { ref, repo: { full_name: extra.repo ?? REPO } },
  base: { ref: extra.base ?? "main" },
});

function selected(prs) {
  const match = workflow.match(
    /prs=\$\(gh api "[^"]*" --jq \\\n\s*"((?:\\.|[^"\\])*)"\)/,
  );
  assert.ok(match, "фільтр вибору PR існує");
  const filter = match[1].replaceAll('\\"', '"').replaceAll("${repo}", REPO);
  const out = execFileSync("jq", ["-c", `${filter} | map(.number)`], {
    input: JSON.stringify(prs),
    encoding: "utf-8",
  });
  return JSON.parse(out);
}

test(
  "бере готові PR з гілок claude/ і codex/, відкати першими",
  { skip },
  () => {
    assert.deepEqual(
      selected([
        pr(1, "codex/fix"),
        pr(2, "claude/fix"),
        pr(3, "claude/revert-9"),
      ]),
      [3, 1, 2],
    );
  },
);

test("не бере draft, форки, інші гілки і PR не в main", { skip }, () => {
  assert.deepEqual(
    selected([
      pr(1, "codex/fix", { draft: true }),
      pr(2, "codex/fix", { repo: "fork/repo" }),
      pr(3, "chore/fix"),
      pr(4, "my-codex/fix"),
      pr(5, "codex/top", { base: "codex/bottom" }),
    ]),
    [],
  );
});
