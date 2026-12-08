// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

// finykChatWrite normally mirrors into the SQLite dual-write store (a
// fire-and-forget async side effect that needs a warm DB). For these unit
// tests we replace it with a synchronous LS write so the budget reducers'
// pure logic is what we assert on — a regression away from persisting would
// leave `mem` empty and fail.
const writes = vi.hoisted(() => new Map<string, unknown>());
vi.mock("./dualWriteBridge", () => ({
  finykChatWrite: vi.fn((key: string, value: unknown) => {
    writes.set(key, value);
    localStorage.setItem(key, JSON.stringify(value));
  }),
}));

import {
  __setFinykSqliteStateCacheForTests,
  clearFinykSqliteCache,
} from "../../../../modules/finyk/lib/sqliteReader";
import { setBudgetLimit, setMonthlyPlan, updateBudget } from "./budgets";
import { finykChatWrite } from "./dualWriteBridge";
import type {
  ChatActionResult,
  ChatActionUndoableResult,
  UpdateBudgetAction,
} from "../types";

// updateBudget defensively validates inputs the static type forbids
// (missing fields, unknown scopes); cast through this helper to exercise
// those runtime guards.
const ub = (input: Record<string, unknown>): UpdateBudgetAction =>
  ({ name: "update_budget", input }) as unknown as UpdateBudgetAction;

/**
 * B39: `setBudgetLimit`/`setMonthlyPlan`/`updateBudget` overwrite existing
 * data, so — per the founder's #8 decision — they're `reversible`, not
 * `destructive`: no confirm modal, but a working `undo`. Every success
 * path below now returns `{ result, undo }` instead of a bare string;
 * this helper asserts the shape and narrows the type for the caller.
 */
function assertUndoable(
  out: ChatActionResult,
): asserts out is ChatActionUndoableResult {
  expect(typeof out).toBe("object");
  expect(typeof (out as ChatActionUndoableResult).undo).toBe("function");
}

// data-08: екзекутори читають стан лише з кешу SQLite (kv UI не пише), тож
// сід для «дані з UI» кладемо туди; localStorage лишається порожнім.
function seedCache(partial: Record<string, unknown>): void {
  __setFinykSqliteStateCacheForTests(partial as never);
}

beforeEach(() => {
  localStorage.clear();
  writes.clear();
  clearFinykSqliteCache();
  __setFinykSqliteStateCacheForTests({});
  vi.clearAllMocks();
});
afterEach(() => {
  localStorage.clear();
  writes.clear();
  clearFinykSqliteCache();
});

describe("id бюджету (data-01)", () => {
  it("два бюджети в ту саму мілісекунду мають різні id без Date.now()", () => {
    vi.spyOn(Date, "now").mockReturnValue(1_777_000_000_000);
    try {
      setBudgetLimit({
        name: "set_budget_limit",
        input: { category_id: "food", limit: 100 },
      });
      const first = (writes.get("finyk_budgets") as Array<{ id: string }>)[0]!;
      seedCache({ budgets: [first] });
      setBudgetLimit({
        name: "set_budget_limit",
        input: { category_id: "transport", limit: 200 },
      });
    } finally {
      vi.mocked(Date.now).mockRestore();
    }
    const saved = writes.get("finyk_budgets") as Array<{ id: string }>;
    expect(saved).toHaveLength(2);
    expect(new Set(saved.map((b) => b.id)).size).toBe(2);
    for (const b of saved) {
      expect(b.id).toMatch(/^b_[0-9a-f]{8}-[0-9a-f]{4}-/);
      expect(b.id).not.toContain("1777000000000");
    }
  });
});

