import { readFileSync } from "node:fs";
import { baseCoverageConfig } from "@sergeant/config/vitest.base";
import { defineConfig } from "vitest/config";

const thresholds = JSON.parse(
  readFileSync(
    new URL("../../coverage-thresholds.json", import.meta.url),
    "utf8",
  ),
) as { workspaces: Record<string, number> };

export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    coverage: {
      ...baseCoverageConfig,
      include: ["src/**/*.{ts,tsx}", "middleware.ts"],
      thresholds: { lines: thresholds.workspaces["apps/landing"] },
    },
  },
});
