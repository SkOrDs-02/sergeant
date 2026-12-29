// @vitest-environment jsdom
// Нотатки до операцій переживають перезавантаження (аудит 2026-10-01, data-27):
// весь ланцюг `useStorage` -> `setTxNote` -> діф -> SQLite-писар -> outbox ->
// читач -> overlay нового монтування, на справжньому SQLite. LS при цьому
// нотаток НЕ пише: джерело правди - таблиця `finyk_tx_notes`.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import type { ReactNode } from "react";

vi.mock("../../../core/syncEngine/enqueueOutboxUpsert.js", () => ({
  enqueueOutboxUpsert: vi.fn().mockResolvedValue({ id: 1, inserted: true }),
}));
import { enqueueOutboxUpsert } from "../../../core/syncEngine/enqueueOutboxUpsert.js";

// Контекст дуалрайту реєструємо вручну (на реальному SQLite), бут-хуки глушимо.
vi.mock("./useFinykDualWriteBoot", () => ({
  useFinykDualWriteBoot: () => {},
}));
vi.mock("./useFinykSqliteReadBoot", () => ({
  useFinykSqliteReadBoot: () => {},
}));
vi.mock("./useFinykMonoMirrorBoot", () => ({
  useFinykMonoMirrorBoot: () => {},
}));

import {
  __clearFinykDualWriteContextForTests,
  afterFinykWrites,
  registerFinykDualWriteContext,
} from "../lib/sqliteWriter/index.js";
import {
  clearFinykSqliteCache,
  getCachedFinykSqliteState,
  refreshFinykSqliteState,
} from "../lib/sqliteReader";
import {
  __resetFinykSqliteReadGateForTests,
  notifyFinykSqliteCacheRefresh,
} from "../lib/sqliteReadGate";
import {
  createTestSqlite,
  type TestSqliteHandle,
} from "../lib/sqliteWriter/__tests__/testSqlite.js";
import { useSubscriptionRemoval } from "./useSubscriptionRemoval";
import { useStorage } from "./useStorage";

const USER = "u-notes";

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/finyk/transactions"]}>
        {children}
      </MemoryRouter>
    </QueryClientProvider>
  );
}

let handle: TestSqliteHandle;
let tick = 0;

beforeEach(async () => {
  localStorage.clear();
  handle = await createTestSqlite();
  __clearFinykDualWriteContextForTests();
  clearFinykSqliteCache();
  __resetFinykSqliteReadGateForTests();
  vi.mocked(enqueueOutboxUpsert).mockClear();
  tick = 0;
  registerFinykDualWriteContext({
    getUserId: () => USER,
    getMigrationClient: async () => handle.client,
    // Строго зростаючий годинник: кожен запис - новіший за попередній.
    getNow: () =>
      new Date(Date.UTC(2026, 9, 10, 10, 0, 0) + 1000 * ++tick).toISOString(),
  });
});

afterEach(() => {
  handle.close();
  __clearFinykDualWriteContextForTests();
  clearFinykSqliteCache();
  localStorage.clear();
});

const noteRows = () =>
  handle.client.all<{
    transaction_id: string;
    note: string;
    deleted_at: string | null;
  }>(`SELECT transaction_id, note, deleted_at FROM finyk_tx_notes`);

async function warmCache(): Promise<void> {
  await refreshFinykSqliteState(handle.client, USER);
  act(() => notifyFinykSqliteCacheRefresh());
}

