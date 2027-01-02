// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import type { Dispatch, SetStateAction } from "react";

vi.mock("../../../core/observability/analytics", () => ({
  trackEvent: vi.fn(),
  ANALYTICS_EVENTS: {
    EXPENSE_ADDED: "expense_added",
    EXPENSE_DELETED: "expense_deleted",
    INCOME_ADDED: "income_added",
    INCOME_DELETED: "income_deleted",
    FIRST_EXPENSE_ADDED: "first_expense_added",
  },
}));

vi.mock("../hubRoutineSync", () => ({
  notifyFinykRoutineCalendarSync: vi.fn(),
}));

import { trackEvent } from "../../../core/observability/analytics";
import { notifyFinykRoutineCalendarSync } from "../hubRoutineSync";
import { useFinykStorageMutations } from "./useFinykStorageMutations";
import { __resetHubBusForTests, onHubBus } from "@shared/lib/modules/hubBus";
import type { FinykStorageSlots } from "./useFinykStorageSlots";

/**
 * Build a fake slots bundle whose setters maintain a mutable `state`
 * object, mirroring `useState` semantics (supporting both value and
 * updater-fn forms). Returns the slots plus a `state` snapshot getter.
 */
function makeSlots(initial: Partial<Record<string, unknown>> = {}) {
  const state: Record<string, unknown> = {
    budgets: [],
    subscriptions: [],
    manualDebts: [],
    receivables: [],
    hiddenAccounts: [],
    hiddenTxIds: [],
    txCategories: {},
    txNotes: {},
    txSplits: {},
    monoDebtLinkedTxIds: {},
    customCategories: [],
    manualExpenses: [],
    excludedStatTxIds: [],
    dismissedRecurring: [],
    ...initial,
  };

  function makeSetter<T>(key: string): Dispatch<SetStateAction<T>> {
    return (next) => {
      const prev = state[key] as T;
      state[key] =
        typeof next === "function" ? (next as (p: T) => T)(prev) : (next as T);
    };
  }

  const slots = {
    budgets: state["budgets"],
    setBudgets: makeSetter("budgets"),
    subscriptions: state["subscriptions"],
    setSubscriptions: makeSetter("subscriptions"),
    manualDebts: state["manualDebts"],
    setManualDebts: makeSetter("manualDebts"),
    receivables: state["receivables"],
    setReceivables: makeSetter("receivables"),
    hiddenAccounts: state["hiddenAccounts"],
    setHiddenAccounts: makeSetter("hiddenAccounts"),
    hiddenTxIds: state["hiddenTxIds"],
    setHiddenTxIds: makeSetter("hiddenTxIds"),
    txCategories: state["txCategories"],
    txSplits: state["txSplits"],
    customCategories: state["customCategories"],
    setTxCategories: makeSetter("txCategories"),
    setTxNotes: makeSetter("txNotes"),
    setTxSplits: makeSetter("txSplits"),
    setMonoDebtLinkedTxIds: makeSetter("monoDebtLinkedTxIds"),
    setCustomCategories: makeSetter("customCategories"),
    manualExpenses: state["manualExpenses"],
    setManualExpenses: makeSetter("manualExpenses"),
    excludedStatTxIds: state["excludedStatTxIds"],
    setExcludedStatTxIds: makeSetter("excludedStatTxIds"),
    setDismissedRecurring: makeSetter("dismissedRecurring"),
  } as unknown as FinykStorageSlots;

  return { slots, state };
}

function renderMutations(slots: FinykStorageSlots) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const invalidateSpy = vi.spyOn(client, "invalidateQueries");
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(() => useFinykStorageMutations(slots), {
    wrapper,
  });
  return { result, invalidateSpy };
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
});

describe("addManualExpense → автовідмітка звички (Рутина, 2026-11-18)", () => {
  function listen() {
    __resetHubBusForTests();
    const events: unknown[] = [];
    onHubBus("routineAutoMark", (d) => events.push(d));
    return events;
  }

  it("ручна витрата людини → одна подія з днем витрати за годинником пристрою", () => {
    const events = listen();
    const { slots } = makeSlots();
    const { result } = renderMutations(slots);

    result.current.addManualExpense(
      { amount: 120, date: "2026-11-18" },
      undefined,
      { userAction: true },
    );

    expect(events).toEqual([{ source: "finyk_expense", dayKey: "2026-11-18" }]);
  });

  it("ISO-дата → день за локальним годинником пристрою (ADR-0078)", () => {
    const events = listen();
    const { slots } = makeSlots();
    const { result } = renderMutations(slots);
    const date = new Date(2026, 10, 18, 23, 30).toISOString();

    result.current.addManualExpense({ amount: 120, date }, undefined, {
      userAction: true,
    });

    expect(events).toEqual([{ source: "finyk_expense", dayKey: "2026-11-18" }]);
  });

  it("надходження → події немає", () => {
    const events = listen();
    const { slots } = makeSlots();
    const { result } = renderMutations(slots);

    result.current.addManualExpense(
      { amount: 5000, kind: "income", date: "2026-11-18" },
      undefined,
      { userAction: true },
    );

    expect(events).toEqual([]);
  });

  it("імпорт, чек Сільпо, undo (без позначки дії людини) → події немає", () => {
    const events = listen();
    const { slots } = makeSlots();
    const { result } = renderMutations(slots);

    result.current.addManualExpense({ amount: 120, date: "2026-11-18" });
    result.current.restoreManualExpense({
      id: "mx_old",
      amount: 120,
      date: "2026-11-18",
    });

    expect(events).toEqual([]);
  });

  it("збій запису → події немає", () => {
    const events = listen();
    const { slots } = makeSlots();
    (slots as { setManualExpenses: unknown }).setManualExpenses = () => {
      throw new Error("quota");
    };
    const { result } = renderMutations(slots);

    expect(() =>
      result.current.addManualExpense(
        { amount: 120, date: "2026-11-18" },
        undefined,
        { userAction: true },
      ),
    ).toThrow("quota");
    expect(events).toEqual([]);
  });
});

