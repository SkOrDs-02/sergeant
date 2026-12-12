import { describe, expect, it } from "vitest";

import { reconcileAccount } from "./balanceReconciliation.js";

const A = { id: "a", time: "2026-11-01T10:00:00Z", balance: 100 };
const B = { id: "b", time: "2026-11-01T10:00:00Z", balance: 200 };

describe("reconcileAccount: однакова секунда", () => {
  it("результат не залежить від порядку", () => {
    const r1 = reconcileAccount({ accountBalance: 100, transactions: [A, B] });
    const r2 = reconcileAccount({ accountBalance: 100, transactions: [B, A] });
    expect(r1.status).toBe("ok");
    expect(r2.status).toBe("ok");
    expect(r1.anchorTxId).toBe("a");
    expect(r2.anchorTxId).toBe("a");
  });
  it("mismatch детермінований, якір за найменшим id", () => {
    const r1 = reconcileAccount({ accountBalance: 5, transactions: [A, B] });
    const r2 = reconcileAccount({ accountBalance: 5, transactions: [B, A] });
    expect(r1).toEqual(r2);
    expect(r1.status).toBe("mismatch");
    expect(r1.anchorTxId).toBe("a");
  });
});