describe("нотатки до операцій переживають reload", () => {
  it("setTxNote -> SQLite + outbox; новий mount після reload бачить нотатку; порожня = видалення", async () => {
    await warmCache();

    const first = renderHook(() => useStorage(), { wrapper });
    await waitFor(() => expect(first.result.current.storageReady).toBe(true));

    act(() => first.result.current.setTxNote("tx-1", "  кава з Олею  "));
    await waitFor(() =>
      expect(getCachedFinykSqliteState().txNotes).toEqual({
        "tx-1": "кава з Олею",
      }),
    );
    first.unmount();

    // У БД - рядок, у чергу синку - insert; LS нотаток не пишеться.
    expect(await noteRows()).toEqual([
      { transaction_id: "tx-1", note: "кава з Олею", deleted_at: null },
    ]);
    const noteCalls = vi
      .mocked(enqueueOutboxUpsert)
      .mock.calls.filter(([, input]) => input.table === "finyk_tx_notes");
    expect(noteCalls.map(([, input]) => [input.op, input.row])).toEqual([
      [
        "insert",
        { user_id: USER, transaction_id: "tx-1", note: "кава з Олею" },
      ],
    ]);
    expect(localStorage.getItem("finyk_tx_notes")).toBeNull();

    // «Перезавантаження»: кеш і гейт чисті, SQLite лишається.
    clearFinykSqliteCache();
    __resetFinykSqliteReadGateForTests();
    const second = renderHook(() => useStorage(), { wrapper });
    expect(second.result.current.txNotes).toEqual({});
    await refreshFinykSqliteState(handle.client, USER);
    act(() => notifyFinykSqliteCacheRefresh());
    await waitFor(() =>
      expect(second.result.current.txNotes).toEqual({ "tx-1": "кава з Олею" }),
    );

    // Порожня нотатка = soft-delete і tombstone-оп у черзі.
    act(() => second.result.current.setTxNote("tx-1", "   "));
    await waitFor(() =>
      expect(getCachedFinykSqliteState().txNotes).toEqual({}),
    );
    const rows = await noteRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.deleted_at).not.toBeNull();
    const ops = vi
      .mocked(enqueueOutboxUpsert)
      .mock.calls.filter(([, input]) => input.table === "finyk_tx_notes")
      .map(([, input]) => input.op);
    expect(ops).toEqual(["insert", "delete"]);
    second.unmount();
  });
});