describe("addManualExpense", () => {
  it("creates an entry with defaults and prepends it", () => {
    const { slots, state } = makeSlots();
    const { result, invalidateSpy } = renderMutations(slots);

    const entry = result.current.addManualExpense({ amount: 1250 });

    expect(entry.amount).toBe(1250);
    expect(entry.category).toBe("other");
    expect(typeof entry.id).toBe("string");
    expect(state["manualExpenses"]).toHaveLength(1);
    expect(invalidateSpy).toHaveBeenCalled();
    expect(trackEvent).toHaveBeenCalledWith(
      "expense_added",
      expect.objectContaining({ category: "other", source: "manual" }),
    );
  });

  // Аудит data-01: id був `Date.now().toString()` — передбачуваний, збігається
  // з чужим рядком на глобальному PK `finyk_manual_expenses`.
  it("id нової витрати — mx_<uuid>, різний навіть у ту саму мілісекунду", () => {
    vi.spyOn(Date, "now").mockReturnValue(1_777_000_000_000);
    try {
      const { slots } = makeSlots();
      const { result } = renderMutations(slots);
      const a = result.current.addManualExpense({ amount: 1 });
      const b = result.current.addManualExpense({ amount: 2 });
      expect(a.id).not.toBe(b.id);
      for (const id of [a.id, b.id]) {
        expect(id).toMatch(/^mx_[0-9a-f]{8}-[0-9a-f]{4}-/);
        expect(id).not.toContain("1777000000000");
      }
    } finally {
      vi.mocked(Date.now).mockRestore();
    }
  });

  it("fires the first-expense funnel event once, then never again", () => {
    const { slots } = makeSlots();
    const { result } = renderMutations(slots);

    result.current.addManualExpense({ amount: 1, category: "food" });
    expect(localStorage.getItem("finyk_first_expense_seen_v1")).toBe("1");
    const firstFired = (
      trackEvent as ReturnType<typeof vi.fn>
    ).mock.calls.filter((c) => c[0] === "first_expense_added");
    expect(firstFired).toHaveLength(1);

    result.current.addManualExpense({ amount: 2 });
    const secondFired = (
      trackEvent as ReturnType<typeof vi.fn>
    ).mock.calls.filter((c) => c[0] === "first_expense_added");
    expect(secondFired).toHaveLength(1);
  });

  it("undo повертає запис під ТИМ САМИМ id і з рахунком (готівка)", () => {
    const { slots, state } = makeSlots();
    const { result } = renderMutations(slots);

    const original = result.current.addManualExpense({
      id: "exp-1",
      amount: 250,
      description: "Кава",
      category: "cafe",
      account: "cash",
    });
    result.current.removeManualExpense("exp-1");
    expect(state["manualExpenses"]).toHaveLength(0);

    // Знімок «із рядка списку»: без `account` (регресія swipe-undo).
    const { account: _a, ...partial } = original;
    void _a;
    result.current.restoreManualExpense(partial);

    expect(state["manualExpenses"]).toEqual([
      {
        id: "exp-1",
        amount: 250,
        description: "Кава",
        category: "cafe",
        kind: "expense",
        account: "cash",
        date: original.date,
      },
    ]);
  });

  it("addManualExpense з id видаленого запису (swipe-undo) бере повний запис зі знімка", () => {
    const { slots, state } = makeSlots();
    const { result } = renderMutations(slots);
    result.current.addManualExpense({
      id: "exp-2",
      amount: 80,
      account: "cash",
    });
    result.current.removeManualExpense("exp-2");

    result.current.addManualExpense({ id: "exp-2", amount: 80 });

    expect(state["manualExpenses"]).toEqual([
      expect.objectContaining({ id: "exp-2", account: "cash" }),
    ]);
  });

  it("повторний undo не дублює запис", () => {
    const { slots, state } = makeSlots();
    const { result } = renderMutations(slots);
    const e = result.current.addManualExpense({ id: "exp-3", amount: 1 });
    result.current.removeManualExpense("exp-3");
    result.current.restoreManualExpense(e);
    result.current.restoreManualExpense(e);
    expect(state["manualExpenses"]).toHaveLength(1);
  });

  it("undo не шле подію додавання і не ставить прапорець воронки", () => {
    const { slots } = makeSlots();
    const { result } = renderMutations(slots);
    const e = result.current.addManualExpense({ id: "exp-4", amount: 1 });
    result.current.removeManualExpense("exp-4");
    vi.mocked(trackEvent).mockClear();
    result.current.restoreManualExpense(e);
    expect(trackEvent).not.toHaveBeenCalled();
  });

  describe("сироти видаленого запису (теги, розбивка, нотатка, лінк чека)", () => {
    const orphanSlots = () =>
      makeSlots({
        txTags: { manual_exp: ["їжа"], other: ["x"] },
        txSplits: { exp: [{ categoryId: "a", amount: 1 }] },
        txNotes: { manual_exp: "нотатка" },
        manualExpenses: [
          { id: "exp", date: "d", description: "", amount: 1, category: "x" },
        ],
      });

    function withSetTags(
      slots: FinykStorageSlots,
      state: Record<string, unknown>,
    ) {
      (slots as { setTxTags: unknown }).setTxTags = (next: unknown): void => {
        const prev = state["txTags"];
        state["txTags"] =
          typeof next === "function"
            ? (next as (p: unknown) => unknown)(prev)
            : next;
      };
      (slots as { txTags: unknown }).txTags = state["txTags"];
      (slots as { txNotes: unknown }).txNotes = state["txNotes"];
      (slots as { txSplits: unknown }).txSplits = state["txSplits"];
    }

    it("не чистяться одразу, чистяться після вікна undo, інші ключі цілі", () => {
      vi.useFakeTimers();
      try {
        const { slots, state } = orphanSlots();
        withSetTags(slots, state);
        const { result } = renderMutations(slots);

        result.current.removeManualExpense("exp");
        expect(state["txTags"]).toHaveProperty("manual_exp");

        vi.advanceTimersByTime(10_000);
        expect(state["txTags"]).toEqual({ other: ["x"] });
        expect(state["txSplits"]).toEqual({});
        expect(state["txNotes"]).toEqual({});
      } finally {
        vi.useRealTimers();
      }
    });

    it("undo у вікні скасовує чистку: теги лишаються", () => {
      vi.useFakeTimers();
      try {
        const { slots, state } = orphanSlots();
        withSetTags(slots, state);
        const { result } = renderMutations(slots);

        result.current.removeManualExpense("exp");
        result.current.restoreManualExpense({ id: "exp" });
        vi.advanceTimersByTime(10_000);

        expect(state["txTags"]).toHaveProperty("manual_exp");
        expect(state["txSplits"]).toHaveProperty("exp");
        expect(state["txNotes"]).toHaveProperty("manual_exp");
      } finally {
        vi.useRealTimers();
      }
    });

    it("undo ПІСЛЯ чистки (пауза тосту) повертає сиріт зі знімка", () => {
      vi.useFakeTimers();
      try {
        const { slots, state } = orphanSlots();
        withSetTags(slots, state);
        const { result } = renderMutations(slots);

        result.current.removeManualExpense("exp");
        vi.advanceTimersByTime(10_000);
        result.current.restoreManualExpense({ id: "exp" });

        expect(state["txTags"]).toEqual({
          other: ["x"],
          manual_exp: ["їжа"],
        });
        expect(state["txSplits"]).toHaveProperty("exp");
        expect(state["txNotes"]).toEqual({ manual_exp: "нотатка" });
      } finally {
        vi.useRealTimers();
      }
    });

    it("повернутий запис не втрачає теги при наступному видаленні іншого", () => {
      const { slots, state } = orphanSlots();
      withSetTags(slots, state);
      (state["manualExpenses"] as unknown[]).push({
        id: "exp2",
        date: "d",
        description: "",
        amount: 1,
        category: "x",
      });
      const { result } = renderMutations(slots);

      result.current.removeManualExpense("exp");
      result.current.restoreManualExpense({ id: "exp" });
      result.current.removeManualExpense("exp2");

      expect(state["txTags"]).toHaveProperty("manual_exp");
    });

    it("наступне видалення одразу чистить попередні відкладені сироти", () => {
      const { slots, state } = orphanSlots();
      withSetTags(slots, state);
      (state["manualExpenses"] as unknown[]).push({
        id: "exp2",
        date: "d",
        description: "",
        amount: 1,
        category: "x",
      });
      const { result } = renderMutations(slots);

      result.current.removeManualExpense("exp");
      result.current.removeManualExpense("exp2");
      expect(state["txTags"]).toEqual({ other: ["x"] });
    });
  });

  it("source імпорту/чека: подія з цим source, воронка першої витрати не спрацьовує", () => {
    const { slots } = makeSlots();
    const { result } = renderMutations(slots);

    result.current.addManualExpense({ amount: 1 }, undefined, {
      source: "import",
    });
    result.current.addManualExpense({ amount: 2 }, undefined, {
      userAction: true,
      source: "receipt",
    });

    const added = vi
      .mocked(trackEvent)
      .mock.calls.filter((c) => c[0] === "expense_added");
    expect(added.map((c) => (c[1] as { source: string }).source)).toEqual([
      "import",
      "receipt",
    ]);
    expect(
      vi
        .mocked(trackEvent)
        .mock.calls.some((c) => c[0] === "first_expense_added"),
    ).toBe(false);
    expect(localStorage.getItem("finyk_first_expense_seen_v1")).toBeNull();
  });

  it("видалення щойно доданого надходження шле INCOME_DELETED (замикання рендера ще порожнє)", () => {
    const { slots } = makeSlots();
    const { result } = renderMutations(slots);
    const e = result.current.addManualExpense({
      amount: 100,
      kind: "income",
    });
    vi.mocked(trackEvent).mockClear();

    result.current.removeManualExpense(e.id);

    expect(trackEvent).toHaveBeenCalledWith(
      "income_deleted",
      expect.objectContaining({ source: "manual" }),
    );
  });

  it("coerces a provided id to string", () => {
    const { slots } = makeSlots();
    const { result } = renderMutations(slots);
    const entry = result.current.addManualExpense({
      id: 42 as unknown as string,
      amount: 0,
    });
    expect(entry.id).toBe("42");
  });
});

