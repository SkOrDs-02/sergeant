import { describe, it, expect, vi } from "vitest";
import {
  HOLD_RECONCILE_MIN_AGE_DAYS,
  reconcileCancelledHolds,
} from "./holdReconcile.js";

function base(
  over: Partial<Parameters<typeof reconcileCancelledHolds>[1]> = {},
) {
  return {
    userId: "user_1",
    accountId: "acc1",
    windowFrom: 1_000,
    windowTo: 2_000,
    seenIds: new Set(["tx_a", "tx_b"]),
    complete: true,
    ...over,
  };
}

describe("reconcileCancelledHolds", () => {
  it("вікно не повне: нічого не виконується", async () => {
    const run = vi.fn();
    const n = await reconcileCancelledHolds(run, base({ complete: false }));
    expect(n).toBe(0);
    expect(run).not.toHaveBeenCalled();
  });

  it("порожня виписка вікна не звіряється (захист від порожньої відповіді upstream)", async () => {
    const run = vi.fn();
    const n = await reconcileCancelledHolds(
      run,
      base({ seenIds: new Set<string>() }),
    );
    expect(n).toBe(0);
    expect(run).not.toHaveBeenCalled();
  });

  it("позначає лише hold=true, старші за поріг, у межах вікна й рахунку, яких немає у виписці", async () => {
    const run = vi
      .fn()
      .mockResolvedValueOnce({ rowCount: 0 }) // undelete
      .mockResolvedValueOnce({ rowCount: 2 });
    const n = await reconcileCancelledHolds(run, base());
    expect(n).toBe(2);
    expect(run).toHaveBeenCalledTimes(2);

    const [undeleteSql, undeleteParams] = run.mock.calls[0]!;
    expect(undeleteSql).toContain("SET deleted_at = NULL");
    expect(undeleteParams).toEqual(["user_1", "acc1", ["tx_a", "tx_b"]]);

    const [sql, params] = run.mock.calls[1]!;
    expect(sql).toContain("SET deleted_at = NOW()");
    expect(sql).toContain("hold IS TRUE");
    expect(sql).toContain("deleted_at IS NULL");
    expect(sql).toContain("mono_account_id = $2");
    expect(sql).toContain("NOT (mono_tx_id = ANY($6::text[]))");
    // Soft delete, а не фізичне видалення.
    expect(sql).not.toMatch(/DELETE FROM/);
    expect(params).toEqual([
      "user_1",
      "acc1",
      1_000,
      2_000,
      HOLD_RECONCILE_MIN_AGE_DAYS,
      ["tx_a", "tx_b"],
    ]);
  });

  it("поріг віку холда не менший за 3 доби", () => {
    expect(HOLD_RECONCILE_MIN_AGE_DAYS).toBeGreaterThanOrEqual(3);
  });
});