describe("повернення ручного запису з тоста після переходу в хаб", () => {
  const expense = {
    id: "mx-coffee",
    description: "Кава",
    amount: 25,
    category: "food",
    account: "cash",
    date: "2026-10-10T10:00:00.000Z",
    kind: "expense",
  } as const;
  it.each(["manualDebts", "receivables"] as const)(
    "скасування доданого платежу з хаба видаляє його та зв’язок із %s",
    async (field) => {
      await warmCache();
      const first = renderHook(() => useStorage(), { wrapper });
      await waitFor(() => expect(first.result.current.storageReady).toBe(true));
      const storage = first.result.current;
      const key = "manual_" + expense.id;
      act(() => {
        storage.addManualExpense({
          ...expense,
          kind: field === "manualDebts" ? "expense" : "income",
        });
        const set =
          field === "manualDebts"
            ? storage.setManualDebts
            : storage.setReceivables;
        set([
          {
            id: "loan",
            amount: 100,
            linkedTxIds: [key],
            txLinks: { [key]: { role: "payment", amount: 25 } },
          },
        ]);
      });
      await waitFor(() =>
        expect(getCachedFinykSqliteState()[field][0]?.linkedTxIds).toEqual([
          key,
        ]),
      );
      first.unmount();
      storage.removeManualExpense(expense.id);
      await waitFor(() =>
        expect(getCachedFinykSqliteState().manualExpenses).toEqual([]),
      );
      clearFinykSqliteCache();
      await warmCache();
      const current = getCachedFinykSqliteState();
      expect(current.manualExpenses).toEqual([]);
      expect(current[field][0]?.amount).toBe(100);
      expect(current[field][0]?.linkedTxIds ?? []).toEqual([]);
      expect(current[field][0]?.txLinks ?? {}).toEqual({});
      const ops = vi
        .mocked(enqueueOutboxUpsert)
        .mock.calls.filter(
          ([, input]) => input.table === "finyk_manual_expenses",
        )
        .map(([, input]) => input.op);
      expect(ops).toEqual(["insert", "delete"]);
    },
  );
  it.each(["manualDebts", "receivables"] as const)(
    "скасування привʼязки з хаба знімає її з %s і лишає інші правки",
    async (field) => {
      await warmCache();
      const type = field === "manualDebts" ? "debt" : "receivable";
      const first = renderHook(() => useStorage(), { wrapper });
      await waitFor(() => expect(first.result.current.storageReady).toBe(true));
      const storage = first.result.current;
      act(() => {
        const set =
          field === "manualDebts"
            ? storage.setManualDebts
            : storage.setReceivables;
        set([{ id: "loan", amount: 100, name: "Саша" }]);
      });
      act(() => {
        storage.dismissDebtPaymentSuggestion("loan", "other", type);
        storage.dismissDebtPaymentSuggestion("loan", "other", type);
        storage.setLinkedTxRole("loan", "bank1", type, "payment", 40);
      });
      await waitFor(() =>
        expect(getCachedFinykSqliteState()[field][0]?.txLinks).toEqual({
          bank1: { role: "payment", amount: 40 },
        }),
      );
      first.unmount();
      storage.setLinkedTxRole("loan", "bank1", type, null);
      await waitFor(() =>
        expect(getCachedFinykSqliteState()[field][0]?.linkedTxIds).toEqual([]),
      );
      clearFinykSqliteCache();
      await warmCache();
      expect(getCachedFinykSqliteState()[field][0]).toMatchObject({
        name: "Саша",
        amount: 100,
        linkedTxIds: [],
        txLinks: {},
        autoLinkDismissedTxIds: ["other"],
      });
    },
  );
  it.each(["early", "owner", "changed"] as const)(
    "враховує чергу, власника і новішу версію під час скасування (%s)",
    async (mode) => {
      await warmCache();
      const first = renderHook(() => useStorage(), { wrapper });
      await waitFor(() => expect(first.result.current.storageReady).toBe(true));
      const storage = first.result.current;
      act(() => {
        storage.addManualExpense(expense);
      });
      if (mode === "changed") {
        act(() => {
          first.result.current.editManualExpense(expense.id, { amount: 40 });
        });
      }
      first.unmount();
      if (mode === "owner") await afterFinykWrites(() => {});
      storage.removeManualExpense(expense.id);
      const unregister =
        mode === "owner"
          ? registerFinykDualWriteContext({
              getUserId: () => "u-other",
              getMigrationClient: async () => handle.client,
              getNow: () => "2026-10-12T00:00:00Z",
            })
          : undefined;
      try {
        // Перша межа — обробник повернення, друга — поставлене ним видалення.
        await afterFinykWrites(() => {});
        await afterFinykWrites(() => {});
        const ops = vi
          .mocked(enqueueOutboxUpsert)
          .mock.calls.filter(
            ([, input]) => input.table === "finyk_manual_expenses",
          )
          .map(([, input]) => input.op);
        expect(ops.filter((op) => op === "delete")).toHaveLength(
          mode === "early" ? 1 : 0,
        );
        expect(
          getCachedFinykSqliteState().manualExpenses.map((e) => e.amount),
        ).toEqual(mode === "early" ? [] : [mode === "changed" ? 40 : 25]);
      } finally {
        unregister?.();
      }
    },
  );
  it("після розмонтування зберігає той самий запис у SQLite та черзі синхронізації", async () => {
    await warmCache();
    const first = renderHook(() => useStorage(), { wrapper });
    await waitFor(() => expect(first.result.current.storageReady).toBe(true));
    act(() => {
      first.result.current.addManualExpense(expense);
    });
    await waitFor(() =>
      expect(getCachedFinykSqliteState().manualExpenses).toEqual([expense]),
    );
    const storage = first.result.current;
    act(() => {
      storage.removeManualExpense(expense.id);
    });
    await waitFor(() =>
      expect(getCachedFinykSqliteState().manualExpenses).toEqual([]),
    );
    first.unmount();

    act(() => {
      storage.restoreManualExpense(expense);
    });
    await waitFor(() =>
      expect(getCachedFinykSqliteState().manualExpenses).toEqual([expense]),
    );
    const ops = vi
      .mocked(enqueueOutboxUpsert)
      .mock.calls.filter(([, input]) => input.table === "finyk_manual_expenses")
      .map(([, input]) => input.op);
    expect(ops).toEqual(["insert", "delete", "insert"]);
    clearFinykSqliteCache();
    await warmCache();
    expect(getCachedFinykSqliteState().manualExpenses).toEqual([expense]);
  });

  it("не переносить видалену витрату до іншого облікового запису", async () => {
    await warmCache();
    const first = renderHook(() => useStorage(), { wrapper });
    await waitFor(() => expect(first.result.current.storageReady).toBe(true));
    act(() => {
      first.result.current.addManualExpense(expense);
    });
    await waitFor(() =>
      expect(getCachedFinykSqliteState().manualExpenses).toEqual([expense]),
    );
    const storage = first.result.current;
    act(() => {
      storage.removeManualExpense(expense.id);
    });
    await waitFor(() =>
      expect(getCachedFinykSqliteState().manualExpenses).toEqual([]),
    );
    first.unmount();
    const nextUser = vi.fn(async () => handle.client);
    const unregister = registerFinykDualWriteContext({
      getUserId: () => "u-other",
      getMigrationClient: nextUser,
      getNow: () => "2026-10-12T00:00:00Z",
    });
    storage.restoreManualExpense(expense);
    // Наступний запис у тій самій черзі є бар’єром для попередніх.
    unregister();
    const second = renderHook(() => useStorage(), { wrapper });
    await waitFor(() => expect(second.result.current.storageReady).toBe(true));
    act(() => {
      second.result.current.setTxNote("tx-other", "бар’єр");
    });
    await waitFor(() =>
      expect(getCachedFinykSqliteState().txNotes["tx-other"]).toBe("бар’єр"),
    );
    expect(nextUser).not.toHaveBeenCalled();
    second.unmount();
  });

  it("повертає всю групу понад ліміт стешу та зберігає новішу суму спільного боргу", async () => {
    await warmCache();
    const first = renderHook(() => useStorage(), { wrapper });
    await waitFor(() => expect(first.result.current.storageReady).toBe(true));
    const group = Array.from({ length: 21 }, (_, index) => ({
      ...expense,
      id: "entry-" + index,
    }));
    const keys = ["manual_entry-19", "manual_entry-20"];
    act(() => {
      first.result.current.setManualExpenses(group);
      first.result.current.setManualDebts([
        {
          id: "loan",
          amount: 100,
          linkedTxIds: keys,
          txLinks: Object.fromEntries(
            keys.map((key) => [key, { role: "payment" as const, amount: 25 }]),
          ),
        },
      ]);
    });
    await waitFor(() =>
      expect(getCachedFinykSqliteState().manualExpenses).toHaveLength(
        group.length,
      ),
    );
    const storage = first.result.current;
    const remove = () =>
      group.map((record) => ({
        record,
        links: storage.removeManualExpense(record.id),
      }));
    let removed: ReturnType<typeof remove> = [];
    act(() => {
      removed = remove();
    });
    await waitFor(() =>
      expect(getCachedFinykSqliteState().manualExpenses).toEqual([]),
    );
    first.unmount();

    const second = renderHook(() => useStorage(), { wrapper });
    await waitFor(() => expect(second.result.current.storageReady).toBe(true));
    act(() => {
      second.result.current.setManualDebts([{ id: "loan", amount: 150 }]);
    });
    await waitFor(() =>
      expect(getCachedFinykSqliteState().manualDebts[0]?.amount).toBe(150),
    );
    second.unmount();

    for (const { record, links } of removed)
      storage.addManualExpense(record, links);
    await waitFor(
      () =>
        expect(getCachedFinykSqliteState().manualDebts[0]?.linkedTxIds).toEqual(
          keys,
        ),
      { timeout: 5000 },
    );
    expect(getCachedFinykSqliteState().manualDebts[0]?.amount).toBe(150);
    expect(
      getCachedFinykSqliteState()
        .manualExpenses.map((e) => e.id)
        .sort(),
    ).toEqual(group.map((e) => e.id).sort());
  });
});