type Mutations = ReturnType<typeof renderMutations>["result"]["current"];

describe("removeManualExpense / editManualExpense", () => {
  it("removes by id and tracks deletion", () => {
    const { slots, state } = makeSlots({
      manualExpenses: [
        { id: "a", date: "", description: "", amount: 1, category: "x" },
        { id: "b", date: "", description: "", amount: 2, category: "y" },
      ],
    });
    const { result } = renderMutations(slots);

    result.current.removeManualExpense("a");
    expect(state["manualExpenses"]).toEqual([
      { id: "b", date: "", description: "", amount: 2, category: "y" },
    ]);
    expect(trackEvent).toHaveBeenCalledWith("expense_deleted", {
      source: "manual",
    });
  });

  it("patches selected fields only", () => {
    const { slots, state } = makeSlots({
      manualExpenses: [
        { id: "a", date: "d1", description: "old", amount: 1, category: "x" },
      ],
    });
    const { result } = renderMutations(slots);

    result.current.editManualExpense("a", {
      description: "new",
      amount: 999,
    });
    const arr = state["manualExpenses"] as Array<Record<string, unknown>>;
    expect(arr[0]!["description"]).toBe("new");
    expect(arr[0]!["amount"]).toBe(999);
    expect(arr[0]!["date"]).toBe("d1");
  });

  describe("валюта запису", () => {
    const fx = { currency: "USD" as const, amount: 12, uahPerUnit: 41 };
    const edit = (patch: Parameters<Mutations["editManualExpense"]>[1]) => {
      const { slots, state } = makeSlots({
        manualExpenses: [
          {
            id: "a",
            date: "d1",
            description: "",
            amount: 492,
            category: "cafe",
            fx,
          },
        ],
      });
      const { result } = renderMutations(slots);
      result.current.editManualExpense("a", patch);
      return (state["manualExpenses"] as Array<Record<string, unknown>>)[0]!;
    };

    it("правка назви валюти не чіпає", () => {
      expect(edit({ description: "Кава", amount: 492 })["fx"]).toEqual(fx);
    });
    it("форма замінює або знімає валюту", () => {
      const next = { ...fx, amount: 10 };
      expect(edit({ amount: 410, fx: next })["fx"]).toEqual(next);
      expect(edit({ amount: 492, fx: null })).not.toHaveProperty("fx");
    });
    it("нова гривнева сума без валюти (чат) знімає «12 $»", () => {
      expect(edit({ amount: 300 })).not.toHaveProperty("fx");
    });
  });

  it("normalizes an emptied expense category to the canonical other slug", () => {
    const { slots, state } = makeSlots({
      manualExpenses: [
        { id: "a", date: "d1", description: "", amount: 1, category: "food" },
      ],
    });
    const { result } = renderMutations(slots);

    result.current.editManualExpense("a", { category: "" });

    const arr = state["manualExpenses"] as Array<Record<string, unknown>>;
    expect(arr[0]!["category"]).toBe("other");
  });

  it("редагує напрям і готівковий рахунок лише вибраної операції", () => {
    const target = {
      id: "a",
      date: "2026-12-30",
      description: "Покупка",
      amount: 120,
      category: "food",
    };
    const keep = { ...target, id: "b", account: "cash" };
    const { slots, state } = makeSlots({ manualExpenses: [target, keep] });
    const { result } = renderMutations(slots);

    result.current.editManualExpense("a", {
      kind: "income",
      category: "other-income",
      account: "cash",
      amount: 150,
    });
    expect(state["manualExpenses"]).toEqual([
      {
        ...target,
        kind: "income",
        category: "other-income",
        account: "cash",
        amount: 150,
      },
      keep,
    ]);
    result.current.editManualExpense("a", {
      description: "Повернення готівкою",
    });
    expect(state["manualExpenses"]).toMatchObject([{ account: "cash" }, keep]);
    result.current.editManualExpense("a", { account: undefined });
    expect(state["manualExpenses"]).toEqual([
      {
        ...target,
        description: "Повернення готівкою",
        kind: "income",
        category: "other-income",
        amount: 150,
      },
      keep,
    ]);
  });
});

