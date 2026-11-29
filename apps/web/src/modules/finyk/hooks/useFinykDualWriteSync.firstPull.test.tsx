// @vitest-environment jsdom
//
// P1, гейт першого pull: залогінений користувач без завершеного першого pull
// і без локального рядка prefs не відправляє `finyk_prefs` (порожній клієнт не
// затирає хмарні правила/готівку/план). Після pull зміна, що лишилась у
// слотах, іде як дельта проти знятої бази. Анонім не блокується.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";

vi.mock("../../../core/syncEngine/enqueueOutboxUpsert.js", () => ({
  enqueueOutboxUpsert: vi.fn().mockResolvedValue({ id: 1, inserted: true }),
}));
import { enqueueOutboxUpsert } from "../../../core/syncEngine/enqueueOutboxUpsert.js";

const activeUser = vi.hoisted(() => ({ id: "u-cloud" as string | null }));
vi.mock("../../../core/db/sqlite", async (orig) => ({
  ...(await orig<typeof import("../../../core/db/sqlite")>()),
  readActiveSqliteUserId: () => activeUser.id,
}));

import { installMemoryLocalStorage } from "../../../core/durability/__tests__/memoryLocalStorage.js";
import {
  __resetInitialPullStateForTests,
  markInitialPullComplete,
} from "../../../core/syncEngine/initialPullState";
import { clearFinykSqliteCache } from "../lib/sqliteReader.js";
import { __resetFinykSqliteReadGateForTests } from "../lib/sqliteReadGate.js";
import {
  __clearFinykDualWriteContextForTests,
  registerFinykDualWriteContext,
} from "../lib/sqliteWriter/index.js";
import {
  createTestSqlite,
  type TestSqliteHandle,
} from "../lib/sqliteWriter/__tests__/testSqlite.js";
import { mirrorFinykChatMonthlyPlan } from "../lib/sqliteWriter/chatBridge.js";
import { __resetDeferredFinykPrefsForTests } from "../lib/prefsWriteGate";
import { useFinykDualWriteSync } from "./useFinykDualWriteSync";
import type { FinykStorageSlots } from "./useFinykStorageSlots";

const USER_ID = "u-cloud";

function slots(over: Partial<Record<string, unknown>> = {}): FinykStorageSlots {
  return {
    storageReady: true,
    showBalance: true,
    hiddenAccounts: [],
    hiddenTxIds: [],
    budgets: [],
    subscriptions: [],
    manualAssets: [],
    manualDebts: [],
    receivables: [],
    customCategories: [],
    manualExpenses: [],
    txCategories: {},
    txSplits: {},
    monoDebtLinkedTxIds: {},
    networthHistory: [],
    monthlyPlan: { income: "", expense: "", savings: "" },
    excludedStatTxIds: [],
    dismissedRecurring: [],
    merchantRules: [],
    ...over,
  } as unknown as FinykStorageSlots;
}

const prefsOps = () =>
  vi
    .mocked(enqueueOutboxUpsert)
    .mock.calls.filter((c) => c[1]?.table === "finyk_prefs");

let handle: TestSqliteHandle;

beforeEach(async () => {
  installMemoryLocalStorage();
  handle = await createTestSqlite();
  __clearFinykDualWriteContextForTests();
  clearFinykSqliteCache();
  __resetFinykSqliteReadGateForTests();
  __resetInitialPullStateForTests();
  __resetDeferredFinykPrefsForTests();
  vi.mocked(enqueueOutboxUpsert).mockClear();
  activeUser.id = USER_ID;
  registerFinykDualWriteContext({
    getUserId: () => USER_ID,
    getMigrationClient: async () => handle.client,
    getNow: () => new Date().toISOString(),
  });
});

afterEach(() => {
  handle.close();
  __clearFinykDualWriteContextForTests();
  clearFinykSqliteCache();
  __resetInitialPullStateForTests();
});

describe("useFinykDualWriteSync: гейт першого pull для prefs", () => {
  it("до першого pull тумблер не йде в хмару; після pull іде дельтою лише showBalance", async () => {
    const { rerender } = renderHook(({ s }) => useFinykDualWriteSync(s), {
      initialProps: { s: slots() },
    });
    rerender({ s: slots({ showBalance: false }) });
    await new Promise((r) => setTimeout(r, 50));
    expect(prefsOps()).toHaveLength(0);

    act(() => {
      markInitialPullComplete(USER_ID, {});
    });
    await vi.waitFor(() => expect(prefsOps()).toHaveLength(1));
    const row = prefsOps()[0]![1].row;
    expect(row).toMatchObject({
      prefs_delta: { v: 1, scalars: { showBalance: false } },
    });
    // Правил/готівки/плану в дельті немає: їх серверне злиття не торкнеться.
    expect((row["prefs_delta"] as Record<string, unknown>)["rules"]).toBe(
      undefined,
    );
  });

  it("зміна плану з чату ДО першого pull не губиться: відкладається й іде дельтою після pull", async () => {
    await expect(
      mirrorFinykChatMonthlyPlan('{"income":"7000"}', "{}"),
    ).resolves.toBe(true);
    expect(prefsOps()).toHaveLength(0);

    act(() => {
      markInitialPullComplete(USER_ID, {});
    });
    await vi.waitFor(() => expect(prefsOps()).toHaveLength(1));
    expect(prefsOps()[0]![1].row).toMatchObject({
      prefs_delta: {
        v: 1,
        scalars: { monthlyPlanJson: '{"income":"7000"}' },
      },
    });
    const rows = await handle.client.all<{ monthly_plan_json: string }>(
      "SELECT monthly_plan_json FROM finyk_prefs",
    );
    expect(JSON.parse(rows[0]!.monthly_plan_json)).toEqual({ income: "7000" });
  });

  it("анонімний режим не блокується", async () => {
    activeUser.id = "local-anon";
    const { rerender } = renderHook(({ s }) => useFinykDualWriteSync(s), {
      initialProps: { s: slots() },
    });
    rerender({ s: slots({ showBalance: false }) });
    // local-anon не потрапляє в outbox (enqueue мок його не фільтрує), тож
    // перевіряємо локальний запис у SQLite.
    await vi.waitFor(async () => {
      const rows = await handle.client.all<{ show_balance: number }>(
        "SELECT show_balance FROM finyk_prefs",
      );
      expect(rows[0]?.show_balance).toBe(0);
    });
  });
});
