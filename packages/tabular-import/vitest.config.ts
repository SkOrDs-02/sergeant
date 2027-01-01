/** Status: Active */
import { readFileSync } from "node:fs";
import {
  baseCoverageConfig,
  baseVitestConfig,
} from "@sergeant/config/vitest.base";
import { defineConfig } from "vitest/config";

const thresholds = JSON.parse(
  readFileSync(
    new URL("../../coverage-thresholds.json", import.meta.url),
    "utf8",
  ),
) as { default: number; workspaces: Record<string, number> };

export default defineConfig({
  test: {
    ...baseVitestConfig.test,
    include: ["src/**/*.test.ts"],
    coverage: {
      ...baseCoverageConfig,
      include: ["src/**/*.ts"],
      exclude: [...(baseCoverageConfig.exclude ?? []), "**/__fixtures__/**"],
      thresholds: {
        lines:
          thresholds.workspaces["packages/tabular-import"] ??
          thresholds.default,
      },
    },
  },
});