describe("toggle helpers", () => {
  it("toggleHideAccount adds then removes", () => {
    const { slots, state } = makeSlots();
    const { result } = renderMutations(slots);
    result.current.toggleHideAccount("acc1");
    expect(state["hiddenAccounts"]).toEqual(["acc1"]);
    result.current.toggleHideAccount("acc1");
    expect(state["hiddenAccounts"]).toEqual([]);
  });

  it("hideTx adds then removes", () => {
    const { slots, state } = makeSlots();
    const { result } = renderMutations(slots);
    result.current.hideTx("t1");
    expect(state["hiddenTxIds"]).toEqual(["t1"]);
    result.current.hideTx("t1");
    expect(state["hiddenTxIds"]).toEqual([]);
  });

  it("toggleExcludeFromStats toggles", () => {
    const { slots, state } = makeSlots();
    const { result } = renderMutations(slots);
    result.current.toggleExcludeFromStats("t1");
    expect(state["excludedStatTxIds"]).toEqual(["t1"]);
    result.current.toggleExcludeFromStats("t1");
    expect(state["excludedStatTxIds"]).toEqual([]);
  });

  it("«Повернути у статистику» знімає маркер повернення й повертає попередню категорію", () => {
    const { slots, state } = makeSlots({
      excludedStatTxIds: ["r1", "r2"],
      txCategories: {
        r1: "refund:shopping|prev:salary",
        r2: "refund:food",
        keep: "food",
      },
    });
    const { result } = renderMutations(slots);
    result.current.toggleExcludeFromStats("r1");
    result.current.toggleExcludeFromStats("r2");
    expect(state["excludedStatTxIds"]).toEqual([]);
    expect(state["txCategories"]).toEqual({ r1: "salary", keep: "food" });
  });

  it("звичайне «Не враховувати» не чіпає категорії", () => {
    const { slots, state } = makeSlots({ txCategories: { t1: "food" } });
    const { result } = renderMutations(slots);
    result.current.toggleExcludeFromStats("t1");
    expect(state["txCategories"]).toEqual({ t1: "food" });
  });

  it("toggleMonoDebtTx toggles a tx under an account", () => {
    const { slots, state } = makeSlots();
    const { result } = renderMutations(slots);
    result.current.toggleMonoDebtTx("acc1", "tx1");
    expect(state["monoDebtLinkedTxIds"]).toEqual({ acc1: ["tx1"] });
    result.current.toggleMonoDebtTx("acc1", "tx1");
    expect(state["monoDebtLinkedTxIds"]).toEqual({ acc1: [] });
  });

  it("setLinkedTxRole links a tx with an explicit role and amount snapshot", () => {
    const { slots, state } = makeSlots({
      manualDebts: [{ id: "d1", linkedTxIds: [] }],
      receivables: [{ id: "r1", linkedTxIds: ["keep"] }],
    });
    const { result } = renderMutations(slots);

    result.current.setLinkedTxRole("d1", "tx1", "debt", "increase", 250);
    expect((state["manualDebts"] as never[])[0]).toMatchObject({
      linkedTxIds: ["tx1"],
      txLinks: { tx1: { role: "increase", amount: 250 } },
    });

    result.current.setLinkedTxRole("r1", "tx2", "receivable", "payment", 80);
    expect((state["receivables"] as never[])[0]).toMatchObject({
      linkedTxIds: ["keep", "tx2"],
      txLinks: { tx2: { role: "payment", amount: 80 } },
    });
  });

  it("setLinkedTxRole with role=null unlinks and drops the snapshot", () => {
    const { slots, state } = makeSlots({
      manualDebts: [
        {
          id: "d1",
          linkedTxIds: ["tx1"],
          txLinks: { tx1: { role: "payment", amount: 10 } },
        },
      ],
    });
    const { result } = renderMutations(slots);

    result.current.setLinkedTxRole("d1", "tx1", "debt", null);
    expect((state["manualDebts"] as never[])[0]).toMatchObject({
      linkedTxIds: [],
      txLinks: {},
    });
  });

  it("setLinkedTxRole змінює роль наявної привʼязки без дублювання id", () => {
    const { slots, state } = makeSlots({
      manualDebts: [
        {
          id: "d1",
          linkedTxIds: ["tx1"],
          txLinks: { tx1: { role: "source", amount: 100 } },
        },
      ],
    });
    const { result } = renderMutations(slots);

    result.current.setLinkedTxRole("d1", "tx1", "debt", "payment", 100);
    expect((state["manualDebts"] as never[])[0]).toMatchObject({
      linkedTxIds: ["tx1"],
      txLinks: { tx1: { role: "payment", amount: 100 } },
    });
  });

  it("setLinkedTxRole з meta.auto ставить auto:true на привʼязці (Level 2)", () => {
    const { slots, state } = makeSlots({
      manualDebts: [{ id: "d1", linkedTxIds: [] }],
    });
    const { result } = renderMutations(slots);

    result.current.setLinkedTxRole("d1", "tx1", "debt", "payment", 500, {
      auto: true,
    });
    expect((state["manualDebts"] as never[])[0]).toMatchObject({
      linkedTxIds: ["tx1"],
      txLinks: { tx1: { role: "payment", amount: 500, auto: true } },
    });
  });

  it("відвʼязування auto-привʼязки дописує id у autoLinkDismissedTxIds (anti-resurrection)", () => {
    const { slots, state } = makeSlots({
      manualDebts: [
        {
          id: "d1",
          linkedTxIds: ["tx1"],
          txLinks: { tx1: { role: "payment", amount: 500, auto: true } },
        },
      ],
    });
    const { result } = renderMutations(slots);

    result.current.setLinkedTxRole("d1", "tx1", "debt", null);
    expect((state["manualDebts"] as never[])[0]).toMatchObject({
      linkedTxIds: [],
      txLinks: {},
      autoLinkDismissedTxIds: ["tx1"],
    });
  });

  it("відвʼязування РУЧНОЇ привʼязки не чіпає autoLinkDismissedTxIds", () => {
    const { slots, state } = makeSlots({
      manualDebts: [
        {
          id: "d1",
          linkedTxIds: ["tx1"],
          txLinks: { tx1: { role: "payment", amount: 500 } },
        },
      ],
    });
    const { result } = renderMutations(slots);

    result.current.setLinkedTxRole("d1", "tx1", "debt", null);
    expect((state["manualDebts"] as never[])[0]).not.toHaveProperty(
      "autoLinkDismissedTxIds",
    );
  });

  it("відвʼязування auto-привʼязки receivable НЕ пише autoLinkDismissedTxIds (лише debt)", () => {
    const { slots, state } = makeSlots({
      receivables: [
        {
          id: "r1",
          linkedTxIds: ["tx1"],
          txLinks: { tx1: { role: "payment", amount: 500, auto: true } },
        },
      ],
    });
    const { result } = renderMutations(slots);

    result.current.setLinkedTxRole("r1", "tx1", "receivable", null);
    expect((state["receivables"] as never[])[0]).not.toHaveProperty(
      "autoLinkDismissedTxIds",
    );
  });
});

