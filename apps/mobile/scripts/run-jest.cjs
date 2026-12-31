// Status: Active
const { spawnSync } = require("node:child_process");

// Jest і його воркери мають отримати часову зону до старту Node.
const result = spawnSync(
  process.execPath,
  [
    require.resolve("jest/bin/jest"),
    "--passWithNoTests",
    ...process.argv.slice(2),
  ],
  { env: { ...process.env, TZ: "Europe/Kyiv" }, stdio: "inherit" },
);

if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
