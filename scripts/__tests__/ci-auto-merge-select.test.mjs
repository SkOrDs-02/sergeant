// scripts/__tests__/ci-auto-merge-select.test.mjs
//
// Які PR бере auto-merge.yml (REVIEW.md § 10): з гілок `claude/` і `codex/`
// цього ж репо, не draft і лише в `main`. База важлива: Codex складає PR
// стосом, і без неї автомерж злив би PR у чужу робочу гілку.
//
// І які міграції з DROP він тримає для власника: усі, крім `*.down.sql` і
// тестів, бо прод їх не виконує.
//
// Фільтри беруться з воркфлоу і виконуються справжніми jq та awk.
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

function heldByDrop(files) {
  const jqMatch = workflow.match(
    /files=\$\(gh api "[^"]*" --paginate --jq '([^']*)'\)/,
  );
  assert.ok(jqMatch, "фільтр файлів PR існує");
  const awkMatch = workflow.match(/if awk -F'\\t' '([^']*migrations[^']*)'/);
  assert.ok(awkMatch, "перевірка міграцій з DROP існує");
  const tsv = execFileSync("jq", ["-r", jqMatch[1]], {
    input: JSON.stringify(
      files.map(([filename, patch]) => ({
        filename,
        patch,
        additions: 1,
        deletions: 0,
      })),
    ),
    encoding: "utf-8",
  });
  const out = execFileSync("awk", ["-F\t", awkMatch[1]], {
    input: tsv,
    encoding: "utf-8",
  });
  return out
    .split("\n")
    .filter(Boolean)
    .map((line) => line.split("\t")[0]);
}

const MIGRATIONS = "apps/server/src/migrations";

test("тримає міграцію, що видаляє дані в проді", { skip }, () => {
  const up = `${MIGRATIONS}/200_drop_old.sql`;
  assert.deepEqual(
    heldByDrop([
      [up, "+DROP TABLE IF EXISTS old;"],
      [`${MIGRATIONS}/200_drop_old.down.sql`, "+CREATE TABLE old ();"],
    ]),
    [up],
  );
  const column = `${MIGRATIONS}/201_x.sql`;
  assert.deepEqual(
    heldByDrop([[column, "+ALTER TABLE a\n+  drop column b;"]]),
    [column],
  );
});

test("не тримає DROP у down.sql і тестах міграцій", { skip }, () => {
  assert.deepEqual(
    heldByDrop([
      [`${MIGRATIONS}/192_notes.sql`, "+CREATE TABLE notes ();"],
      [`${MIGRATIONS}/192_notes.down.sql`, "+DROP TABLE IF EXISTS notes;"],
      [`${MIGRATIONS}/__tests__/192-notes.test.ts`, '+"DROP TABLE notes;"'],
    ]),
    [],
  );
});