type LinkedDebtShape = {
  linkedTxIds: string[];
  txLinks: Record<string, unknown>;
};

describe("привʼязки ручного запису до боргу (data-24)", () => {
  const expense = {
    id: "X",
    date: "2026-09-10T12:00:00.000Z",
    description: "Платіж",
    amount: 400,
    category: "debt",
  };

  it("setLinkedTxRole(manual_X) прибирає спадкову сиру форму X і лишає один ключ", () => {
    const { slots, state } = makeSlots({
      manualDebts: [
        {
          id: "d1",
          linkedTxIds: ["X", "keep"],
          txLinks: { X: { role: "payment", amount: 400 } },
        },
      ],
    });
    const { result } = renderMutations(slots);

    result.current.setLinkedTxRole("d1", "manual_X", "debt", "payment", 400);

    const debt = (state["manualDebts"] as LinkedDebtShape[])[0]!;
    expect(debt.linkedTxIds).toEqual(["keep", "manual_X"]);
    expect(Object.keys(debt.txLinks)).toEqual(["manual_X"]);
  });

  it("відвʼязування за однією формою знімає обидві, auto-ключ іде в dismissed", () => {
    const { slots, state } = makeSlots({
      manualDebts: [
        {
          id: "d1",
          linkedTxIds: ["X", "manual_X"],
          txLinks: {
            X: { role: "payment", amount: 400 },
            manual_X: { role: "payment", amount: 400, auto: true },
          },
        },
      ],
    });
    const { result } = renderMutations(slots);

    result.current.setLinkedTxRole("d1", "manual_X", "debt", null);

    expect((state["manualDebts"] as never[])[0]).toMatchObject({
      linkedTxIds: [],
      txLinks: {},
      autoLinkDismissedTxIds: ["manual_X"],
    });
  });

  it("removeManualExpense знімає привʼязки обох форм з боргів і дебіторок", () => {
    const { slots, state } = makeSlots({
      manualExpenses: [expense],
      manualDebts: [
        {
          id: "d1",
          linkedTxIds: ["manual_X", "other"],
          txLinks: {
            manual_X: { role: "payment", amount: 400 },
            other: { role: "payment", amount: 10 },
          },
        },
        {
          id: "d2",
          linkedTxIds: ["X"],
          txLinks: { X: { role: "payment", amount: 400 } },
        },
      ],
      receivables: [
        {
          id: "r1",
          linkedTxIds: ["X", "manual_X"],
          txLinks: {
            X: { role: "payment", amount: 400 },
            manual_X: { role: "payment", amount: 400 },
          },
        },
      ],
    });
    const { result } = renderMutations(slots);

    result.current.removeManualExpense("X");

    const [d1, d2] = state["manualDebts"] as {
      linkedTxIds: string[];
      txLinks: Record<string, unknown>;
    }[];
    expect(d1!.linkedTxIds).toEqual(["other"]);
    expect(Object.keys(d1!.txLinks)).toEqual(["other"]);
    expect(d2).toMatchObject({ linkedTxIds: [], txLinks: {} });
    expect((state["receivables"] as never[])[0]).toMatchObject({
      linkedTxIds: [],
      txLinks: {},
    });
  });

  it("привʼязати manual_X, видалити X: привида не лишається", () => {
    const first = makeSlots({
      manualExpenses: [expense],
      manualDebts: [{ id: "d1", amount: 5000, linkedTxIds: [] }],
    });
    renderMutations(first.slots).result.current.setLinkedTxRole(
      "d1",
      "manual_X",
      "debt",
      "payment",
      400,
    );
    // Новий рендер хука бачить оновлений стан, як справжній React.
    const second = makeSlots(first.state);
    renderMutations(second.slots).result.current.removeManualExpense("X");

    const debt = (second.state["manualDebts"] as LinkedDebtShape[])[0]!;
    expect(debt.linkedTxIds).not.toContain("manual_X");
    expect(debt.linkedTxIds).not.toContain("X");
    expect(debt.txLinks).toEqual({});
  });

  it("removeManualExpense без привʼязок не чіпає стан боргів (та сама референція)", () => {
    const debts = [{ id: "d1", linkedTxIds: ["bank1"] }];
    const { slots, state } = makeSlots({
      manualExpenses: [expense],
      manualDebts: debts,
    });
    const { result } = renderMutations(slots);

    expect(result.current.removeManualExpense("X")).toEqual([]);
    expect(state["manualDebts"]).toBe(debts);
  });

  it("restoreManualExpense повертає привʼязку під manual_<той самий id>", () => {
    const first = makeSlots({
      manualExpenses: [expense],
      manualDebts: [
        {
          id: "d1",
          amount: 5000,
          linkedTxIds: ["manual_X"],
          txLinks: { manual_X: { role: "payment", amount: 400, auto: true } },
        },
      ],
    });
    const removedLinks = renderMutations(
      first.slots,
    ).result.current.removeManualExpense("X");
    expect(removedLinks).toEqual([
      {
        type: "debt",
        itemId: "d1",
        role: "payment",
        amount: 400,
        auto: true,
      },
    ]);

    const second = makeSlots(first.state);
    renderMutations(second.slots).result.current.restoreManualExpense(
      expense,
      removedLinks,
    );

    const restored = (second.state["manualExpenses"] as { id: string }[])[0]!;
    expect(restored.id).toBe("X");
    const debt = (second.state["manualDebts"] as LinkedDebtShape[])[0]!;
    expect(debt.linkedTxIds).toEqual([`manual_${restored.id}`]);
    expect(debt.txLinks).toEqual({
      [`manual_${restored.id}`]: { role: "payment", amount: 400, auto: true },
    });
  });

  it("addManualExpense(snapshot, links) — шлях swipe-undo — теж повертає привʼязку", () => {
    const { slots, state } = makeSlots({
      manualDebts: [{ id: "d1", amount: 5000, linkedTxIds: [] }],
    });
    const { result } = renderMutations(slots);

    const entry = result.current.addManualExpense(
      { amount: 400, description: "Платіж", category: "debt" },
      [{ type: "debt", itemId: "d1", role: "payment", amount: 400 }],
    );

    expect((state["manualDebts"] as never[])[0]).toMatchObject({
      linkedTxIds: [`manual_${entry.id}`],
      txLinks: { [`manual_${entry.id}`]: { role: "payment", amount: 400 } },
    });
  });
});

