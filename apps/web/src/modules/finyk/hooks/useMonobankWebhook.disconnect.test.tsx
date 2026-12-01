// @vitest-environment jsdom
/**
 * Відключення Monobank з вибором долі даних (рішення власника 2026-11-29),
 * сторона хука: правило «інший пристрій», стан «банк відключено · дані
 * станом на …» і 409 `MONO_HISTORY_FROM_OTHER_CLIENT` при підключенні.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { apiQueryKeys } from "@sergeant/api-client/react";
import type { Transaction } from "@sergeant/finyk-domain/domain/types";

const api = vi.hoisted(() => ({
  syncState: vi.fn(),
  accounts: vi.fn(),
  jars: vi.fn(),
  transactions: vi.fn(),
  connect: vi.fn(),
  disconnect: vi.fn(),
  deleteData: vi.fn(),
  backfill: vi.fn(),
}));
vi.mock("@shared/api", async () => {
  const actual =
    await vi.importActual<typeof import("@shared/api")>("@shared/api");
  return { ...actual, monoWebhookApi: api };
});

vi.mock("../../../core/observability/analytics", () => ({
  trackEvent: vi.fn(),
  ANALYTICS_EVENTS: {
    BANK_CONNECT_STARTED: "bank_connect_started",
    BANK_CONNECT_SUCCESS: "bank_connect_success",
  },
}));

vi.mock("../../../core/db/sqlite", () => ({
  getSqliteDb: async () => ({ migrationClient: () => ({}) }),
}));
vi.mock("../lib/clientMigrate", () => ({ migrateFinyk: vi.fn() }));

const flow = vi.hoisted(() => ({
  purgeLocalMonoMirror: vi.fn(),
  deleteMonoBankHistory: vi.fn(),
}));
vi.mock("../lib/monoDisconnectFlow", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../lib/monoDisconnectFlow")>();
  return {
    ...actual,
    purgeLocalMonoMirror: flow.purgeLocalMonoMirror,
    deleteMonoBankHistory: flow.deleteMonoBankHistory,
  };
});

import { ApiError } from "@shared/api";
import {
  __setFinykMonoMirrorCacheForTests,
  clearFinykMonoMirrorCache,
} from "../lib/monoMirrorReader";
import { useMonobankWebhook } from "./useMonobankWebhook";

const UID = "user-1";
// 2026-06-10 12:00:00 UTC, секунди (формат поля `time` у Transaction).
const LAST_TX_SECONDS = Date.UTC(2026, 5, 10, 12, 0, 0) / 1000;

function mirrorTx(id: string, time: number): Transaction {
  return {
    id,
    amount: -100,
    date: "2026-06-10",
    categoryId: "default",
    type: "expense",
    source: "mono",
    time,
    description: "Test",
    mcc: 0,
    accountId: "acc-1",
    manual: false,
    _source: "mono",
    _accountId: "acc-1",
    _manual: false,
  } as Transaction;
}

function seedMirror() {
  __setFinykMonoMirrorCacheForTests({
    transactions: [
      mirrorTx("old", LAST_TX_SECONDS - 86_400),
      mirrorTx("new", LAST_TX_SECONDS),
    ],
  });
}

function disconnectedState(extra: Record<string, unknown> = {}) {
  return {
    status: "disconnected",
    webhookActive: false,
    lastEventAt: null,
    lastBackfillAt: null,
    accountsCount: 0,
    ...extra,
  };
}

let queryClient: QueryClient;
function wrapper({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  clearFinykMonoMirrorCache();
  flow.purgeLocalMonoMirror.mockResolvedValue(undefined);
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  queryClient.setQueryData(apiQueryKeys.me.current(), { user: { id: UID } });
});

afterEach(() => {
  queryClient.clear();
  clearFinykMonoMirrorCache();
});

describe("інший пристрій: історію видалили деінде", () => {
  it("hasStoredHistory === false і дзеркало непорожнє: дзеркало чиститься", async () => {
    seedMirror();
    api.syncState.mockResolvedValue(
      disconnectedState({ hasStoredHistory: false }),
    );

    renderHook(() => useMonobankWebhook(), { wrapper });

    await waitFor(() =>
      expect(flow.purgeLocalMonoMirror).toHaveBeenCalledTimes(1),
    );
    expect(flow.purgeLocalMonoMirror).toHaveBeenCalledWith(queryClient, UID);
  });

  it("hasStoredHistory відсутнє (старий сервер): нічого не чиститься", async () => {
    seedMirror();
    api.syncState.mockResolvedValue(disconnectedState());

    const { result } = renderHook(() => useMonobankWebhook(), { wrapper });
    await waitFor(() => expect(result.current.webhookSyncState).not.toBeNull());

    expect(flow.purgeLocalMonoMirror).not.toHaveBeenCalled();
  });

  it("hasStoredHistory === true: історія на сервері, дзеркало лишається", async () => {
    seedMirror();
    api.syncState.mockResolvedValue(
      disconnectedState({ hasStoredHistory: true }),
    );

    const { result } = renderHook(() => useMonobankWebhook(), { wrapper });
    await waitFor(() => expect(result.current.webhookSyncState).not.toBeNull());

    expect(flow.purgeLocalMonoMirror).not.toHaveBeenCalled();
  });

  it("дзеркало порожнє: чистити нічого", async () => {
    api.syncState.mockResolvedValue(
      disconnectedState({ hasStoredHistory: false }),
    );

    const { result } = renderHook(() => useMonobankWebhook(), { wrapper });
    await waitFor(() => expect(result.current.webhookSyncState).not.toBeNull());

    expect(flow.purgeLocalMonoMirror).not.toHaveBeenCalled();
  });

  it("підключений банк із дзеркалом не чиститься", async () => {
    seedMirror();
    api.syncState.mockResolvedValue({
      status: "active",
      webhookActive: true,
      lastEventAt: null,
      lastBackfillAt: null,
      accountsCount: 1,
      hasStoredHistory: false,
    });
    api.accounts.mockResolvedValue([]);
    api.jars.mockResolvedValue([]);
    api.transactions.mockResolvedValue({ data: [], nextCursor: null });

    const { result } = renderHook(() => useMonobankWebhook(), { wrapper });
    await waitFor(() => expect(result.current.webhookSyncState).not.toBeNull());

    expect(flow.purgeLocalMonoMirror).not.toHaveBeenCalled();
  });
});

describe("стан «банк відключено · дані станом на …»", () => {
  it("відключено + дзеркало лишилось: bankDisconnectedWithHistory і дата останньої операції", async () => {
    seedMirror();
    api.syncState.mockResolvedValue(disconnectedState());

    const { result } = renderHook(() => useMonobankWebhook(), { wrapper });

    await waitFor(() =>
      expect(result.current.bankDisconnectedWithHistory).toBe(true),
    );
    expect(result.current.historyAsOf?.getTime()).toBe(LAST_TX_SECONDS * 1000);
    // Операції лишаються видимими через overlay дзеркала.
    expect(result.current.transactions).toHaveLength(2);
  });

  it("відключено без жодної історії: стан не показується", async () => {
    api.syncState.mockResolvedValue(
      disconnectedState({ hasStoredHistory: false }),
    );

    const { result } = renderHook(() => useMonobankWebhook(), { wrapper });
    await waitFor(() => expect(result.current.webhookSyncState).not.toBeNull());

    expect(result.current.bankDisconnectedWithHistory).toBe(false);
  });

  it("відключено, історія лише на сервері (hasStoredHistory === true): стан показується", async () => {
    api.syncState.mockResolvedValue(
      disconnectedState({ hasStoredHistory: true }),
    );

    const { result } = renderHook(() => useMonobankWebhook(), { wrapper });

    await waitFor(() =>
      expect(result.current.bankDisconnectedWithHistory).toBe(true),
    );
  });
});

describe("підключення: 409 MONO_HISTORY_FROM_OTHER_CLIENT", () => {
  function conflictError() {
    return new ApiError({
      kind: "http",
      message: "conflict",
      status: 409,
      url: "/api/mono/connect",
      body: {
        code: "MONO_HISTORY_FROM_OTHER_CLIENT",
        error: "На акаунті лишилась історія іншого підключення Monobank.",
      },
    });
  }

  it("діалог → видалення → повторний connect з тим самим токеном", async () => {
    api.syncState.mockResolvedValue(disconnectedState());
    api.connect
      .mockRejectedValueOnce(conflictError())
      .mockResolvedValueOnce({ status: "active", accountsCount: 1 });
    flow.deleteMonoBankHistory.mockResolvedValue({ ok: true });

    const { result } = renderHook(() => useMonobankWebhook(), { wrapper });

    await act(async () => {
      await result.current.connect("tok-12345678901");
    });
    expect(result.current.foreignHistoryConflict).toBe(true);
    // Це не мережа й не токен: жодного помилкового банера.
    expect(result.current.error).toBe("");
    expect(result.current.authError).toBe("");

    await act(async () => {
      await result.current.resolveForeignHistory();
    });

    expect(flow.deleteMonoBankHistory).toHaveBeenCalledTimes(1);
    expect(api.connect).toHaveBeenCalledTimes(2);
    expect(api.connect.mock.calls[1]?.[0]).toBe("tok-12345678901");
    // Видалення передує повторному підключенню.
    const deleteOrder = flow.deleteMonoBankHistory.mock.invocationCallOrder[0];
    const secondConnectOrder = api.connect.mock.invocationCallOrder[1];
    expect(deleteOrder).toBeLessThan(secondConnectOrder ?? 0);
    expect(result.current.foreignHistoryConflict).toBe(false);
  });

  it("«Скасувати»: токен забувається, повторного connect нема", async () => {
    api.syncState.mockResolvedValue(disconnectedState());
    api.connect.mockRejectedValueOnce(conflictError());

    const { result } = renderHook(() => useMonobankWebhook(), { wrapper });
    await act(async () => {
      await result.current.connect("tok-12345678901");
    });
    expect(result.current.foreignHistoryConflict).toBe(true);

    act(() => result.current.dismissForeignHistory());
    await act(async () => {
      await result.current.resolveForeignHistory();
    });

    expect(result.current.foreignHistoryConflict).toBe(false);
    expect(flow.deleteMonoBankHistory).not.toHaveBeenCalled();
    expect(api.connect).toHaveBeenCalledTimes(1);
  });

  it("видалення не вдалось (404 старого сервера): повідомлення з дією, повторного connect нема", async () => {
    api.syncState.mockResolvedValue(disconnectedState());
    api.connect.mockRejectedValueOnce(conflictError());
    const { MonoFlowError } = await import("../lib/monoDisconnectFlow");
    flow.deleteMonoBankHistory.mockRejectedValue(
      new MonoFlowError("delete", "unsupported"),
    );

    const { result } = renderHook(() => useMonobankWebhook(), { wrapper });
    await act(async () => {
      await result.current.connect("tok-12345678901");
    });
    await act(async () => {
      await result.current.resolveForeignHistory();
    });

    expect(result.current.error).toBe(
      "Видалення історії ще недоступне. Спробуй трохи пізніше.",
    );
    expect(api.connect).toHaveBeenCalledTimes(1);
    expect(result.current.foreignHistoryConflict).toBe(true);
  });
});
