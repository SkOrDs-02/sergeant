// scripts/ci/__tests__/issue-janitor.test.mjs
//
// Unit tests for the weekly issue janitor (REVIEW.md § 12).
// Run with: node --test scripts/ci/__tests__/issue-janitor.test.mjs

import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { planActions } from "../issue-janitor.mjs";

const NOW = "2026-12-15T00:00:00Z";
const bot = { login: "github-actions[bot]", type: "Bot" };
const human = { login: "SkOrDs-02", type: "User" };

const issue = (number, extra = {}) => ({
  number,
  state: "open",
  title: `issue ${number}`,
  user: human,
  labels: [],
  created_at: "2026-12-10T00:00:00Z",
  updated_at: "2026-12-10T00:00:00Z",
  ...extra,
});

const plan = (issues, sources) => planActions({ now: NOW, issues, sources });

describe("issue-janitor", () => {
  it("closes older duplicates and keeps the newest", () => {
    const actions = plan([
      issue(10, { title: "Nightly audit failure", user: bot }),
      issue(12, { title: "Nightly audit failure", user: bot }),
    ]);
    assert.deepEqual(
      actions.map((a) => [a.number, a.action]),
      [[10, "close"]],
    );
    assert.match(actions[0].reason, /#12/);
    assert.deepEqual(actions[0].addLabels, ["duplicate"]);
  });

  it("does not fold human issues with the same title", () => {
    const actions = plan([
      issue(1, { title: "Bug" }),
      issue(2, { title: "Bug" }),
    ]);
    assert.deepEqual(actions, []);
  });

  it("never closes a human issue as a duplicate of a bot issue", () => {
    for (const [h, b] of [
      [10, 12],
      [12, 10],
    ]) {
      const actions = plan([
        issue(h, { title: "Bug" }),
        issue(b, { title: "Bug", user: bot }),
      ]);
      assert.deepEqual(actions, [], `human #${h}, bot #${b}`);
    }
  });

  it("closes a bot alert once its workflow ran green after it opened", () => {
    const actions = plan(
      [issue(5, { user: bot, labels: [{ name: "mutation-testing" }] })],
      {
        "mutation-testing": {
          conclusion: "success",
          created_at: "2026-12-14T00:00:00Z",
          html_url: "https://example.test/run/1",
        },
      },
    );
    assert.equal(actions[0].action, "close");
    assert.equal(actions[0].stateReason, "completed");
  });

  it("keeps a bot alert when the green run is older than the issue", () => {
    const actions = plan(
      [issue(5, { user: bot, labels: ["mutation-testing"] })],
      {
        "mutation-testing": {
          conclusion: "success",
          created_at: "2026-12-01T00:00:00Z",
          html_url: "x",
        },
      },
    );
    assert.deepEqual(actions, []);
  });

  it("closes a bot alert without movement for three weeks", () => {
    const actions = plan([
      issue(7, { user: bot, updated_at: "2026-11-20T00:00:00Z" }),
    ]);
    assert.equal(actions[0].action, "close");
    assert.equal(actions[0].stateReason, "not_planned");
  });

  it("marks a quiet human issue stale, then closes it after two weeks", () => {
    assert.equal(
      plan([issue(1, { updated_at: "2026-10-01T00:00:00Z" })])[0].action,
      "stale",
    );
    const closing = plan([
      issue(1, {
        labels: ["stale"],
        updated_at: "2026-11-30T00:00:00Z",
        last_comment_by_janitor: true,
      }),
    ]);
    assert.equal(closing[0].action, "close");
  });

  it("removes stale when someone replied after the janitor", () => {
    const actions = plan([
      issue(1, { labels: ["stale"], last_comment_by_janitor: false }),
    ]);
    assert.equal(actions[0].action, "unstale");
  });

  it("never touches issues the agent works on or that are pinned", () => {
    const old = "2026-01-01T00:00:00Z";
    const actions = plan([
      issue(1, { labels: ["agent:go"], updated_at: old }),
      issue(2, { labels: ["agent:working"], updated_at: old }),
      issue(5, { labels: ["agent:needs-info"], updated_at: old }),
      issue(3, { labels: ["keep"], updated_at: old }),
      issue(4, { labels: ["security"], updated_at: old }),
    ]);
    assert.deepEqual(actions, []);
  });

  it("ignores pull requests and closed issues", () => {
    const old = "2026-01-01T00:00:00Z";
    const actions = plan([
      issue(1, { pull_request: {}, updated_at: old }),
      issue(2, { state: "closed", updated_at: old }),
    ]);
    assert.deepEqual(actions, []);
  });
});