describe("setSplitTx", () => {
  it("stores splits when there are >=2", () => {
    const { slots, state } = makeSlots();
    const { result } = renderMutations(slots);
    result.current.setSplitTx("tx1", [
      { categoryId: "a", amount: 1 },
      { categoryId: "b", amount: 2 },
    ]);
    expect((state["txSplits"] as Record<string, unknown>)["tx1"]).toHaveLength(
      2,
    );
  });

  it("removes the entry when fewer than 2 splits", () => {
    const { slots, state } = makeSlots({ txSplits: { tx1: [{}, {}] } });
    const { result } = renderMutations(slots);
    result.current.setSplitTx("tx1", [{ categoryId: "a", amount: 1 }]);
    expect(
      (state["txSplits"] as Record<string, unknown>)["tx1"],
    ).toBeUndefined();
  });
});

describe("dismissRecurring / restoreDismissedRecurring", () => {
  it("dismisses unique keys only and ignores blanks", () => {
    const { slots, state } = makeSlots();
    const { result } = renderMutations(slots);
    result.current.dismissRecurring("netflix");
    result.current.dismissRecurring("netflix");
    result.current.dismissRecurring("  ");
    expect(state["dismissedRecurring"]).toEqual(["netflix"]);
  });

  it("restores a single key or clears all", () => {
    const { slots, state } = makeSlots({
      dismissedRecurring: ["a", "b"],
    });
    const { result } = renderMutations(slots);
    result.current.restoreDismissedRecurring("a");
    expect(state["dismissedRecurring"]).toEqual(["b"]);
    result.current.restoreDismissedRecurring(null);
    expect(state["dismissedRecurring"]).toEqual([]);
  });
});

describe("addSubscriptionFromRecurring", () => {
  it("returns null for invalid candidate", () => {
    const { slots } = makeSlots();
    const { result } = renderMutations(slots);
    expect(result.current.addSubscriptionFromRecurring(null)).toBeNull();
    expect(
      result.current.addSubscriptionFromRecurring({ key: "" } as never),
    ).toBeNull();
  });

  it("creates a subscription, dismisses the recurring key, notifies sync", () => {
    const { slots, state } = makeSlots();
    const { result } = renderMutations(slots);
    const sub = result.current.addSubscriptionFromRecurring({
      key: "spotify",
      displayName: "Spotify",
      billingDay: 5,
      currency: "USD",
      sampleTxIds: ["tx9"],
    } as never);

    expect(sub).toMatchObject({
      name: "Spotify",
      keyword: "spotify",
      billingDay: 5,
      currency: "USD",
      linkedTxId: "tx9",
    });
    expect(state["subscriptions"]).toHaveLength(1);
    expect(state["dismissedRecurring"]).toEqual(["spotify"]);
    expect(notifyFinykRoutineCalendarSync).toHaveBeenCalled();
  });

  // Р20: сума з історії одразу, у мінорних одиницях.
  it("stores the average charge as expectedAmount in minor units", () => {
    const { slots } = makeSlots();
    const { result } = renderMutations(slots);
    const sub = result.current.addSubscriptionFromRecurring({
      key: "netflix",
      displayName: "Netflix",
      avgAmount: 199,
      billingDay: 12,
    } as never);
    expect(sub).toMatchObject({ expectedAmount: 19_900, billingDay: 12 });
  });
});

describe("updateSubscription", () => {
  it("patches and deletes null fields, then notifies", () => {
    const { slots, state } = makeSlots({
      subscriptions: [{ id: "s1", name: "Old", emoji: "x" }],
    });
    const { result } = renderMutations(slots);
    result.current.updateSubscription("s1", { name: "New", emoji: null });
    const sub = (state["subscriptions"] as Array<Record<string, unknown>>)[0]!;
    expect(sub["name"]).toBe("New");
    expect("emoji" in sub).toBe(false);
    expect(notifyFinykRoutineCalendarSync).toHaveBeenCalled();
  });
});

describe("overrideCategory", () => {
  it("sets and clears a tx category override", () => {
    const { slots, state } = makeSlots();
    const { result } = renderMutations(slots);
    result.current.overrideCategory("tx1", "food");
    expect((state["txCategories"] as Record<string, unknown>)["tx1"]).toBe(
      "food",
    );
    result.current.overrideCategory("tx1", null);
    expect(
      (state["txCategories"] as Record<string, unknown>)["tx1"],
    ).toBeUndefined();
  });
});

describe("setTxNote", () => {
  it("sets, trims, and clears a tx note", () => {
    const { slots, state } = makeSlots();
    const { result } = renderMutations(slots);
    result.current.setTxNote("tx1", "  Оплата за друга  ");
    expect((state["txNotes"] as Record<string, unknown>)["tx1"]).toBe(
      "Оплата за друга",
    );
    result.current.setTxNote("tx1", "");
    expect(
      (state["txNotes"] as Record<string, unknown>)["tx1"],
    ).toBeUndefined();
  });

  it("treats a whitespace-only note as empty (no entry)", () => {
    const { slots, state } = makeSlots();
    const { result } = renderMutations(slots);
    result.current.setTxNote("tx1", "   ");
    expect(
      (state["txNotes"] as Record<string, unknown>)["tx1"],
    ).toBeUndefined();
  });
});

