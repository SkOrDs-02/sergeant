/** @vitest-environment jsdom */
import { describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { bumpMonoHistoryEpoch } from "../lib/monoHistoryEpoch";
import { useAnalyticsPeriodData } from "./useAnalyticsPeriodData";

describe("useAnalyticsPeriodData", () => {
  it("збій місяця порівняння видно як comparisonError, а не мовчазне зникнення", async () => {
    const fetchMonth = vi.fn().mockRejectedValue(new Error("503"));
    const period = {
      kind: "month" as const,
      fromKey: "2026-10-01",
      toKey: "2026-10-31",
    };
    const { result } = renderHook(() =>
      useAnalyticsPeriodData({
        period,
        todayKey: "2026-10-15",
        realTx: [],
        fetchMonth,
        manualExpenses: [],
      }),
    );

    await waitFor(() => expect(result.current.comparisonError).toBe(true));
    expect(result.current.fetchError).toBeNull();
    expect(result.current.prevLoaded).toBe(false);
  });

  it("після бекфілу історії (епоха) кеш місяців скидається і місяці читаються наново", async () => {
    const fetchMonth = vi.fn().mockResolvedValue([]);
    const period = {
      kind: "month" as const,
      fromKey: "2026-10-01",
      toKey: "2026-10-31",
    };
    const { result } = renderHook(() =>
      useAnalyticsPeriodData({
        period,
        todayKey: "2026-10-15",
        realTx: [],
        fetchMonth,
        manualExpenses: [],
      }),
    );
    await waitFor(() => expect(result.current.prevLoaded).toBe(true));
    const before = fetchMonth.mock.calls.length;
    expect(before).toBeGreaterThan(0);

    act(() => bumpMonoHistoryEpoch());
    await waitFor(() => expect(fetchMonth.mock.calls.length).toBe(before * 2));
    // Другий прогін (нова епоха) знову перечитує.
    act(() => bumpMonoHistoryEpoch());
    await waitFor(() => expect(fetchMonth.mock.calls.length).toBe(before * 3));
  });
});
