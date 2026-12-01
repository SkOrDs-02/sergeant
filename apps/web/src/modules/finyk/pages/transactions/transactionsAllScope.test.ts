import { describe, expect, it } from "vitest";
import type { Transaction } from "@sergeant/finyk-domain/domain/types";
import {
  computeMonthSummaries,
  earliestBankDayKey,
  mergeLocalBankTransactions,
} from "./transactionsAllScope";

function tx(id: string, amount: number, iso: string, manual = false) {
  return {
    id,
    amount,
    time: Math.floor(new Date(iso).getTime() / 1000),
    description: id,
    manual,
    _manual: manual,
  } as unknown as Transaction;
}

describe("transactionsAllScope", () => {
  it("зливає джерела без повторів, пізніше перекриває раніше", () => {
    const a = tx("a", -100, "2026-03-01T10:00:00Z");
    const a2 = { ...a, description: "нове" } as Transaction;
    const merged = mergeLocalBankTransactions(
      [a],
      [a2, tx("b", -1, "2026-03-02T10:00:00Z")],
    );
    expect(merged).toHaveLength(2);
    expect(merged.find((t) => t.id === "a")?.description).toBe("нове");
  });

  it("межа історії банку: найраніша банківська, ручні не рахуються", () => {
    expect(
      earliestBankDayKey([
        tx("m", -1, "2025-01-01T10:00:00Z", true),
        tx("b1", -1, "2026-03-05T10:00:00Z"),
        tx("b2", -1, "2026-02-10T10:00:00Z"),
      ]),
    ).toBe("2026-02-10");
    expect(
      earliestBankDayKey([tx("m", -1, "2025-01-01T10:00:00Z", true)]),
    ).toBeNull();
  });

  it("підсумок на місяць: сума й кількість, виключені не в сумі", () => {
    const groups = [
      { key: "2026-03-05", items: [tx("a", -1000, "2026-03-05T10:00:00Z")] },
      {
        key: "2026-03-01",
        items: [
          tx("b", -500, "2026-03-01T10:00:00Z"),
          tx("c", 9999, "2026-03-01T11:00:00Z"),
        ],
      },
      { key: "2026-02-10", items: [tx("d", -200, "2026-02-10T10:00:00Z")] },
    ];
    const out = computeMonthSummaries(groups, {
      excludedTxIds: new Set(["c"]),
      txSplits: {},
    });
    expect(out["2026-03"]).toEqual({ total: -1500, count: 3, statCount: 2 });
    expect(out["2026-02"]).toEqual({ total: -200, count: 1, statCount: 1 });
  });
});