it.each(["restore", "changed", "owner"] as const)(
  "повернення підписки після виходу в хаб (%s)",
  async (mode) => {
    await warmCache();
    const sub = {
      id: "sub",
      name: "Хмара",
      keyword: "cloud",
      currency: "UAH",
      billingDay: 15,
      period: "quarterly",
      billingMonth: 3,
    };
    const first = renderHook(
      () => {
        const storage = useStorage();
        const remove = useSubscriptionRemoval(storage.setSubscriptions);
        return { storage, remove };
      },
      { wrapper },
    );
    await waitFor(() =>
      expect(first.result.current.storage.storageReady).toBe(true),
    );
    act(() => first.result.current.storage.setSubscriptions([sub]));
    await waitFor(() =>
      expect(getCachedFinykSqliteState().subscriptions).toMatchObject([sub]),
    );
    let undo!: () => void;
    act(() => {
      undo = first.result.current.remove(sub, 0);
    });
    if (mode === "changed") {
      act(() =>
        first.result.current.storage.setSubscriptions([
          { ...sub, name: "Нова" },
        ]),
      );
    }
    first.unmount();
    const unregister =
      mode === "owner"
        ? registerFinykDualWriteContext({
            getUserId: () => "u-other",
            getMigrationClient: async () => handle.client,
            getNow: () => "2026-10-12T00:00:00Z",
          })
        : undefined;
    try {
      undo();
      await afterFinykWrites(() => {});
      await afterFinykWrites(() => {});
      clearFinykSqliteCache();
      await warmCache();
      expect(getCachedFinykSqliteState().subscriptions).toMatchObject(
        mode === "owner"
          ? []
          : [{ ...sub, name: mode === "changed" ? "Нова" : "Хмара" }],
      );
      if (mode === "owner") {
        await refreshFinykSqliteState(handle.client, "u-other");
        expect(getCachedFinykSqliteState().subscriptions).toEqual([]);
      }
    } finally {
      unregister?.();
    }
  },
);