describe("custom categories", () => {
  it("скасування видалення повертає категорію ліміту й зберігає нові суму та період", () => {
    const budget = {
      id: "monthly",
      type: "limit",
      limit: 1000,
      categoryId: "c1",
      categoryIds: ["c1", "food"],
    } as const;
    const { slots, state } = makeSlots({
      customCategories: [{ id: "c1", label: "Книги" }],
      budgets: [budget],
    });
    const { result } = renderMutations(slots);
    const removal = result.current.removeCustomCategory("c1");
    expect(removal).not.toBeNull();
    expect(state["budgets"]).toMatchObject([
      { id: "monthly", categoryId: "food", categoryIds: ["food"] },
    ]);

    slots.setBudgets((prev) =>
      prev.map((item) =>
        item.type === "limit"
          ? { ...item, limit: 1300, label: "Оновлений", period: "week" }
          : item,
      ),
    );
    result.current.restoreCustomCategory(removal!);
    expect(state["budgets"]).toEqual([
      { ...budget, limit: 1300, label: "Оновлений", period: "week" },
    ]);
  });

  it("скасування видалення зберігає новий набір категорій і окреме видалення ліміту", () => {
    const before = {
      type: "limit",
      limit: 1000,
      categoryId: "c1",
      categoryIds: ["c1", "food"],
    };
    const single = { ...before, id: "single", categoryIds: ["c1"] };
    const { slots, state } = makeSlots({
      customCategories: [{ id: "c1", label: "Книги" }],
      budgets: [
        { ...before, id: "changed" },
        { ...before, id: "deleted" },
        single,
      ],
    });
    const { result } = renderMutations(slots);
    const removal = result.current.removeCustomCategory("c1");
    expect(removal).not.toBeNull();

    const changed = {
      id: "changed",
      type: "limit" as const,
      limit: 500,
      categoryId: "transport",
      categoryIds: ["transport"],
    };
    slots.setBudgets([changed]);
    result.current.restoreCustomCategory(removal!);
    expect(state["budgets"]).toEqual([changed, single]);
  });

  it("adds a custom category with optional fields", () => {
    const { slots, state } = makeSlots();
    const { result } = renderMutations(slots);
    result.current.addCustomCategory("Coffee", { color: "#fff", icon: "☕" });
    const cats = state["customCategories"] as Array<Record<string, unknown>>;
    expect(cats).toHaveLength(1);
    expect(cats[0]).toMatchObject({
      label: "Coffee",
      color: "#fff",
      icon: "☕",
    });
  });

  it("ignores blanks, over-long labels and duplicates", () => {
    const { slots, state } = makeSlots();
    const { result } = renderMutations(slots);
    result.current.addCustomCategory("");
    result.current.addCustomCategory("x".repeat(81));
    result.current.addCustomCategory("Food");
    result.current.addCustomCategory("food"); // case-insensitive dup
    expect(state["customCategories"]).toHaveLength(1);
  });

  it("keeps expense and income categories separate while preserving legacy expense shape", () => {
    const { slots, state } = makeSlots();
    const { result } = renderMutations(slots);
    result.current.addCustomCategory("Оренда");
    result.current.addCustomCategory("Оренда", { kind: "income" });
    result.current.addCustomCategory("оренда", { kind: "income" });
    const categories = state["customCategories"] as Array<
      Record<string, unknown>
    >;
    expect(categories).toHaveLength(2);
    expect(categories[0]).toMatchObject({ label: "Оренда" });
    expect(categories[0]?.["kind"]).toBeUndefined();
    expect(categories[1]).toMatchObject({ label: "Оренда", kind: "income" });
  });

  it("edits an existing custom category", () => {
    const { slots, state } = makeSlots({
      customCategories: [{ id: "c1", label: "Old", color: "#000" }],
    });
    const { result } = renderMutations(slots);
    result.current.editCustomCategory("c1", { label: "New", color: "" });
    const cat = (
      state["customCategories"] as Array<Record<string, unknown>>
    )[0]!;
    expect(cat["label"]).toBe("New");
    expect(cat["color"]).toBeUndefined();
  });

  it("переміщує власну підкатегорію і дозволяє повернути її на верхній рівень", () => {
    const child = { id: "c1", label: "Чай", parentId: "food" };
    const keep = { id: "c2", label: "Подорожі", parentId: "transport" };
    const { slots, state } = makeSlots({ customCategories: [child, keep] });
    const { result } = renderMutations(slots);

    result.current.editCustomCategory("c1", { parentId: "restaurant" });
    expect(state["customCategories"]).toEqual([
      { ...child, parentId: "restaurant" },
      keep,
    ]);
    result.current.editCustomCategory("c1", { parentId: "" });
    expect(state["customCategories"]).toEqual([
      { ...child, parentId: undefined },
      keep,
    ]);
  });

  it("removeCustomCategory reassigns tx maps, splits and budgets", () => {
    const { slots, state } = makeSlots({
      customCategories: [{ id: "c1", label: "Gone" }],
      txCategories: { tx1: "c1", tx2: "other" },
      txSplits: {
        txA: [
          { categoryId: "c1", amount: 5 },
          { categoryId: "x", amount: 5 },
        ],
      },
      budgets: [
        { id: "b1", type: "limit", categoryId: "c1" },
        { id: "b2", type: "goal" },
      ],
    });
    const { result } = renderMutations(slots);

    result.current.removeCustomCategory("c1");

    expect(state["customCategories"]).toEqual([]);
    expect((state["txCategories"] as Record<string, unknown>)["tx1"]).toBe(
      "other",
    );
    expect((state["txCategories"] as Record<string, unknown>)["tx2"]).toBe(
      "other",
    );
    // c1 split reassigned to "other"
    const splits = (state["txSplits"] as Record<string, unknown>)[
      "txA"
    ] as Array<Record<string, unknown>>;
    expect(splits[0]!["categoryId"]).toBe("other");
    // limit budget on c1 dropped, goal budget kept
    expect(state["budgets"]).toEqual([{ id: "b2", type: "goal" }]);
  });
  it("removeCustomCategory знімає id з комбінованих лімітів, а не видаляє їх цілком", () => {
    const { slots, state } = makeSlots({
      customCategories: [{ id: "c1", label: "Gone" }],
      budgets: [
        {
          id: "b1",
          type: "limit",
          limit: 1000,
          categoryId: "c1",
          categoryIds: ["c1", "food"],
        },
        {
          id: "b2",
          type: "limit",
          limit: 800,
          categoryId: "restaurant",
          categoryIds: ["restaurant", "c1"],
        },
        {
          id: "b3",
          type: "limit",
          limit: 500,
          categoryId: "c1",
          categoryIds: ["c1"],
        },
        { id: "b4", type: "limit", limit: 300, categoryId: "transport" },
      ],
    });
    const { result } = renderMutations(slots);

    result.current.removeCustomCategory("c1");

    const budgets = state["budgets"] as Array<Record<string, unknown>>;
    expect(budgets.map((b) => b["id"])).toEqual(["b1", "b2", "b4"]);
    expect(budgets[0]).toMatchObject({
      categoryIds: ["food"],
      categoryId: "food",
      limit: 1000,
    });
    expect(budgets[1]).toMatchObject({
      categoryIds: ["restaurant"],
      categoryId: "restaurant",
      limit: 800,
    });
    // ліміт без видаленої категорії не чіпаємо
    expect(budgets[2]).toEqual({
      id: "b4",
      type: "limit",
      limit: 300,
      categoryId: "transport",
    });
  });

  it("removeCustomCategory переносить ручні витрати в «Інше» свого напряму (data-25)", () => {
    const { slots, state } = makeSlots({
      customCategories: [
        { id: "c1", label: "Хобі" },
        { id: "c2", label: "Фріланс", kind: "income" },
      ],
      manualExpenses: [
        { id: "m1", category: "c1", amount: 100 },
        { id: "m2", category: "food", amount: 50 },
        { id: "m3", category: "c2", amount: 900, kind: "income" },
      ],
    });
    const { result } = renderMutations(slots);

    result.current.removeCustomCategory("c1");
    result.current.removeCustomCategory("c2");

    const cats = (
      state["manualExpenses"] as Array<Record<string, unknown>>
    ).map((e) => e["category"]);
    expect(cats).toEqual(["other", "food", "other-income"]);
  });

  it("скасування видалення категорії зберігає нові правки й очищення розбивки", () => {
    const before = [
      { categoryId: "c1", amount: 40 },
      { categoryId: "food", amount: 60 },
    ];
    const changed = [
      { categoryId: "other", amount: 35 },
      { categoryId: "food", amount: 65 },
    ];
    const { slots, state } = makeSlots({
      customCategories: [{ id: "c1", label: "Книги" }],
      txSplits: { unchanged: before, edited: before, cleared: before },
    });
    const { result } = renderMutations(slots);

    const removal = result.current.removeCustomCategory("c1");
    expect(removal).not.toBeNull();
    expect(state["txSplits"]).toMatchObject({
      unchanged: [{ categoryId: "other", amount: 40 }, before[1]],
    });
    result.current.setSplitTx("edited", changed);
    result.current.setSplitTx("cleared", null);
    result.current.restoreCustomCategory(removal!);

    expect(state["customCategories"]).toEqual([{ id: "c1", label: "Книги" }]);
    expect(state["txSplits"]).toEqual({ unchanged: before, edited: changed });
  });

  it("видалення категорії не чистить стару розбивку іншої операції", () => {
    const unrelated = [{ categoryId: "food", amount: 100 }];
    const { slots, state } = makeSlots({
      customCategories: [{ id: "c1", label: "Книги" }],
      txSplits: { unrelated },
    });
    const { result } = renderMutations(slots);

    expect(result.current.removeCustomCategory("c1")).not.toBeNull();
    expect(state["txSplits"]).toEqual({ unrelated });
  });

  it("restoreCustomCategory повертає категорію, ліміти, мітки, спліти й витрати", () => {
    const initial = {
      customCategories: [
        { id: "a", label: "A" },
        { id: "c1", label: "Хобі" },
        { id: "z", label: "Z" },
      ],
      txCategories: { tx1: "c1", tx2: "other" },
      txSplits: {
        txA: [
          { categoryId: "c1", amount: 5 },
          { categoryId: "x", amount: 5 },
        ],
      },
      budgets: [
        {
          id: "b1",
          type: "limit",
          limit: 1000,
          categoryId: "c1",
          categoryIds: ["c1", "food"],
        },
        { id: "b3", type: "limit", limit: 500, categoryId: "c1" },
      ],
      manualExpenses: [{ id: "m1", category: "c1", amount: 100 }],
    };
    const { slots, state } = makeSlots(structuredClone(initial));
    const { result } = renderMutations(slots);

    const removal = result.current.removeCustomCategory("c1");
    expect(removal).not.toBeNull();
    result.current.restoreCustomCategory(removal!);

    expect(state["customCategories"]).toEqual(initial.customCategories);
    expect(state["txCategories"]).toEqual(initial.txCategories);
    expect(state["txSplits"]).toEqual(initial.txSplits);
    expect(state["manualExpenses"]).toEqual(initial.manualExpenses);
    expect(state["budgets"]).toEqual(initial.budgets);
  });

  it("removeCustomCategory для невідомого id нічого не чіпає і повертає null", () => {
    const { slots, state } = makeSlots({
      customCategories: [{ id: "c1", label: "Хобі" }],
    });
    const { result } = renderMutations(slots);
    expect(result.current.removeCustomCategory("nope")).toBeNull();
    expect(state["customCategories"]).toHaveLength(1);
  });

  it("переносить повернення разом із категорією й береже нові правки під час скасування", () => {
    const { slots, state } = makeSlots({
      customCategories: [{ id: "c1", label: "Книги" }],
      txCategories: {
        first: "refund:c1|prev:salary",
        second: "refund:c1",
        untouched: "refund:other|prev:salary",
      },
    });
    const { result } = renderMutations(slots);
    const removal = result.current.removeCustomCategory("c1");
    expect(removal).not.toBeNull();
    expect(state["txCategories"]).toEqual({
      first: "refund:other|prev:salary",
      second: "refund:other",
      untouched: "refund:other|prev:salary",
    });

    result.current.overrideCategory("second", "refund:food");
    result.current.restoreCustomCategory(removal!);
    expect(state["txCategories"]).toEqual({
      first: "refund:c1|prev:salary",
      second: "refund:food",
      untouched: "refund:other|prev:salary",
    });
  });

  it("під час скасування видалення категорії відновлює очищений старий спліт", () => {
    const split = [
      { categoryId: "c1", amount: 100 },
      { categoryId: "food", amount: 0 },
    ];
    const { slots, state } = makeSlots({
      customCategories: [{ id: "c1", label: "Книги" }],
      txSplits: { tx: split },
    });
    const { result } = renderMutations(slots);
    const removal = result.current.removeCustomCategory("c1");
    expect(removal).not.toBeNull();
    expect(state["txSplits"]).toEqual({});

    result.current.restoreCustomCategory(removal!);
    expect(state["txSplits"]).toEqual({ tx: split });
  });
});
