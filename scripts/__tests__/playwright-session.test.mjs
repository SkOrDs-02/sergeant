// Status: Active. Run with Node 22.19+ from the repository root.
import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
  readdirSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:net";
import { preview } from "vite";
import { sessionPorts } from "../../apps/web/playwrightSession.ts";

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "sergeant-preview-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

test("default, explicit and invalid preview ports", (t) => {
  const root = fixture(t);
  assert.equal(sessionPorts(root, {}).port, 4173);
  assert.equal(
    sessionPorts(root, { PW_PORT: "4512" }).url,
    "http://127.0.0.1:4512",
  );
  for (const bad of ["", "x", "99999", "22", "4512; echo"]) {
    assert.throws(
      () => sessionPorts(root, { PW_PORT: bad }),
      /Invalid PW_PORT/,
    );
  }
  writeFileSync(
    join(root, ".sergeant-session.json"),
    JSON.stringify({ tree: "other", preview: 4500 }),
  );
  assert.throws(() => sessionPorts(root, {}), /different worktree/);
});

test("parallel Vite previews serve their own content and refuse occupied ports", async (t) => {
  const open = [];
  try {
    for (const marker of ["codex", "claude"]) {
      const root = fixture(t);
      const probe = createServer();
      await new Promise((resolve, reject) =>
        probe.once("error", reject).listen(0, "127.0.0.1", resolve),
      );
      const port = probe.address().port;
      await new Promise((resolve) => probe.close(resolve));
      writeFileSync(
        join(root, ".sergeant-session.json"),
        JSON.stringify({ tree: root, preview: port }),
      );
      const session = sessionPorts(root, {});
      mkdirSync(join(root, "dist"));
      writeFileSync(join(root, "dist", "index.html"), marker);
      const options = {
        root,
        configFile: false,
        logLevel: "silent",
        preview: { host: "127.0.0.1", port: session.port, strictPort: true },
      };
      const server = await preview(options);
      open.push({ server, options, url: session.url, marker });
    }
    for (const { url, marker } of open)
      assert.equal(await (await fetch(url)).text(), marker);
    await assert.rejects(preview(open[0].options), /already in use|EADDRINUSE/);
  } finally {
    await Promise.all(open.map(({ server }) => server.close()));
  }
});

test("every managed Playwright preview is strict and cannot reuse another tree", () => {
  const dir = join(import.meta.dirname, "../../apps/web");
  for (const file of readdirSync(dir).filter((n) =>
    /^playwright.*\.config\.ts$/.test(n),
  )) {
    const config = readFileSync(join(dir, file), "utf8");
    assert.match(config, /previewURL/, file);
    if (!config.includes("reuseExistingServer:")) continue;
    assert.match(config, /reuseExistingServer: false/, file);
    if (!file.includes("smoke")) assert.match(config, /--strictPort/, file);
  }
});
