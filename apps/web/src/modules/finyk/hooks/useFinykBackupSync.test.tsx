// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { ReactNode } from "react";

vi.mock("../hubRoutineSync", () => ({
  notifyFinykRoutineCalendarSync: vi.fn(),
}));

import { notifyFinykRoutineCalendarSync } from "../hubRoutineSync";
import { useFinykBackupSync } from "./useFinykBackupSync";
import type { FinykStorageSlots } from "./useFinykStorageSlots";

function makeSlots(initial: Partial<Record<string, unknown>> = {}) {
  const state: Record<string, unknown> = {
    budgets: [],
    subscriptions: [],
    manualAssets: [],
    manualDebts: [],
    receivables: [],
    hiddenAccounts: [],
    hiddenTxIds: [],
    monthlyPlan: { income: "", expense: "", savings: "" },
    txCategories: {},
    txSplits: {},
    monoDebtLinkedTxIds: {},
    networthHistory: [],
    customCategories: [],
    dismissedRecurring: [],
    ...initial,
  };
  const setter = (key: string) => (next: unknown) => {
    state[key] =
      typeof next === "function"
        ? (next as (prev: unknown) => unknown)(state[key])
        : next;
  };
  const slots = {
    budgets: state["budgets"],
    setBudgets: setter("budgets"),
    subscriptions: state["subscriptions"],
    setSubscriptions: setter("subscriptions"),
    manualAssets: state["manualAssets"],
    setManualAssets: setter("manualAssets"),
    manualDebts: state["manualDebts"],
    setManualDebts: setter("manualDebts"),
    receivables: state["receivables"],
    setReceivables: setter("receivables"),
    hiddenAccounts: state["hiddenAccounts"],
    setHiddenAccounts: setter("hiddenAccounts"),
    hiddenTxIds: state["hiddenTxIds"],
    setHiddenTxIds: setter("hiddenTxIds"),
    monthlyPlan: state["monthlyPlan"],
    setMonthlyPlan: setter("monthlyPlan"),
    txCategories: state["txCategories"],
    setTxCategories: setter("txCategories"),
    txSplits: state["txSplits"],
    setTxSplits: setter("txSplits"),
    monoDebtLinkedTxIds: state["monoDebtLinkedTxIds"],
    setMonoDebtLinkedTxIds: setter("monoDebtLinkedTxIds"),
    networthHistory: state["networthHistory"],
    setNetworthHistory: setter("networthHistory"),
    customCategories: state["customCategories"],
    setCustomCategories: setter("customCategories"),
    dismissedRecurring: state["dismissedRecurring"],
    setDismissedRecurring: setter("dismissedRecurring"),
  } as unknown as FinykStorageSlots;
  return { slots, state };
}

function render(slots: FinykStorageSlots, initialEntries = ["/finyk/assets"]) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <MemoryRouter initialEntries={initialEntries}>{children}</MemoryRouter>
  );
  const { result } = renderHook(() => useFinykBackupSync(slots), {
    wrapper,
  });
  return { result };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("applyData", () => {
  it("applies every present field and notifies the calendar sync", () => {
    const { slots, state } = makeSlots();
    const { result } = render(slots);
    result.current.applyData({
      budgets: [{ id: "b" }],
      subscriptions: [{ id: "s" }],
      manualAssets: [{ id: "a" }],
      manualDebts: [{ id: "d" }],
      receivables: [{ id: "r" }],
      hiddenAccounts: ["h"],
      hiddenTxIds: ["t"],
      monthlyPlan: { income: "1", expense: "2", savings: "3" },
      txCategories: { tx: "c" },
      txSplits: { tx: [] },
      monoDebtLinkedTxIds: { acc: ["t"] },
      networthHistory: [{ month: "2026-01", networth: 5 }],
      customCategories: [{ id: "cus", label: "X" }],
      dismissedRecurring: ["k"],
    } as never);

    expect(state["budgets"]).toEqual([{ id: "b" }]);
    expect(state["txCategories"]).toEqual({ tx: "c" });
    expect(state["dismissedRecurring"]).toEqual(["k"]);
    expect(notifyFinykRoutineCalendarSync).toHaveBeenCalled();
  });
});

describe("?sync= у URL (data-26)", () => {
  // Регресія аудиту 2026-10-01 (data-26): посилання `/finyk?sync=…` без
  // підтвердження підмінювало бюджети, план, категорії й приховані рахунки.
  // Приймач прибрано повністю: хук не має ні `loadFromUrl`, ні генератора
  // посилань, а сам параметр у URL нічого не змінює.
  it("не віддає loadFromUrl / generateSyncLink", () => {
    const { slots } = makeSlots();
    const { result } = render(slots);
    expect(result.current).not.toHaveProperty("loadFromUrl");
    expect(result.current).not.toHaveProperty("generateSyncLink");
  });

  it("не змінює жоден слот і не чіпає URL, коли в адресі є ?sync=", () => {
    const payload = btoa(
      encodeURIComponent(JSON.stringify({ v: 3, b: [], cc: [], a: [] })),
    );
    const { slots, state } = makeSlots({
      budgets: [{ id: "keep" }],
      customCategories: [{ id: "cc-keep" }],
    });
    render(slots, [`/finyk/budgets?sync=${encodeURIComponent(payload)}`]);
    expect(state["budgets"]).toEqual([{ id: "keep" }]);
    expect(state["customCategories"]).toEqual([{ id: "cc-keep" }]);
    expect(state["manualAssets"]).toEqual([]);
  });
});
