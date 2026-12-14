import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";

const HOOK = join(
  import.meta.dirname,
  "..",
  "claude-hooks",
  "block-protected-paths.mjs",
);

function run(payload, env = {}) {
  return spawnSync("node", [HOOK], {
    input: JSON.stringify(payload),
    encoding: "utf8",
    env: { ...process.env, SERGEANT_HOOK_OVERRIDE: "", ...env },
  }).status;
}

const patch = (...headers) => ({
  tool_name: "apply_patch",
  cwd: process.cwd(),
  tool_input: {
    command: ["*** Begin Patch", ...headers, "+x", "*** End Patch"].join("\n"),
  },
});

test("Claude Edit/Write: protected paths blocked, others allowed", () => {
  assert.equal(
    run({ tool_name: "Edit", tool_input: { file_path: "apps/server/.env" } }),
    2,
  );
  assert.equal(
    run({ tool_name: "Write", tool_input: { file_path: "pnpm-lock.yaml" } }),
    2,
  );
  assert.equal(
    run({ tool_name: "Edit", tool_input: { file_path: "apps/web/src/a.ts" } }),
    0,
  );
});

test("Codex apply_patch: every file header is checked", () => {
  assert.equal(run(patch("*** Update File: apps/server/.env.local")), 2);
  assert.equal(
    run(
      patch(
        "*** Add File: apps/web/src/a.ts",
        "*** Delete File: pnpm-lock.yaml",
      ),
    ),
    2,
  );
  assert.equal(
    run(
      patch(
        "*** Update File: apps/web/src/a.ts",
        "*** Move to: packages/x/api.generated.ts",
      ),
    ),
    2,
  );
  assert.equal(run(patch("*** Update File: apps/web/src/a.ts")), 0);
});

test("override lets the owner through", () => {
  assert.equal(
    run(patch("*** Update File: .env"), { SERGEANT_HOOK_OVERRIDE: "1" }),
    0,
  );
});