describe("setBudgetLimit", () => {
  it("creates a new limit budget and persists it", () => {
    const out = setBudgetLimit({
      name: "set_budget_limit",
      input: { category_id: "food", limit: 5000 },
    });
    assertUndoable(out);
    expect(out.result).toContain("5\u00A0000\u202F₴");
    expect(finykChatWrite).toHaveBeenCalledWith(
      "finyk_budgets",
      expect.any(Array),
    );
    const saved = writes.get("finyk_budgets") as Array<{
      type: string;
      categoryId: string;
      limit: number;
    }>;
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({
      type: "limit",
      categoryId: "food",
      limit: 5000,
    });
  });

  it("updates an existing limit in place rather than duplicating", () => {
    seedCache({
      budgets: [{ id: "b1", type: "limit", categoryId: "food", limit: 1000 }],
    });
    const out = setBudgetLimit({
      name: "set_budget_limit",
      input: { category_id: "food", limit: 2000 },
    });
    assertUndoable(out);
    const saved = writes.get("finyk_budgets") as Array<{ limit: number }>;
    expect(saved).toHaveLength(1);
    expect(saved[0]!.limit).toBe(2000);
  });

  it("не перезаписує комбо-ліміт, перша категорія якого збігається, а створює окремий з попередженням", () => {
    seedCache({
      budgets: [
        {
          id: "combo",
          type: "limit",
          categoryId: "food",
          categoryIds: ["food", "restaurant"],
          limit: 9000,
        },
      ],
    });
    const out = setBudgetLimit({
      name: "set_budget_limit",
      input: { category_id: "food", limit: 3000 },
    });
    assertUndoable(out);
    const saved = writes.get("finyk_budgets") as Array<{
      id: string;
      limit: number;
      categoryIds?: string[];
      period?: string;
      createdAt?: string;
    }>;
    expect(saved).toHaveLength(2);
    expect(saved.find((b) => b.id === "combo")!.limit).toBe(9000);
    const created = saved.find((b) => b.id !== "combo")!;
    expect(created.categoryIds).toEqual(["food"]);
    expect(created.period).toBe("month");
    expect(created.createdAt).toBeTruthy();
    expect(out.result).toContain("входить ще й в інший ліміт");
  });

  it("B39: undo restores the previous limit on an existing budget", () => {
    seedCache({
      budgets: [
        {
          id: "b1",
          type: "limit",
          categoryId: "food",
          limit: 1000,
          period: "month",
        },
      ],
    });
    const out = setBudgetLimit({
      name: "set_budget_limit",
      input: { category_id: "food", limit: 9000 },
    });
    assertUndoable(out);
    expect(
      (writes.get("finyk_budgets") as Array<{ limit: number }>)[0]!.limit,
    ).toBe(9000);

    out.undo?.();

    const restored = writes.get("finyk_budgets") as Array<{
      id: string;
      limit: number;
    }>;
    expect(restored).toHaveLength(1);
    expect(restored[0]).toMatchObject({ id: "b1", limit: 1000 });
  });

  it("B39: undo on a NEW limit removes it (no prior entry to restore)", () => {
    const out = setBudgetLimit({
      name: "set_budget_limit",
      input: { category_id: "food", limit: 5000 },
    });
    assertUndoable(out);
    expect(writes.get("finyk_budgets")).toHaveLength(1);

    out.undo?.();

    expect(writes.get("finyk_budgets")).toEqual([]);
  });

  // W2 audit: the model is untrusted input exactly like the manual form —
  // `Number(limit)` alone let NaN/negative/oversized values through and
  // reported success. Every case here asserts BOTH halves: a rejection
  // string comes back AND `finyk_budgets` is never written.
  describe("rejects an invalid amount without writing", () => {
    it.each([
      ["NaN", Number.NaN],
      ["negative", -500],
      ["zero", 0],
      ["a non-numeric string", "п'ятсот"],
      ["above the domain ceiling", 5_000_000_000],
    ])("%s limit", (_label, limit) => {
      const out = setBudgetLimit({
        name: "set_budget_limit",
        input: { category_id: "food", limit },
      });
      expect(typeof out).toBe("string");
      expect(out as string).toMatch(/додатний limit|завелика/);
      expect(finykChatWrite).not.toHaveBeenCalled();
      expect(localStorage.getItem("finyk_budgets")).toBeNull();
    });
  });
});

