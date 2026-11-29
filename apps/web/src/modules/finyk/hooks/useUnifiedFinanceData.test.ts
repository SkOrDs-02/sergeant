// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { renderHook } from "@testing-library/react";
import { useUnifiedFinanceData } from "./useUnifiedFinanceData";
import type { Transaction } from "@sergeant/finyk-domain/domain/types";

function tx(id: string, time: number): Transaction {
  return {
    id,
    time,
    date: "2026-06-05",
    amount: -1000,
    description: "x",
    mcc: 0,
  } as unknown as Transaction;
}

function makeMono(over: Record<string, unknown> = {}) {
  return {
    realTx: [],
    accounts: [],
    refresh: async () => {},
    error: "",
    syncState: { status: "success" },
    loadingTx: false,
    lastUpdated: null,
    ...over,
  } as never;
}

function makePrivat(over: Record<string, unknown> = {}) {
  return {
    connected: false,
    transactions: [],
    accounts: [],
    refresh: async () => {},
    error: "",
    syncState: { status: "idle" },
    loadingTx: false,
    lastUpdated: null,
    ...over,
  } as never;
}

describe("useUnifiedFinanceData", () => {
  it("merges and dedupes mono + privat transactions", () => {
    const mono = makeMono({ realTx: [tx("a", 200), tx("b", 100)] });
    const privat = makePrivat({
      connected: true,
      transactions: [tx("c", 300)],
    });
    const { result } = renderHook(() =>
      useUnifiedFinanceData({ mono, privat }),
    );
    const merged = result.current.mergedMono;
    expect(merged.realTx).toHaveLength(3);
    // sorted by time desc
    expect(merged.realTx[0]!.id).toBe("c");
  });

  it("drops transactions of accounts excluded via hiddenAccountIds", () => {
    const kept = { ...tx("a", 200), _accountId: "acc-visible" } as Transaction;
    const dropped = {
      ...tx("b", 100),
      _accountId: "acc-hidden",
    } as Transaction;
    const manual = { ...tx("c", 50), _accountId: null } as Transaction;
    const mono = makeMono({ realTx: [kept, dropped, manual] });
    const privat = makePrivat();
    const { result } = renderHook(() =>
      useUnifiedFinanceData({
        mono,
        privat,
        hiddenAccountIds: ["acc-hidden"],
      }),
    );
    const ids = result.current.mergedMono.transactions.map((t) => t.id);
    // Manual transactions carry no account — exclusion must not swallow them.
    expect(ids).toEqual(["a", "c"]);
  });

  it("sums privat UAH balances into privatTotal/totalBalance", () => {
    const mono = makeMono({ accounts: [{ id: "m1" }] });
    const privat = makePrivat({
      accounts: [
        { id: "p1", currency: "UAH", balance: 150000 },
        { id: "p2", currency: "USD", balance: 999999 },
      ],
    });
    const { result } = renderHook(() =>
      useUnifiedFinanceData({ mono, privat }),
    );
    // 150000 kopiykas / 100 = 1500 grn; USD account excluded from total.
    expect(result.current.mergedMono.privatTotal).toBe(1500);
    // 1 mono account + 2 privat accounts are all surfaced.
    expect(result.current.mergedMono.accounts).toHaveLength(3);
  });

  it("excludes hidden privat accounts from privatTotal, mirroring the mono hidden-filter", () => {
    const mono = makeMono();
    const privat = makePrivat({
      accounts: [
        { id: "p1", currency: "UAH", balance: 150000 },
        { id: "p-hidden", currency: "UAH", balance: 300000 },
      ],
    });
    const { result } = renderHook(() =>
      useUnifiedFinanceData({
        mono,
        privat,
        hiddenAccountIds: ["p-hidden"],
      }),
    );
    // The hidden account's 3000 grn must not leak into privatTotal (§1.3).
    expect(result.current.mergedMono.privatTotal).toBe(1500);
  });

  it("surfaces an overdrawn privat account as privatDebt, not a negative privatTotal", () => {
    const mono = makeMono();
    const privat = makePrivat({
      accounts: [{ id: "p1", currency: "UAH", balance: -300000 }],
    });
    const { result } = renderHook(() =>
      useUnifiedFinanceData({ mono, privat }),
    );
    expect(result.current.mergedMono.privatTotal).toBe(0);
    expect(result.current.mergedMono.privatDebt).toBe(3000);
  });

  it("combines error strings from both sources", () => {
    const mono = makeMono({ error: "mono down" });
    const privat = makePrivat({ error: "privat down" });
    const { result } = renderHook(() =>
      useUnifiedFinanceData({ mono, privat }),
    );
    expect(result.current.mergedMono.error).toContain("mono down");
    expect(result.current.mergedMono.error).toContain("ПриватБанк");
  });

  it("escalates the combined sync status to error", () => {
    const mono = makeMono({ syncState: { status: "success" } });
    const privat = makePrivat({
      syncState: { status: "error" },
      loadingTx: false,
    });
    const { result } = renderHook(() =>
      useUnifiedFinanceData({ mono, privat }),
    );
    expect(result.current.mergedMono.syncState.status).toBe("error");
  });

  it("picks the most recent lastUpdated of the two", () => {
    const older = new Date(2026, 5, 1);
    const newer = new Date(2026, 5, 10);
    const mono = makeMono({ lastUpdated: older });
    const privat = makePrivat({ lastUpdated: newer });
    const { result } = renderHook(() =>
      useUnifiedFinanceData({ mono, privat }),
    );
    expect(result.current.mergedMono.lastUpdated!.getTime()).toBe(
      newer.getTime(),
    );
  });

  // Regression PR-F7 (аудит 2026-09-13): гілки error/partial/loading читали
  // обидва провайдери, а успіх — лише Monobank, тож у людини з самим Приватом
  // об'єднаний статус лишався моновським `idle`.
  it("lifts a privat-only success into the combined status", () => {
    const mono = makeMono({ syncState: { status: "idle" } });
    const privat = makePrivat({
      connected: true,
      syncState: { status: "success" },
    });
    const { result } = renderHook(() =>
      useUnifiedFinanceData({ mono, privat }),
    );
    expect(result.current.mergedMono.syncState.status).toBe("success");
  });

  it("keeps idle when neither provider has synced", () => {
    const mono = makeMono({ syncState: { status: "idle" } });
    const privat = makePrivat({ connected: true });
    const { result } = renderHook(() =>
      useUnifiedFinanceData({ mono, privat }),
    );
    expect(result.current.mergedMono.syncState.status).toBe("idle");
  });

  // Регресія: `usePrivatbank` повертає новий літерал на кожен рендер, а
  // `useMonobankWebhook` раніше теж; realTx щоразу мав нову ідентичність.
  it("keeps realTx/mergedMono identity stable across rerenders without data change", () => {
    const mono = makeMono({ realTx: [tx("a", 200), tx("b", 100)] });
    const privatTx = [tx("c", 300)];
    const privatAccounts: never[] = [];
    const privatSync = { status: "idle" };
    const privatRefresh = async () => {};
    const { result, rerender } = renderHook(() =>
      useUnifiedFinanceData({
        mono,
        // новий обʼєкт-літерал на кожен рендер, як у usePrivatbank
        privat: makePrivat({
          connected: true,
          transactions: privatTx,
          accounts: privatAccounts,
          syncState: privatSync,
          refresh: privatRefresh,
        }),
      }),
    );
    const first = result.current.mergedMono;
    rerender();
    expect(result.current.mergedMono).toBe(first);
    expect(result.current.mergedMono.realTx).toBe(first.realTx);
  });
});
