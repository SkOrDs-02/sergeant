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
//   3. Агент може перевірити свій фікс: перелік дозволених команд має всі
//      форми, на яких він спотикався (PR #2227, #2255, #2260), і не має
//      відкритих шаблонів, що запускають довільну команду.
//   4. У доказах є сама помилка з логу CI, навіть якщо після неї тисячі рядків
//      інших задач (PR #2255, #2272).
//
// Скрипти кроків беруться з воркфлоу і виконуються як є, замість `gh` і `git`
// заглушки.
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
const REPO_ROOT = resolve(__dirname, "..", "..");
const workflow = (name) =>
  readFileSync(join(REPO_ROOT, ".github", "workflows", name), "utf-8");
const AUTOFIX = workflow("ai-autofix.yml");

const SHA = "a".repeat(40);
const BRANCH = "claude/some-topic";

function stepScript(name) {
  const from = AUTOFIX.indexOf(`\n      - name: ${name}\n`);
  assert.notEqual(from, -1, `крок ${name} існує`);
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
    execFileSync("bash", ["-e", "-c", stepScript("Gate")], {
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

function withStub(name, script, run) {
  const dir = mkdtempSync(join(tmpdir(), "ai-autofix-step-"));
  try {
    writeFileSync(join(dir, name), `#!/usr/bin/env bash\n${script}\n`);
    chmodSync(join(dir, name), 0o755);
    return run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Перелік з кроку «List allowed commands». `origin/main` у заглушці це
 * репозиторій, а робоча тека (гілка PR) має власний package.json із
 * `lint:pr-only`, якого в переліку бути не повинно.
 */
function allowedCommands() {
  const stub = `case "$1" in
  ls-tree) cd "${REPO_ROOT}" && ls apps/*/package.json packages/*/package.json ;;
  show) cat "${REPO_ROOT}/\${2#origin/main:}" ;;
  *) exit 1 ;;
esac`;
  return withStub("git", stub, (dir) => {
    const output = join(dir, "output");
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({ scripts: { "lint:pr-only": "x", lint: "node pr.mjs" } }),
    );
    execFileSync("bash", ["-e", "-c", stepScript("List allowed commands")], {
      cwd: dir,
      env: { PATH: `${dir}:${process.env.PATH}`, GITHUB_OUTPUT: output },
      encoding: "utf-8",
    });
    const list = readFileSync(output, "utf-8")
      .trim()
      .replace(/^list=/, "");
    return list.split(",").map((rule) => {
      const command = rule.match(/^Bash\((.+)\)$/)?.[1];
      assert.ok(command, `правило має форму Bash(...): ${rule}`);
      return command;
    });
  });
}

test("агент може запустити перевірки, на яких спотикався", () => {
  const allowed = allowedCommands();
  for (const command of [
    "pnpm --filter @sergeant/web run typecheck",
    "pnpm --filter @sergeant/web typecheck",
    "pnpm --filter @sergeant/web exec vitest:*",
    "pnpm --filter @sergeant/server test:*",
    "pnpm --filter @sergeant/db-schema build",
    "pnpm lint:vi-mock-cap",
    "node scripts/ci/check-vi-mock-cap.mjs --check-only",
    "pnpm docs:gen-inventory",
  ]) {
    assert.ok(allowed.includes(command), `дозволено: ${command}`);
  }
  assert.ok(
    !allowed.some((command) => /pr-only|pr\.mjs/.test(command)),
    "команди беруться з main, не з гілки PR",
  );
  assert.match(
    AUTOFIX,
    /--allowedTools "[^"]*\$\{\{ steps\.tools\.outputs\.list \}\},/,
    "перелік доходить до агента",
  );
});

test("серед дозволених команд немає відкритих шаблонів", () => {
  for (const command of allowedCommands()) {
    if (!command.includes("*")) continue;
    assert.match(
      command,
      /^pnpm --filter [@a-z/-]+ (?:(?:run )?test|exec (?:vitest|jest|tsc|eslint)):\*$/,
    );
  }
});

/** Докази і повний лог з кроку «Collect evidence» для логу з рядків `lines`. */
function collectEvidence(lines) {
  return withStub("gh", 'cat "$(dirname "$0")/raw.txt"', (dir) => {
    const prefix = "check\tFormat, lint\t2026-12-30T00:00:00.0000000Z ";
    writeFileSync(
      join(dir, "raw.txt"),
      lines.map((line) => `${prefix}${line}\n`).join(""),
    );
    const script = stepScript("Collect evidence").replaceAll(
      "/tmp/",
      `${dir}/`,
    );
    execFileSync("bash", ["-e", "-o", "pipefail", "-c", script], {
      env: {
        PATH: `${dir}:${process.env.PATH}`,
        MODE: "ci",
        RUN_ID: "1",
        GITHUB_REPOSITORY: "o/r",
      },
      encoding: "utf-8",
    });
    return {
      evidence: readFileSync(join(dir, "evidence.txt"), "utf-8"),
      log: readFileSync(join(dir, "ci-log.txt"), "utf-8"),
    };
  });
}

const noise = (count) => Array.from({ length: count }, (_, i) => `ok ${i}`);
const EXIT = "##[error]Process completed with exit code 1.";

test("докази мають саму помилку, а не лише хвіст логу", () => {
  const { evidence, log } = collectEvidence([
    "##[error]src/a.ts(1,2): error TS2741: Property is missing",
    ...noise(3000),
    EXIT,
  ]);
  assert.match(evidence, /##\[error\]src\/a\.ts\(1,2\): error TS2741/);
  assert.match(evidence, /exit code 1/);
  assert.ok(evidence.split("\n").length < 300, "без тисяч зелених рядків");
  assert.match(log, /^ok 1500$/m, "повний лог лишається для пошуку");
});

test("докази мають причину, яку крок друкує без позначки помилки", () => {
  // Так виглядає лог Playwright: позначка лише в останньому рядку кроку.
  const { evidence } = collectEvidence([
    ...noise(1000),
    "    Error: expect(locator).toBeVisible() failed",
    ...noise(100),
    EXIT,
    ...noise(1000),
    "src/b.ts(3,4): error TS2307: Cannot find module",
    ...noise(1000),
    EXIT,
  ]);
  assert.match(evidence, /toBeVisible\(\) failed/);
  assert.match(evidence, /error TS2307/);
  const numbers = evidence
    .trim()
    .split("\n")
    .map((l) => parseInt(l, 10));
  assert.deepEqual(
    numbers,
    [...new Set(numbers)].sort((a, b) => a - b),
    "рядки по порядку і без повторів",
  );
});
