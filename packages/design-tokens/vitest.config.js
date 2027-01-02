/** Status: Active */
import { readFileSync } from "node:fs";
import { baseCoverageConfig } from "@sergeant/config/vitest.base";
import { defineConfig } from "vitest/config";

const thresholds = JSON.parse(
  readFileSync(
    new URL("../../coverage-thresholds.json", import.meta.url),
    "utf8",
  ),
);

export default defineConfig({
  test: {
    environment: "node",
    include: ["*.test.js"],
    passWithNoTests: true,
    coverage: {
      ...baseCoverageConfig,
      include: ["*.js"],
      thresholds: {
        lines:
          thresholds.workspaces["packages/design-tokens"] ?? thresholds.default,
        branches: 100,
        functions: 100,
        statements: 100,
      },
    },
  },
});
