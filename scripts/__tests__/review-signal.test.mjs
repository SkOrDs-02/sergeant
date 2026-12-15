import { test } from "node:test";
import assert from "node:assert/strict";

import {
  classifyReply,
  summaryFindings,
  tallyInline,
} from "../review-signal.mjs";

test("класифікує відповідь автора за першим словом", () => {
  assert.equal(classifyReply("Виправлено в 66194aec1: ..."), "fixed");
  assert.equal(classifyReply("Не змінюю: файли згенеровані"), "rejected");
  assert.equal(classifyReply("Відхилено, бо ..."), "rejected");
  assert.equal(classifyReply("Слушно, але окремим PR"), "discussed");
  assert.equal(classifyReply(undefined), "none");
});

test("рахує пункти рівнів у підсумку Claude", () => {
  const body = [
    "<!-- sergeant-ai-review -->",
    "## AI review · раунд 1 з 3",
    "### WARNING",
    "- `a.ts:1` раз",
    "- `b.ts:2` два",
    "### QUESTION",
    "- `c.ts:3` три",
    "",
    "Stage 1: опис PR відповідає diff",
  ].join("\n");
  assert.equal(summaryFindings(body), 3);
  assert.equal(summaryFindings("інший коментар"), 0);
});

test("зводить рядкові знахідки по рецензентах", () => {
  const c = (id, login, body, reply) => ({
    id,
    user: { login },
    body,
    ...(reply ? { in_reply_to_id: reply } : {}),
  });
  const got = tallyInline(
    [
      c(1, "coderabbitai[bot]", "x"),
      c(2, "me", "Виправлено в abc", 1),
      c(3, "coderabbitai[bot]", "y"),
      c(4, "github-actions[bot]", "z"),
      c(5, "me", "Не змінюю: так задумано", 4),
      c(6, "someone", "чужа відповідь", 3),
    ],
    "me",
  );
  assert.deepEqual(got, {
    CodeRabbit: { fixed: 1, rejected: 0, discussed: 0, none: 1 },
    "Claude (ai-review)": { fixed: 0, rejected: 1, discussed: 0, none: 0 },
  });
});

test("остання явна відповідь автора перемагає раннє обговорення", () => {
  const root = { id: 1, user: { login: "coderabbitai[bot]" }, body: "x" };
  const reply = (id, body) => ({
    id,
    in_reply_to_id: 1,
    user: { login: "me" },
    body,
  });
  const t = tallyInline(
    [root, reply(2, "Поясню чому так"), reply(3, "Виправлено в abc")],
    "me",
  );
  assert.equal(Object.values(t)[0].fixed, 1);
});
