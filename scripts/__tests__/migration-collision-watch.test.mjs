import { test } from "node:test";
import assert from "node:assert/strict";

import {
  commentBody,
  findCollisions,
  migrationNumbers,
  nextFree,
} from "../migration-collision-watch.mjs";

const M = "apps/server/src/migrations";

test("рахує лише up-міграції", () => {
  assert.deepEqual(
    migrationNumbers([
      `${M}/186_a.sql`,
      `${M}/186_a.down.sql`,
      `${M}/__tests__/x.test.ts`,
      "apps/web/185_b.sql",
    ]),
    ["186"],
  );
});

test("випадок 186: два відкриті PR з одним номером", () => {
  const got = findCollisions(
    ["184", "185"],
    [
      { number: 1808, added: ["186"] },
      { number: 1810, added: ["186"] },
    ],
  );
  assert.deepEqual(got, [
    { pr: 1808, num: "186", reason: "pr", other: 1810 },
    { pr: 1810, num: "186", reason: "pr", other: 1808 },
  ]);
});

test("після мержу одного другий бачить номер у main", () => {
  assert.deepEqual(
    findCollisions(["185", "186"], [{ number: 1810, added: ["186"] }]),
    [{ pr: 1810, num: "186", reason: "main" }],
  );
});

test("без колізій порожньо, вільний номер після всіх зайнятих", () => {
  const prs = [{ number: 7, added: ["187"] }];
  assert.deepEqual(findCollisions(["186"], prs), []);
  assert.equal(nextFree(["186"], prs), "188");
});

test("коментар починається з маркера, за яким шукається дубль", () => {
  const body = commentBody({ pr: 1, num: "186", reason: "main" }, "187");
  assert.match(
    body.split("\n")[0],
    /^<!-- migration-collision-watch:186:main: -->$/,
  );
  assert.match(body, /`187`/);
});
