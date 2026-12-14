import { test } from "node:test";
import assert from "node:assert/strict";

import { scopeFor } from "../ai-eval-scope.mjs";

test("зміна системного промпту вмикає лише tool-eval", () => {
  assert.deepEqual(scopeFor(["apps/server/src/modules/chat/systemPrompt.ts"]), {
    tool: true,
    rag: false,
  });
});

test("зміна ai-memory вмикає лише rag-eval", () => {
  assert.deepEqual(
    scopeFor(["apps/server/src/modules/ai-memory/vectorStore.ts"]),
    { tool: false, rag: true },
  );
});

test("зміна самого гейта вмикає обидва евали", () => {
  assert.deepEqual(scopeFor([".github/workflows/ci.yml"]), {
    tool: true,
    rag: true,
  });
});

test("веб-зміна не вмикає жодного", () => {
  assert.deepEqual(scopeFor(["apps/web/src/main.tsx", "docs/x.md"]), {
    tool: false,
    rag: false,
  });
});
