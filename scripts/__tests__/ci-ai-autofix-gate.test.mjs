// scripts/__tests__/ci-ai-autofix-gate.test.mjs
//
// Тести для петлі «автофікс → ревю → автофікс» (REVIEW.md § 8).
//
// Що тут стережеться і чому:
//
//   1. Коміт автофіксу пушить застосунок Claude, тож наступні прогони мають
//      actor `claude[bot]`. Без `allowed_bots` action відмовляв йому, статус
//      `AI review verdict` ставав error, і PR не мерджився. Пускаємо лише
//      цього бота, не `*`: репо публічне.
//   2. Відколи бот проходить ревю, від нескінченного циклу захищає лише ліміт
//      раундів у кроці Gate: третій раунд ще йде, четвертий уже ні.
//
// Скрипт Gate береться з воркфлоу і виконується як є, замість `gh` заглушка.
//
// Run with:  node --test scripts/__tests__/ci-ai-autofix-gate.test.mjs

import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const workflow = (name) =>
  readFileSync(
    resolve(__dirname, "..", "..", ".github", "workflows", name),
    "utf-8",
  );
const AUTOFIX = workflow("ai-autofix.yml");

const SHA = "a".repeat(40);
const BRANCH = "claude/some-topic";

function gateScript() {
  const from = AUTOFIX.indexOf("\n      - name: Gate\n");
  assert.notEqual(from, -1, "крок Gate існує");
  const marker = "\n        run: |\n";
  const start = AUTOFIX.indexOf(marker, from) + marker.length;
  const script = [];
  for (const line of AUTOFIX.slice(start).split("\n")) {
    if (line !== "" && !line.startsWith("          ")) break;
    script.push(line.slice(10));
  }
  return script.join("\n");
}

/** Gate з `previousRounds` коментарями автофіксу в PR #7. */
function runGate({ mode, previousRounds }) {
  const dir = mkdtempSync(join(tmpdir(), "ai-autofix-gate-"));
  try {
    const maxRounds = AUTOFIX.match(/\n {6}MAX_ROUNDS: "(\d+)"\n/)?.[1];
    assert.ok(maxRounds, "MAX_ROUNDS задано");
    const json = (name, value) =>
      writeFileSync(join(dir, name), JSON.stringify(value));
    json("pulls.json", [
      {
        number: 7,
        head: { ref: BRANCH, sha: SHA, repo: { full_name: "o/r" } },
        labels: [],
      },
    ]);
    json("statuses.json", [{ context: "AI review verdict", state: "failure" }]);
    // Перша сторінка заповнена чужими коментарями, раунди аж на другій.
    json(
      "comments.json",
      Array.from({ length: 100 }, (_, i) => ({
        id: i,
        user: { type: "User" },
        body: "коментар",
      })),
    );
    json(
      "comments-2.json",
      Array.from({ length: previousRounds }, (_, i) => ({
        id: 100 + i,
        user: { type: "Bot" },
        body: `<!-- sergeant-ai-autofix sha=${String(i).repeat(40)} -->\n`,
      })),
    );
    writeFileSync(
      join(dir, "gh"),
      `#!/usr/bin/env bash
case "$2" in
  */labels) echo "$*" >> "${dir}/labels.log"; exit 0 ;;
  */pulls\\?*) src=pulls ;;
  */statuses) src=statuses ;;
  */comments\\?*) src=comments ;;
  *) echo "неочікуваний виклик: $*" >&2; exit 1 ;;
esac
files=("${dir}/$src.json")
if [ "$3" = "--paginate" ]; then
  [ -f "${dir}/$src-2.json" ] && files+=("${dir}/$src-2.json")
  shift
fi
[ "$3" = "--jq" ] || exit 1
jq -r "$4" "\${files[@]}"
`,
    );
    chmodSync(join(dir, "gh"), 0o755);
    execFileSync("bash", ["-e", "-c", gateScript()], {
      env: {
        PATH: `${dir}:${process.env.PATH}`,
        GITHUB_OUTPUT: join(dir, "output"),
        GITHUB_REPOSITORY: "o/r",
        HAS_TOKEN: "true",
        MODE: mode,
        EVENT_BRANCH: BRANCH,
        EVENT_SHA: SHA,
        MAX_ROUNDS: maxRounds,
      },
      encoding: "utf-8",
    });
    return {
      output: readFileSync(join(dir, "output"), "utf-8"),
      labels: existsSync(join(dir, "labels.log"))
        ? readFileSync(join(dir, "labels.log"), "utf-8")
        : "",
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("ревю й автофікс пускають з ботів лише claude[bot]", () => {
  for (const name of ["ai-review.yml", "ai-autofix.yml"]) {
    const text = workflow(name);
    const actions = text.match(/uses: anthropics\/claude-code-action@/g) ?? [];
    const allowed = [...text.matchAll(/\n {10}allowed_bots: (.*)\n/g)].map(
      (match) => match[1],
    );
    assert.ok(actions.length > 0, `${name} викликає action`);
    assert.deepEqual(
      allowed,
      actions.map(() => '"claude[bot]"'),
      `${name}: кожен виклик action з тим самим списком`,
    );
  }
});

for (const mode of ["review", "ci"]) {
  test(`${mode}: третій раунд автофіксу ще йде`, () => {
    const { output, labels } = runGate({ mode, previousRounds: 2 });
    assert.match(output, /^round=3$/m);
    assert.match(output, /^run=true$/m);
    assert.equal(labels, "");
  });

  test(`${mode}: після трьох раундів петля стає і PR отримує needs-owner`, () => {
    const { output, labels } = runGate({ mode, previousRounds: 3 });
    assert.equal(output, "run=false\n");
    assert.match(labels, /issues\/7\/labels .*needs-owner/);
  });
}