describe("setMonthlyPlan", () => {
  it("stores income/expense/savings as strings", () => {
    const out = setMonthlyPlan({
      name: "set_monthly_plan",
      input: { income: 50000, expense: 30000, savings: 10000 },
    });
    assertUndoable(out);
    expect(out.result).toContain("дохід 50\u00A0000");
    expect(out.result).toContain("витрати 30\u00A0000");
    expect(out.result).toContain("заощадження 10\u00A0000");
    const saved = writes.get("finyk_monthly_plan") as {
      income: string;
      expense: string;
      savings: string;
    };
    expect(saved).toEqual({
      income: "50000",
      expense: "30000",
      savings: "10000",
    });
  });

  it("merges into a previous plan, leaving unset fields untouched", () => {
    seedCache({ monthlyPlan: { income: "40000", expense: "20000" } });
    const out = setMonthlyPlan({
      name: "set_monthly_plan",
      input: { savings: 5000 },
    });
    assertUndoable(out);
    expect(out.result).toContain("дохід 40\u00A0000");
    expect(out.result).toContain("заощадження 5\u00A0000");
    const saved = writes.get("finyk_monthly_plan") as Record<string, string>;
    expect(saved["income"]).toBe("40000");
    expect(saved["savings"]).toBe("5000");
  });

  it("renders an em-dash for missing fields", () => {
    const out = setMonthlyPlan({
      name: "set_monthly_plan",
      input: { income: "" },
    });
    assertUndoable(out);
    // empty string is skipped, so all three render the "—" fallback.
    expect(out.result).toContain("дохід — / витрати — / заощадження —");
  });

  it("B39: undo restores the previous plan verbatim", () => {
    seedCache({ monthlyPlan: { income: "40000", expense: "20000" } });
    const out = setMonthlyPlan({
      name: "set_monthly_plan",
      input: { income: 999999, expense: 999999, savings: 999999 },
    });
    assertUndoable(out);
    expect(writes.get("finyk_monthly_plan")).toEqual({
      income: "999999",
      expense: "999999",
      savings: "999999",
    });

    out.undo?.();

    expect(writes.get("finyk_monthly_plan")).toEqual({
      income: "40000",
      expense: "20000",
    });
  });

  it("B39: undo on a first-ever plan restores the empty state", () => {
    const out = setMonthlyPlan({
      name: "set_monthly_plan",
      input: { income: 30000 },
    });
    assertUndoable(out);
    expect(writes.get("finyk_monthly_plan")).toEqual({ income: "30000" });

    out.undo?.();

    expect(writes.get("finyk_monthly_plan")).toEqual({});
  });

  // W2 audit: each field used to be `String(x)`-ed straight into storage —
  // NaN/negative/oversized income/expense/savings all "succeeded".
  describe("rejects an invalid amount without writing", () => {
    it.each([
      ["NaN", Number.NaN],
      ["negative", -1000],
      ["zero", 0],
      ["a non-numeric string", "багато"],
      ["above the domain ceiling", 5_000_000_000],
    ])("%s income", (_label, income) => {
      const out = setMonthlyPlan({
        name: "set_monthly_plan",
        input: { income },
      });
      expect(typeof out).toBe("string");
      expect(out as string).toMatch(/додатний income|завелика/);
      expect(finykChatWrite).not.toHaveBeenCalled();
      expect(localStorage.getItem("finyk_monthly_plan")).toBeNull();
    });

    it("rejects the whole call when a later field is invalid, writing nothing", () => {
      const out = setMonthlyPlan({
        name: "set_monthly_plan",
        input: { income: 40000, expense: -1 },
      });
      expect(typeof out).toBe("string");
      expect(out as string).toContain("додатний expense");
      expect(finykChatWrite).not.toHaveBeenCalled();
      expect(localStorage.getItem("finyk_monthly_plan")).toBeNull();
    });
  });
});

