// Status: Active.
import { act, renderHook } from "@testing-library/react-native";
import type { GoalBudget, LimitBudget } from "@sergeant/finyk-domain/domain";
import { STORAGE_KEYS } from "@sergeant/shared";
import { _getMMKVInstance, safeWriteLS } from "@/lib/storage";
import { useFinykBudgetsStore, type Subscription } from "./budgetsStore";
import { notifyFinykSqliteCacheRefresh } from "./sqliteReadGate";
import {
  clearFinykSqliteCache,
  getCachedFinykSqliteState,
} from "./sqliteReader";
import { triggerFinykDualWrite } from "./sqliteWriter";
import { diffFinykDualWriteOps } from "./sqliteWriter/diff";

jest.mock("./sqliteWriter", () => ({ triggerFinykDualWrite: jest.fn() }));

const trigger = jest.mocked(triggerFinykDualWrite);
const ts = "2026-12-27T12:00:00Z";
const limit: LimitBudget = {
  id: "food",
  type: "limit",
  categoryId: "food",
  limit: 3000,
};
const goal: GoalBudget = {
  id: "trip",
  type: "goal",
  name: "Подорож",
  targetAmount: 10000,
  savedAmount: 500,
  contributions: [{ id: "gift", amountUah: 500, date: "2026-12-15" }],
};
const subscription: Subscription = {
  id: "music",
  name: "Музика",
  emoji: "🎵",
  keyword: "music",
  billingDay: 5,
  currency: "UAH",
  monthlyCost: 120,
};

const operations = () =>
  trigger.mock.calls.flatMap(([prev, next]) =>
    diffFinykDualWriteOps(prev, next),
  );

beforeEach(() => {
  trigger.mockReset();
  clearFinykSqliteCache();
  _getMMKVInstance().clearAll();
});

it("shows the warm SQLite limits, goals, plan, and subscriptions on first mount", () => {
  safeWriteLS(STORAGE_KEYS.FINYK_BUDGETS, [{ ...limit, limit: 1000 }]);
  safeWriteLS(STORAGE_KEYS.FINYK_MONTHLY_PLAN, { income: "1000" });
  safeWriteLS(STORAGE_KEYS.FINYK_SUBS, []);
  Object.assign(getCachedFinykSqliteState(), {
    refreshedAt: ts,
    budgets: [limit, goal],
    monthlyPlan: { income: 9000, expense: 4000 },
    subscriptions: [subscription],
  });

  const { result } = renderHook(() => useFinykBudgetsStore());
  expect(result.current).toMatchObject({
    budgets: [limit, goal],
    monthlyPlan: { income: 9000, expense: 4000 },
    subscriptions: [subscription],
  });
  expect(trigger).not.toHaveBeenCalled();
});

it("uses legacy data while cold and clears a retired monthly plan at the SQLite handoff", () => {
  safeWriteLS(STORAGE_KEYS.FINYK_BUDGETS, [limit]);
  safeWriteLS(STORAGE_KEYS.FINYK_MONTHLY_PLAN, { income: "1000" });
  safeWriteLS(STORAGE_KEYS.FINYK_SUBS, [subscription]);
  const { result } = renderHook(() => useFinykBudgetsStore());
  expect(result.current).toMatchObject({
    budgets: [limit],
    monthlyPlan: { income: "1000" },
    subscriptions: [subscription],
  });
  act(() => notifyFinykSqliteCacheRefresh());
  expect(result.current.monthlyPlan).toEqual({ income: "1000" });

  Object.assign(getCachedFinykSqliteState(), {
    refreshedAt: ts,
    budgets: [goal],
  });
  act(() => notifyFinykSqliteCacheRefresh());
  expect(result.current).toMatchObject({
    budgets: [goal],
    monthlyPlan: { income: "", expense: "", savings: "" },
    subscriptions: [],
  });
  expect(
    renderHook(() => useFinykBudgetsStore()).result.current.monthlyPlan,
  ).toEqual({ income: "", expense: "", savings: "" });
});

