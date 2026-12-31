import { describe, expect, it, vi } from "vitest";
import type { HttpClient } from "../httpClient";
import { createFinykReceiptsEndpoints } from "./finykReceipts";

const match = {
  receiptId: 7,
  store: "Зерно",
  totalKopiykas: 8_000,
  purchasedAt: "2027-01-08T10:00:00.000Z",
  timeKnown: true,
  expenseId: "e",
  expenseUpdatedAt: "2027-01-08T10:00:01.000Z",
  candidates: [
    { monoTxId: "tx", time: "2027-01-08T10:01:00.000Z", description: "Zerno" },
  ],
};
const link = { txKind: "mono", txRef: "tx" };

function client(response: unknown) {
  const get = vi.fn().mockResolvedValue(response);
  const post = vi.fn().mockResolvedValue(response);
  const http = { get, post } as unknown as HttpClient;
  return { get, post, api: createFinykReceiptsEndpoints(http) };
}

describe("чек і пізніша операція банку", () => {
  it("список: id чека є числом, рядок відхиляється", async () => {
    const merged = [{ receiptId: 8, monoTxId: "old" }];
    const ok = client({ matches: [match], merged });
    const out = await ok.api.getReceiptBankMatches();
    expect(ok.get.mock.calls[0]![0]).toBe("/api/finyk/receipts/bank-matches");
    expect(typeof out.matches[0]!.receiptId).toBe("number");
    expect(out.matches[0]!.totalKopiykas).toBe(8_000);
    expect(typeof out.merged[0]!.receiptId).toBe("number");

    const bad = client({ matches: [{ ...match, receiptId: "7" }], merged });
    await expect(bad.api.getReceiptBankMatches()).rejects.toThrow();
    const stringAmount = client({
      matches: [{ ...match, totalKopiykas: "8000" }],
      merged,
    });
    await expect(stringAmount.api.getReceiptBankMatches()).rejects.toThrow();
  });

  it("відповідь і скасування йдуть на адресу чека", async () => {
    const { post, api } = client({ link });
    const body = {
      monoTxId: "tx",
      decision: "same" as const,
      expenseId: "e",
      expenseUpdatedAt: match.expenseUpdatedAt,
    };
    expect(await api.decideReceiptBankMatch(7, body)).toEqual({ link });
    expect(post.mock.calls[0]!.slice(0, 2)).toEqual([
      "/api/finyk/receipts/7/bank-match",
      body,
    ]);
    await api.undoReceiptBankMatch(7, "tx");
    expect(post.mock.calls[1]!.slice(0, 2)).toEqual([
      "/api/finyk/receipts/7/bank-match/undo",
      { monoTxId: "tx" },
    ]);
  });
});
