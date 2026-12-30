// Status: Active.
import { describe, expect, it } from "vitest";
import { basename, join } from "node:path";
import { findLegacyUsage } from "../__tests__/findLegacyUsage";

// Tombstone за зразком `syncV1Sunset.test.ts`: роут `/api/account/recovery`
// не існує і не буде (Варіант C, docs/work/specs/account-recovery.md).
// Скидання пароля - `/api/auth/request-password-reset` (Better Auth).
const ROOT = join(import.meta.dirname, "../../../..");
const SCAN_ROOTS = [
  "apps/web/src",
  "apps/mobile/src",
  "packages/api-client/src",
  "packages/shared/src",
];
const SELF = "accountRecoverySunset.test.ts";
const NEEDLES = ["/api/account/recovery", "AccountRecovery"] as const;

describe("account-recovery contract sunset", () => {
  it("does not reintroduce the removed /api/account/recovery contract", async () => {
    await expect(
      findLegacyUsage(
        ROOT,
        SCAN_ROOTS,
        NEEDLES,
        (file) => basename(file) === SELF,
      ),
    ).resolves.toEqual([]);
  });
});