describe("updateBudget", () => {
  it("scope=limit створює ліміт з періодом і createdAt (раніше без них)", () => {
    seedCache({ budgets: [] });
    const out = updateBudget(
      ub({ scope: "limit", category_id: "food", limit: 1500 }),
    );
    assertUndoable(out);
    const saved = writes.get("finyk_budgets") as Array<{
      period?: string;
      createdAt?: string;
      categoryIds?: string[];
    }>;
    expect(saved[0]!.period).toBe("month");
    expect(saved[0]!.createdAt).toBeTruthy();
    expect(saved[0]!.categoryIds).toEqual(["food"]);
  });

  it("rejects scope='limit' without a category_id", () => {
    expect(updateBudget(ub({ scope: "limit", limit: 100 }))).toContain(
      "потрібен category_id",
    );
  });

  it("rejects scope='limit' with a non-positive limit", () => {
    expect(
      updateBudget(ub({ scope: "limit", category_id: "food", limit: 0 })),
    ).toContain("додатний limit");
  });

  it("rejects scope='limit' with a limit above the domain ceiling", () => {
    const out = updateBudget(
      ub({ scope: "limit", category_id: "food", limit: 5_000_000_000 }),
    );
    expect(typeof out).toBe("string");
    expect(out as string).toContain("завелика");
    expect(localStorage.getItem("finyk_budgets")).toBeNull();
  });

  it("creates a new limit under scope='limit'", () => {
    const out = updateBudget(
      ub({ scope: "limit", category_id: "transport", limit: 1500 }),
    );
    assertUndoable(out);
    expect(out.result).toContain("1\u00A0500\u202F₴");
    const saved = writes.get("finyk_budgets") as Array<{
      categoryId: string;
      limit: number;
    }>;
    expect(saved[0]).toMatchObject({ categoryId: "transport", limit: 1500 });
  });

  it("не поповнює архівну ціль і не створює дубль", () => {
    seedCache({
      budgets: [
        {
          id: "g1",
          type: "goal",
          name: "Авто",
          targetAmount: 50000,
          savedAmount: 0,
          contributions: [],
          archivedAt: "2026-11-01",
        },
      ],
    });
    const out = updateBudget(
      ub({
        scope: "goal",
        name: "Авто",
        target_amount: 50000,
        saved_amount: 100,
      }),
    );
    expect(typeof out).toBe("string");
    expect(out as string).toContain("в архіві");
    expect(writes.has("finyk_budgets")).toBe(false);
  });

  it("rejects scope='goal' without a name", () => {
    expect(updateBudget(ub({ scope: "goal", target_amount: 1000 }))).toContain(
      "потрібне name",
    );
  });

  it("rejects scope='goal' with a non-positive target_amount", () => {
    expect(
      updateBudget(ub({ scope: "goal", name: "Авто", target_amount: -5 })),
    ).toContain("додатний target_amount");
  });

  it("rejects scope='goal' with a target_amount above the domain ceiling", () => {
    const out = updateBudget(
      ub({
        scope: "goal",
        name: "Авто",
        target_amount: 5_000_000_000,
      }),
    );
    expect(typeof out).toBe("string");
    expect(out as string).toContain("завелика");
    expect(localStorage.getItem("finyk_budgets")).toBeNull();
  });

  it("creates a goal with default saved=0 when saved_amount omitted", () => {
    const out = updateBudget(
      ub({ scope: "goal", name: "Авто", target_amount: 100000 }),
    );
    assertUndoable(out);
    expect(out.result).toContain('"Авто"');
    expect(out.result).toContain("0/100\u00A0000\u202F₴");
    const saved = writes.get("finyk_budgets") as Array<{
      type: string;
      name: string;
      savedAmount: number;
    }>;
    expect(saved[0]).toMatchObject({
      type: "goal",
      name: "Авто",
      savedAmount: 0,
    });
  });

  it("logic-03: saved_amount дописує запис і не стирає наявний лог", () => {
    const contributions = [
      { id: "c1", amountUah: 3000, date: "2026-09-01", note: "вручну" },
      { id: "c2", amountUah: 2000, date: "2026-09-15" },
    ];
    seedCache({
      budgets: [
        {
          id: "g1",
          type: "goal",
          name: "Авто",
          targetAmount: 50000,
          savedAmount: 0,
          contributions,
        },
      ],
    });
    const out = updateBudget(
      ub({
        scope: "goal",
        name: "Авто",
        target_amount: 50000,
        saved_amount: 7000,
      }),
    );
    assertUndoable(out);
    const saved = writes.get("finyk_budgets") as Array<{
      contributions: Array<{ amountUah: number }>;
    }>;
    expect(saved[0]!.contributions.slice(0, 2)).toEqual(contributions);
    expect(saved[0]!.contributions).toHaveLength(3);
    expect(saved[0]!.contributions[2]!.amountUah).toBe(2000);
    expect(out.result).toContain("7 000/50 000");
  });

  it("logic-03: saved_amount менший за накопичене не видаляє записів і чесно про це каже", () => {
    const contributions = [{ id: "c1", amountUah: 5000, date: "2026-09-01" }];
    seedCache({
      budgets: [
        {
          id: "g1",
          type: "goal",
          name: "Авто",
          targetAmount: 50000,
          savedAmount: 0,
          contributions,
        },
      ],
    });
    const out = updateBudget(
      ub({
        scope: "goal",
        name: "Авто",
        target_amount: 50000,
        saved_amount: 1000,
      }),
    );
    assertUndoable(out);
    const saved = writes.get("finyk_budgets") as Array<{
      contributions: unknown[];
    }>;
    expect(saved[0]!.contributions).toEqual(contributions);
    expect(out.result).toContain("не видаляв");
  });

  it("updates an existing goal case-insensitively, appending the delta to the log (legacy savedAmount migrated)", () => {
    seedCache({
      budgets: [
        {
          id: "g1",
          type: "goal",
          name: "Авто",
          targetAmount: 50000,
          savedAmount: 10000,
        },
      ],
    });
    const out = updateBudget(
      ub({
        scope: "goal",
        name: "авто",
        target_amount: 80000,
        saved_amount: 20000,
      }),
    );
    assertUndoable(out);
    expect(out.result).toContain("20\u00A0000/80\u00A0000\u202F₴");
    const saved = writes.get("finyk_budgets") as Array<{
      targetAmount: number;
      contributions: Array<{ amountUah: number; note?: string }>;
    }>;
    expect(saved).toHaveLength(1);
    expect(saved[0]!.targetAmount).toBe(80000);
    // Легасі 10000 став першим записом, різниця 10000 дописана новим.
    expect(saved[0]!.contributions.map((c) => c.amountUah)).toEqual([
      10000, 10000,
    ]);
    expect(saved[0]!.contributions[1]).toMatchObject({
      note: "Через Сержанта",
    });
  });

  // logic-03: без saved_amount `buildAiContribution(0)` стирав лог поповнень
  // наявної цілі в []. Тепер лог лишається як є.
  it("logic-03: update_budget(goal) без saved_amount зберігає наявні contributions", () => {
    const contributions = [
      { id: "c1", amountUah: 3000, date: "2026-09-01", note: "вручну" },
      { id: "c2", amountUah: 2000, date: "2026-09-15" },
    ];
    seedCache({
      budgets: [
        {
          id: "g1",
          type: "goal",
          name: "Авто",
          targetAmount: 50000,
          savedAmount: 0,
          contributions,
        },
      ],
    });
    const out = updateBudget(
      ub({ scope: "goal", name: "Авто", target_amount: 80000 }),
    );
    assertUndoable(out);
    const saved = writes.get("finyk_budgets") as Array<{
      targetAmount: number;
      contributions: unknown[];
    }>;
    expect(saved[0]!.targetAmount).toBe(80000);
    expect(saved[0]!.contributions).toEqual(contributions);
    // Підсумок не вдає, що накопичено 0.
    expect(out.result).not.toContain("0/80");
  });

  it("rejects an unknown scope", () => {
    expect(updateBudget(ub({ scope: "weird" }))).toContain("Невідомий scope");
  });

  it("B39: undo (scope='limit') restores the previous limit", () => {
    seedCache({
      budgets: [{ id: "b1", type: "limit", categoryId: "food", limit: 3000 }],
    });
    const out = updateBudget(
      ub({ scope: "limit", category_id: "food", limit: 8000 }),
    );
    assertUndoable(out);
    expect(
      (writes.get("finyk_budgets") as Array<{ limit: number }>)[0]!.limit,
    ).toBe(8000);

    out.undo?.();

    const restored = writes.get("finyk_budgets") as Array<{
      id: string;
      limit: number;
    }>;
    expect(restored[0]).toMatchObject({ id: "b1", limit: 3000 });
  });

  it("B39: undo (scope='goal') restores the previous target and contributions", () => {
    seedCache({
      budgets: [
        {
          id: "g1",
          type: "goal",
          name: "Авто",
          targetAmount: 50000,
          savedAmount: 10000,
          contributions: [],
        },
      ],
    });
    const out = updateBudget(
      ub({
        scope: "goal",
        name: "Авто",
        target_amount: 999999,
        saved_amount: 999999,
      }),
    );
    assertUndoable(out);
    expect(
      (writes.get("finyk_budgets") as Array<{ targetAmount: number }>)[0]!
        .targetAmount,
    ).toBe(999999);

    out.undo?.();

    const restored = writes.get("finyk_budgets") as Array<{
      targetAmount: number;
      contributions: unknown[];
    }>;
    expect(restored[0]!.targetAmount).toBe(50000);
    expect(restored[0]!.contributions).toEqual([]);
  });

  it("B39: undo on a brand-new goal removes it", () => {
    const out = updateBudget(
      ub({ scope: "goal", name: "Нова ціль", target_amount: 1000 }),
    );
    assertUndoable(out);
    expect(writes.get("finyk_budgets")).toHaveLength(1);

    out.undo?.();

    expect(writes.get("finyk_budgets")).toEqual([]);
  });
});
