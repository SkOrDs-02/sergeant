// @vitest-environment jsdom
/**
 * Last validated: 2026-06-15
 * Status: Active
 *
 * Hook test (T-7) for `useMonoBackfillProgress`.
 *
 * Verifies the progress-poll hook reads `GET /api/mono/backfill-progress`
 * through the `monoWebhookApi` endpoint, surfaces the snapshot + derived
 * status flags, and respects `enabled: false`. The endpoint is mocked at
 * the `@shared/api` boundary so the assertion stays on the hook's own logic,
 * not the wire.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import type { MonoBackfillProgress } from "@shared/api";

vi.mock("@shared/api", async () => {
  const actual =
    await vi.importActual<typeof import("@shared/api")>("@shared/api");
  return {
    ...actual,
    monoWebhookApi: {
      syncState: vi.fn(),
      accounts: vi.fn(),
      transactions: vi.fn(),
      backfill: vi.fn(),
      backfillProgress: vi.fn(),
      connect: vi.fn(),
      disconnect: vi.fn(),
    },
  };
});

import { monoWebhookApi } from "@shared/api";
import { finykKeys } from "@shared/lib/api/queryKeys";
import { useMonoBackfillProgress } from "./useMonoBackfillProgress";
import { getMonoHistoryEpoch } from "../lib/monoHistoryEpoch";

const mockedProgress = monoWebhookApi.backfillProgress as unknown as ReturnType<
  typeof vi.fn
>;

function idleSnapshot(
  overrides: Partial<MonoBackfillProgress> = {},
): MonoBackfillProgress {
  return {
    status: "idle",
    startedAt: null,
    completedAt: null,
    accountsTotal: 0,
    accountsProcessed: 0,
    currentAccountId: null,
    transactionsProcessed: 0,
    lastError: null,
    ...overrides,
  };
}

function makeWrapper() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
  };
}

describe("useMonoBackfillProgress", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("reads the idle snapshot and exposes isIdle", async () => {
    mockedProgress.mockResolvedValueOnce(idleSnapshot());

    const { result } = renderHook(() => useMonoBackfillProgress(), {
      wrapper: makeWrapper(),
    });

    await waitFor(() => expect(result.current.progress).not.toBeNull());
    expect(result.current.isIdle).toBe(true);
    expect(result.current.isRunning).toBe(false);
    expect(result.current.isCompleted).toBe(false);
    expect(mockedProgress).toHaveBeenCalledTimes(1);
  });

  it("flags a running backfill", async () => {
    mockedProgress.mockResolvedValueOnce(
      idleSnapshot({
        status: "running",
        accountsTotal: 3,
        accountsProcessed: 1,
        startedAt: "2026-01-15T10:00:00.000Z",
      }),
    );

    const { result } = renderHook(() => useMonoBackfillProgress(), {
      wrapper: makeWrapper(),
    });

    await waitFor(() => expect(result.current.isRunning).toBe(true));
    expect(result.current.progress?.accountsProcessed).toBe(1);
    expect(result.current.isIdle).toBe(false);
  });

  it("flags a completed backfill", async () => {
    mockedProgress.mockResolvedValueOnce(
      idleSnapshot({
        status: "completed",
        accountsTotal: 2,
        accountsProcessed: 2,
        completedAt: "2026-01-15T10:05:00.000Z",
        transactionsProcessed: 42,
      }),
    );

    const { result } = renderHook(() => useMonoBackfillProgress(), {
      wrapper: makeWrapper(),
    });

    await waitFor(() => expect(result.current.isCompleted).toBe(true));
    expect(result.current.isRunning).toBe(false);
    expect(result.current.progress?.transactionsProcessed).toBe(42);
  });

  it("on completion invalidates real bucketed tx queries (prefix), once per run even with two mounts", async () => {
    mockedProgress.mockResolvedValue(
      idleSnapshot({
        status: "completed",
        startedAt: "2026-01-15T10:00:00.000Z",
        completedAt: "2026-01-15T10:05:00.000Z",
      }),
    );
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const bucketKey = finykKeys.monoWebhookTransactions(
      "2026-01-01|2026-02-01",
    );
    client.setQueryData(bucketKey, []);
    client.setQueryData(finykKeys.monoWebhookAccounts, []);
    const spy = vi.spyOn(client, "invalidateQueries");
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );

    const first = renderHook(() => useMonoBackfillProgress(), { wrapper });
    const second = renderHook(() => useMonoBackfillProgress(), { wrapper });
    await waitFor(() => expect(first.result.current.isCompleted).toBe(true));
    await waitFor(() => expect(second.result.current.isCompleted).toBe(true));

    await waitFor(() =>
      expect(client.getQueryState(bucketKey)?.isInvalidated).toBe(true),
    );
    expect(
      client.getQueryState(finykKeys.monoWebhookAccounts)?.isInvalidated,
    ).toBe(true);
    const txCalls = spy.mock.calls.filter(
      ([f]) =>
        JSON.stringify(f?.queryKey) ===
        JSON.stringify(finykKeys.monoWebhookTransactionsPrefix),
    );
    expect(txCalls).toHaveLength(1);
  });

  it("does not fetch when disabled", () => {
    const { result } = renderHook(
      () => useMonoBackfillProgress({ enabled: false }),
      { wrapper: makeWrapper() },
    );

    expect(result.current.progress).toBeNull();
    expect(result.current.isIdle).toBe(true);
    expect(mockedProgress).not.toHaveBeenCalled();
  });

  it("піднімає епоху історії при завершенні, при новому прогоні і при failed", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const e0 = getMonoHistoryEpoch();
    mockedProgress.mockResolvedValue(
      idleSnapshot({
        status: "completed",
        startedAt: "2026-02-01T10:00:00.000Z",
        completedAt: "2026-02-01T10:05:00.000Z",
      }),
    );
    const { result } = renderHook(() => useMonoBackfillProgress(), { wrapper });
    await waitFor(() => expect(result.current.isCompleted).toBe(true));
    await waitFor(() => expect(getMonoHistoryEpoch()).toBe(e0 + 1));

    // Другий прогін з новим startedAt.
    mockedProgress.mockResolvedValue(
      idleSnapshot({
        status: "completed",
        startedAt: "2026-02-02T10:00:00.000Z",
        completedAt: "2026-02-02T10:05:00.000Z",
      }),
    );
    await act(async () => {
      await client.invalidateQueries({
        queryKey: finykKeys.monoBackfillProgress,
      });
    });
    await waitFor(() => expect(getMonoHistoryEpoch()).toBe(e0 + 2));

    // failed теж сигналізує.
    mockedProgress.mockResolvedValue(
      idleSnapshot({
        status: "failed",
        startedAt: "2026-02-03T10:00:00.000Z",
        lastError: "x",
      }),
    );
    await act(async () => {
      await client.invalidateQueries({
        queryKey: finykKeys.monoBackfillProgress,
      });
    });
    await waitFor(() => expect(result.current.isFailed).toBe(true));
    await waitFor(() => expect(getMonoHistoryEpoch()).toBe(e0 + 3));
  });
});
