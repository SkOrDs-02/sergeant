// scripts/__tests__/ci-agent-issue-gate.test.mjs
//
// Shape-regression tests для `.github/workflows/agent-issue.yml` (агент робить
// PR з issue за міткою `agent:go`, REVIEW.md § 12) і для рубрики в
// `.github/workflows/ai-review.yml`.
//
// Що тут стережеться і чому:
//
//   1. Джоба агента має лише `contents: read`. Агент має Write і `git commit`,
//      тобто може виконати власний хук, тож усе на його раннері вважаємо йому
//      доступним. До 2026-12-16 джоба мала `id-token: write` і не передавала
//      `github_token`: action обмінював OIDC на токен застосунку Claude з
//      правом запису і клав його в `.git/config` робочої теки.
//   2. `publish` відкидає діф, що чіпає шари, які керують самим конвеєром:
//      CI, хуки, конфіг харнесів, скіли, правила агентів і ревю, конфіг
//      сканера секретів і commitlint.
//   3. Рецензент бере `REVIEW.md` з `main`, а не з гілки PR, інакше PR міг би
//      послабити рубрику і пройти ревю вже за послабленою.
//
// Парсер навмисно рядковий і без залежностей, як у сусідніх ci-*-тестах.
//
// Run with:  node --test scripts/__tests__/ci-agent-issue-gate.test.mjs

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const WORKFLOWS = resolve(__dirname, "..", "..", ".github", "workflows");
const AGENT_ISSUE = readFileSync(
  resolve(WORKFLOWS, "agent-issue.yml"),
  "utf-8",
);
const AI_REVIEW = readFileSync(resolve(WORKFLOWS, "ai-review.yml"), "utf-8");

/** Тіло джоби `name` (2-space канон): від `  name:` до наступної джоби. */
function job(workflow, name) {
  const jobs = workflow.slice(workflow.indexOf("\njobs:\n"));
  const start = jobs.indexOf(`\n  ${name}:\n`);
  assert.notEqual(start, -1, `джоба ${name} має існувати`);
  const rest = jobs.slice(start + 1);
  const next = rest.slice(1).search(/\n {2}[a-z][\w-]*:\n/);
  return next === -1 ? rest : rest.slice(0, next + 1);
}

/** Ключі блоку `permissions:` джоби. */
function permissions(body) {
  const match = body.match(/\n {4}permissions:\n((?: {6}[\w-]+: \w+\n)+)/);
  assert.ok(match, "джоба має блок permissions");
  return Object.fromEntries(
    match[1]
      .trim()
      .split("\n")
      .map((line) => line.trim().split(": ")),
  );
}

test("джоба агента має лише contents: read", () => {
  assert.deepEqual(permissions(job(AGENT_ISSUE, "work")), { contents: "read" });
});

test("жодна джоба agent-issue.yml не має id-token: write", () => {
  assert.doesNotMatch(AGENT_ISSUE, /^\s+id-token:/m);
});

test("action агента отримує токен джоби, а не мінтить токен застосунку", () => {
  const work = job(AGENT_ISSUE, "work");
  const action = work
    .split("\n      - ")
    .find((step) => step.startsWith("uses: anthropics/claude-code-action@"));
  assert.ok(action, "крок claude-code-action має існувати");
  assert.match(action, /\n {10}github_token: \$\{\{ github\.token \}\}\n/);
});

test("джоба агента не бачить PAT і секретів, крім токена Claude", () => {
  const work = job(AGENT_ISSUE, "work");
  const secrets = [...work.matchAll(/secrets\.([A-Z_]+)/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(secrets)], ["CLAUDE_CODE_OAUTH_TOKEN"]);
});

test("publish чекає на gate і work та біжить після збою агента", () => {
  const publish = job(AGENT_ISSUE, "publish");
  assert.match(publish, /\n {4}needs: \[gate, work\]\n/);
  assert.match(
    publish,
    /\n {4}if: always\(\) && needs\.gate\.outputs\.run == 'true'\n/,
  );
});

test("publish відкидає шари, що керують конвеєром", () => {
  const match = job(AGENT_ISSUE, "publish").match(/grep -zE '([^']+)'/);
  assert.ok(match, "відсів шляхів у publish має існувати");
  const forbidden = new RegExp(match[1]);
  for (const path of [
    ".github/workflows/ci.yml",
    ".husky/pre-commit",
    ".claude/agents/security-reviewer.md",
    ".codex/agents/x.toml",
    ".agents/skills/sergeant-start-here/SKILL.md",
    ".agents/harness-versions.json",
    "scripts/ci/risk-tier.mjs",
    ".mcp.json",
    ".gitleaks.toml",
    ".gitleaksignore",
    "commitlint.config.js",
    "commitlint.config.mjs",
    ".commitlintrc",
    ".commitlintrc.json",
    "REVIEW.md",
    "AGENTS.md",
    "CLAUDE.md",
    "apps/web/AGENTS.md",
    "packages/api-client/CLAUDE.md",
  ]) {
    assert.ok(forbidden.test(path), `${path} має бути заборонений`);
  }
  for (const path of [
    "apps/web/src/modules/finyk/Page.tsx",
    "apps/server/src/migrations/191_x.sql",
    "docs/product/modules/finyk.md",
    "docs/start/agents/onboarding.md",
    "scripts/cifoo.mjs",
    "eslint.config.js",
    "commitlint.config.js.md",
    "docs/commitlint.config.js",
    "apps/web/.gitleaks.toml.bak",
    "scripts/check-rq-keys-catalog.mjs",
    "apps/web/src/AGENTS.md.ts",
    "docs/NOT-AGENTS.md",
    "docs/REVIEW.md",
  ]) {
    assert.ok(!forbidden.test(path), `${path} має бути дозволений`);
  }
});

test("рецензент бере REVIEW.md з main до запуску action", () => {
  const steps = job(AI_REVIEW, "review").split("\n      - ");
  const rubric = steps.findIndex((step) =>
    /\n {8}run: git show origin\/main:REVIEW\.md > REVIEW\.md\n/.test(step),
  );
  const fetch = steps.findIndex((step) =>
    step.includes("+refs/heads/main:refs/remotes/origin/main"),
  );
  const action = steps.findIndex((step) =>
    step.startsWith("uses: anthropics/claude-code-action@"),
  );
  assert.notEqual(rubric, -1, "крок із рубрикою з main має існувати");
  assert.ok(fetch !== -1 && fetch < rubric, "origin/main підтягнуто раніше");
  assert.ok(rubric < action, "рубрика підмінена до запуску рецензента");
});