it.each([false, { invalid: true }])(
  "normalizes the cold balance preference %j on a plan write",
  (stored) => {
    safeWriteLS(STORAGE_KEYS.FINYK_SHOW_BALANCE, stored);
    const { result } = renderHook(() => useFinykBudgetsStore());
    act(() => result.current.setMonthlyPlan({ income: "500" }));
    expect(operations()).toEqual([
      {
        kind: "prefs-upsert",
        prefs: {
          monthlyPlanJson: '{"income":"500"}',
          showBalance: typeof stored === "boolean" ? stored : true,
          excludedStatTxIdsJson: "[]",
          dismissedRecurringJson: "[]",
        },
      },
    ]);
  },
);

it("honors an explicit different seed for the first render", () => {
  Object.assign(getCachedFinykSqliteState(), {
    refreshedAt: ts,
    budgets: [limit],
    monthlyPlan: { income: 9000 },
    subscriptions: [subscription],
  });
  const { result } = renderHook(() =>
    useFinykBudgetsStore({
      budgets: [goal],
      monthlyPlan: { income: "3000" },
      subscriptions: [],
    }),
  );
  expect(result.current).toMatchObject({
    budgets: [goal],
    monthlyPlan: { income: "3000" },
    subscriptions: [],
  });
});

it("keeps the synced balance setting and preference arrays while editing the plan", () => {
  safeWriteLS(STORAGE_KEYS.FINYK_SHOW_BALANCE, true);
  Object.assign(getCachedFinykSqliteState(), {
    refreshedAt: ts,
    showBalance: false,
    excludedStatTxIds: ["ignored"],
    dismissedRecurring: ["dismissed"],
  });
  const { result } = renderHook(() => useFinykBudgetsStore());
  act(() => {
    result.current.setMonthlyPlan({ income: "5000" });
    result.current.setMonthlyPlan((prev) => ({ ...prev, savings: "600" }));
  });
  expect(operations()).toEqual([
    {
      kind: "prefs-upsert",
      prefs: {
        monthlyPlanJson: '{"income":"5000"}',
        showBalance: false,
        excludedStatTxIdsJson: '["ignored"]',
        dismissedRecurringJson: '["dismissed"]',
      },
    },
    {
      kind: "prefs-upsert",
      prefs: {
        monthlyPlanJson: '{"income":"5000","savings":"600"}',
        showBalance: false,
        excludedStatTxIdsJson: '["ignored"]',
        dismissedRecurringJson: '["dismissed"]',
      },
    },
  ]);
});

it("uses the preceding limit and goal updates to compute writes and deletions", () => {
  const { result } = renderHook(() =>
    useFinykBudgetsStore({
      budgets: [limit, goal],
      subscriptions: [subscription],
    }),
  );
  act(() => {
    result.current.setBudgets((prev) =>
      prev.map((entry) =>
        entry.type === "limit" ? { ...entry, limit: 5000 } : entry,
      ),
    );
    result.current.setBudgets((prev) =>
      prev.map((entry) =>
        entry.type === "goal" ? { ...entry, targetAmount: 12000 } : entry,
      ),
    );
    result.current.setBudgets((prev) =>
      prev.filter(({ id }) => id !== limit.id),
    );
    result.current.setBudgets((prev) =>
      prev.filter(({ id }) => id !== goal.id),
    );
    result.current.setSubscriptions((prev) => [
      ...prev,
      { ...subscription, id: "film" },
    ]);
    result.current.setSubscriptions([]);
  });
  expect(result.current.budgets).toEqual([]);
  expect(result.current.subscriptions).toEqual([]);
  expect(operations()).toEqual([
    {
      kind: "blob-upsert",
      table: "finyk_budgets",
      entry: {
        id: limit.id,
        dataJson: JSON.stringify({ ...limit, limit: 5000 }),
      },
    },
    {
      kind: "blob-upsert",
      table: "finyk_budgets",
      entry: {
        id: goal.id,
        dataJson: JSON.stringify({ ...goal, targetAmount: 12000 }),
      },
    },
    { kind: "blob-delete", table: "finyk_budgets", id: limit.id },
    { kind: "blob-delete", table: "finyk_budgets", id: goal.id },
    {
      kind: "blob-upsert",
      table: "finyk_subscriptions",
      entry: {
        id: "film",
        dataJson: JSON.stringify({ ...subscription, id: "film" }),
      },
    },
    { kind: "blob-delete", table: "finyk_subscriptions", id: "film" },
    { kind: "blob-delete", table: "finyk_subscriptions", id: subscription.id },
  ]);
});
