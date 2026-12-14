// scripts/ci/__tests__/risk-tier.test.mjs
//
// Unit tests for the PR risk-tier classifier (REVIEW.md § 10).
// Run with: node --test scripts/ci/__tests__/risk-tier.test.mjs

import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { classify, parseTsv } from "../risk-tier.mjs";

const tier = (rows) =>
  classify(rows.map(([path, lines]) => ({ path, lines }))).tier;

describe("risk-tier", () => {
  it("docs and tests within limits are green", () => {
    assert.equal(
      tier([
        ["docs/start/instructions/add-hubchat-tool.md", 40],
        ["apps/web/src/modules/finyk/lib/sum.test.ts", 30],
      ]),
      "green",
    );
  });

  it("lockfile and snapshots do not count towards size", () => {
    assert.equal(
      tier([
        ["docs/a.md", 10],
        ["pnpm-lock.yaml", 5000],
        ["apps/web/src/__snapshots__/x.snap", 900],
      ]),
      "green",
    );
  });

  it("app code is yellow", () => {
    assert.equal(
      tier([["apps/web/src/modules/finyk/Budget.tsx", 12]]),
      "yellow",
    );
  });

  it("dependency bump is yellow, not green", () => {
    assert.equal(
      tier([
        ["apps/web/package.json", 2],
        ["pnpm-lock.yaml", 40],
      ]),
      "yellow",
    );
  });

  it("green content over the size limit becomes yellow", () => {
    assert.equal(
      tier([
        ["docs/a.md", 150],
        ["docs/b.md", 151],
      ]),
      "yellow",
    );
    const many = Array.from({ length: 11 }, (_, i) => [`docs/f${i}.md`, 1]);
    assert.equal(tier(many), "yellow");
  });

  for (const path of [
    "apps/server/src/migrations/0412_add_x.sql",
    "packages/db-schema/src/tables.ts",
    "apps/server/src/auth.ts",
    "apps/web/src/core/auth/useSession.ts",
    "apps/server/src/modules/billing/liqpay.ts",
    "apps/server/src/modules/chat/healthGate.ts",
    ".github/workflows/ci.yml",
    "Dockerfile.api",
    "AGENTS.md",
    "REVIEW.md",
    "docs/governance/adr/0110-x.md",
    ".github/dependabot.yml",
    ".agents/skills/sergeant-web-ui/SKILL.md",
    ".claude/agents/security-reviewer.md",
    ".claude/workflows/web-ux-cycle.js",
    ".codex/hooks.json",
    "scripts/ci/risk-tier.mjs",
  ]) {
    it(`${path} is red`, () => {
      assert.equal(tier([[path, 1]]), "red");
    });
  }

  it("red wins over green even when the red file is ignored for size", () => {
    assert.equal(
      tier([
        ["docs/a.md", 1],
        ["apps/server/src/migrations/0001.sql", 3],
      ]),
      "red",
    );
  });

  it("empty diff is yellow", () => {
    assert.equal(tier([]), "yellow");
  });

  it("parses TSV", () => {
    assert.deepEqual(parseTsv("a.md\t3\n\nb.ts\t4\n"), [
      { path: "a.md", lines: 3 },
      { path: "b.ts", lines: 4 },
    ]);
  });
});
