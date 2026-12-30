// Status: Active.
import { describe, expect, it } from "vitest";
import { join } from "node:path";
import { findLegacyUsage } from "../__tests__/findLegacyUsage";

const ROOT = join(import.meta.dirname, "../../../..");
const SCAN_ROOTS = [
  "apps/web/src",
  "apps/mobile/src",
  "packages/api-client/src",
];
const LEGACY_PATHS = [
  "/api/sync/push",
  "/api/sync/pull",
  "/api/sync/push-all",
  "/api/sync/pull-all",
] as const;

describe("CloudSync v1 client sunset", () => {
  it("does not keep client-side calls to legacy /api/sync endpoints", async () => {
    await expect(
      findLegacyUsage(ROOT, SCAN_ROOTS, LEGACY_PATHS, (file) =>
        file.endsWith("syncV1Sunset.test.ts"),
      ),
    ).resolves.toEqual([]);
  });
});
