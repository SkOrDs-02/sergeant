// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { bumpMonoHistoryEpoch } from "../lib/monoHistoryEpoch";

vi.mock("./useFinykStatTransactions", () => ({
  useFinykMirrorTransactions: vi.fn(() => []),
}));

import { useFinykMirrorTransactions } from "./useFinykStatTransactions";
import { useMonthlyTrend } from "./useMonthlyTrend";

const storage = { excludedTxIds: new Set<string>(), txSplits: {} };

describe("useMonthlyTrend", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    // 25 вересня 2026, 10:00 за Києвом.
    vi.setSystemTime(new Date("2026-09-25T07:00:00Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.mocked(useFinykMirrorTransactions).mockReset();
  });

  it("звужує тренд рахунком і тегом, у тому числі для категорії", () => {
    const bank = [
      ["uklon", "white", -21900],
      ["bolt", "white", -32000],
      ["wog", "black", -110000],
    ] as const;
    vi.mocked(useFinykMirrorTransactions).mockReturnValue(
      bank.map(([id, accountId, amount]) => ({
        id,
        accountId,
        amount,
        date: "2026-09-25",
        time: Date.now() / 1000,
        description: id,
        mcc: 4121,
        categoryId: "transport",
        source: "mono",
        type: "expense",
        manual: false,
        _source: "mono",
        _manual: false,
        _accountId: accountId,
      })),
    );
    const data = { ...storage, txTags: { uklon: ["Робота"], wog: ["робота"] } };
    const initialProps: {
      accountKey: string | null;
      tagKey: string | null;
      cat: string | null;
    } = { accountKey: "white", tagKey: null, cat: null };
    const { result, rerender } = renderHook(
      ({ accountKey, tagKey, cat }) =>
        useMonthlyTrend(data, cat, undefined, { accountKey, tagKey }),
      { initialProps },
    );
    expect(result.current.perDayMinor).toBe(53900);
    rerender({ accountKey: "white", tagKey: "робота", cat: "transport" });
    expect(result.current.points.at(-1)?.spentMinor).toBe(21900);
    rerender({ accountKey: null, tagKey: "робота", cat: null });
    expect(result.current.points.at(-1)?.spentMinor).toBe(131900);
    rerender({ accountKey: null, tagKey: null, cat: null });
    expect(result.current.perDayMinor).toBe(163900);
  });

  // Дзеркало наповнюється помісячно, тож тренд сам дотягує завершені
  // місяці вікна: жовтень 2025 - серпень 2026, одним діапазоном.
  it("requests the 11 completed months of the window once", () => {
    const fetchRange = vi.fn().mockResolvedValue([]);
    const { rerender } = renderHook(() =>
      useMonthlyTrend(storage, null, fetchRange),
    );
    rerender();
    expect(fetchRange).toHaveBeenCalledTimes(1);
    const [from, to] = fetchRange.mock.calls[0] as [string, string];
    expect(new Date(from).toISOString()).toBe("2025-09-30T21:00:00.000Z");
    expect(new Date(to).toISOString()).toBe("2026-08-31T21:00:00.000Z");
  });

  it("swallows a range failure (no bank, offline) instead of throwing", async () => {
    const fetchRange = vi.fn().mockRejectedValue(new Error("offline"));
    const { result } = renderHook(() =>
      useMonthlyTrend(storage, null, fetchRange),
    );
    await Promise.resolve();
    expect(result.current.points).toEqual([]);
  });

  it("після бекфілу історії (епоха) вікно тренду запитується знову", () => {
    const fetchRange = vi.fn().mockResolvedValue([]);
    renderHook(() => useMonthlyTrend(storage, null, fetchRange));
    expect(fetchRange).toHaveBeenCalledTimes(1);
    act(() => bumpMonoHistoryEpoch());
    expect(fetchRange).toHaveBeenCalledTimes(2);
  });
});
