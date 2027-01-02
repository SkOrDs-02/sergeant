import { test } from "node:test";
import assert from "node:assert/strict";

import {
  blockingPr,
  prePushTargets,
  pushTargets,
} from "../claude-hooks/block-push-to-merged-pr.mjs";

const T = (branch, src = "HEAD", dir = null) => ({ branch, src, dir });

test("розбирає цілі push", () => {
  assert.deepEqual(pushTargets("git push"), [T(null)]);
  assert.deepEqual(pushTargets("git push -u origin feat/x"), [
    T("feat/x", "feat/x"),
  ]);
  assert.deepEqual(pushTargets("git push origin HEAD:refs/heads/a +b"), [
    T("a"),
    T("b", "b"),
  ]);
  assert.deepEqual(pushTargets("git add . && git commit -m x && git push"), [
    T(null),
  ]);
  assert.deepEqual(pushTargets("git status"), []);
  assert.deepEqual(pushTargets("git push origin --delete feat/x"), []);
  assert.deepEqual(pushTargets("git push -d origin feat/x"), []);
  assert.deepEqual(pushTargets("git push origin :feat/x"), []);
  assert.deepEqual(pushTargets("git push origin :old feat/y"), [
    T("feat/y", "feat/y"),
  ]);
  assert.deepEqual(pushTargets("git -C ../wt push"), [
    T(null, "HEAD", "../wt"),
  ]);
  assert.deepEqual(pushTargets("git -C scripts -C hooks push"), [
    T(null, "HEAD", "scripts/hooks"),
  ]);
});

test("розбирає stdin хука pre-push", () => {
  const zero = "0".repeat(40);
  assert.deepEqual(
    prePushTargets(
      [
        `refs/heads/a 111 refs/heads/feat/x ${zero}`,
        `(delete) ${zero} refs/heads/old 222`,
        `refs/tags/v1 333 refs/tags/v1 ${zero}`,
        "",
      ].join("\n"),
    ),
    [T("feat/x", "111")],
  );
  assert.deepEqual(prePushTargets(""), []);
});

const merged = {
  number: 10,
  state: "closed",
  merged_at: "2026-12-14T20:00:00Z",
  head: { sha: "aaa" },
};

test("блокує, коли HEAD продовжує змерджений PR", () => {
  assert.equal(blockingPr([merged], (s) => s === "aaa")?.number, 10);
});

test("пропускає перезапущену від main гілку", () => {
  assert.equal(
    blockingPr([merged], () => false),
    null,
  );
});

test("пропускає, коли для гілки є відкритий PR", () => {
  const open = {
    number: 11,
    state: "open",
    merged_at: null,
    head: { sha: "bbb" },
  };
  assert.equal(
    blockingPr([merged, open], () => true),
    null,
  );
});

test("закритий без мержу PR не блокує", () => {
  const closed = { ...merged, merged_at: null };
  assert.equal(
    blockingPr([closed], () => true),
    null,
  );
});
