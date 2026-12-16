import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./dualWriteBridge", () => ({ finykChatWrite: vi.fn() }));

import {
  __setFinykSqliteStateCacheForTests,
  clearFinykSqliteCache,
} from "../../../../modules/finyk/lib/sqliteReader";
import { finykChatWrite } from "./dualWriteBridge";
import { addAsset, recurringExpense } from "./assets";

const mockWrite = vi.mocked(finykChatWrite);

// data-08: стан читається з прогрітого кешу SQLite, а не з kv.
beforeEach(() => {
  vi.clearAllMocks();
  clearFinykSqliteCache();
  __setFinykSqliteStateCacheForTests({});
});

// ─── addAsset ─────────────────────────────────────────────────────────────────

describe("addAsset", () => {
  it("returns error for empty name", () => {
    const result = addAsset({
      name: "add_asset",
      input: { name: "", amount: 1000 },
    });
    expect(result).toContain("назва");
  });

  it("returns error for zero amount", () => {
    const result = addAsset({
      name: "add_asset",
      input: { name: "Квартира", amount: 0 },
    });
    expect(result).toContain("додатною");
  });

  it("returns error for negative amount", () => {
    const result = addAsset({
      name: "add_asset",
      input: { name: "Квартира", amount: -100 },
    });
    expect(result).toContain("додатною");
  });

  it("persists new asset with UAH default currency", () => {
    const result = addAsset({
      name: "add_asset",
      input: { name: "Авто", amount: 500000 },
    }) as { result: string };
    expect(result.result).toContain("Авто");
    expect(result.result).toContain("500 000");
    expect(result.result).toContain("UAH");
    expect(mockWrite).toHaveBeenCalledWith(
      "finyk_assets",
      expect.arrayContaining([
        expect.objectContaining({
          name: "Авто",
          amount: 500000,
          currency: "UAH",
        }),
      ]),
    );
  });

  it("normalizes currency to uppercase 3-char", () => {
    addAsset({
      name: "add_asset",
      input: { name: "Депозит", amount: 1000, currency: "usd" },
    });
    expect(mockWrite).toHaveBeenCalledWith(
      "finyk_assets",
      expect.arrayContaining([expect.objectContaining({ currency: "USD" })]),
    );
  });

  it("trims currency to 3 chars", () => {
    addAsset({
      name: "add_asset",
      input: { name: "X", amount: 100, currency: "EURUSD" },
    });
    expect(mockWrite).toHaveBeenCalledWith(
      "finyk_assets",
      expect.arrayContaining([expect.objectContaining({ currency: "EUR" })]),
    );
  });

  it("appends to existing assets", () => {
    __setFinykSqliteStateCacheForTests({
      manualAssets: [{ id: "a1", name: "Old", amount: 100, currency: "UAH" }],
    });
    addAsset({ name: "add_asset", input: { name: "New", amount: 200 } });
    const written = mockWrite.mock.calls[0]![1] as unknown[];
    expect(written).toHaveLength(2);
  });

  it("returns object with undo function", () => {
    const result = addAsset({
      name: "add_asset",
      input: { name: "Test", amount: 100 },
    });
    expect(typeof (result as { undo: () => void }).undo).toBe("function");
  });

  it("undo removes the created asset", () => {
    const result = addAsset({
      name: "add_asset",
      input: { name: "Undo Test", amount: 300 },
    }) as { undo: () => void };
    const written = mockWrite.mock.calls[0]![1] as Array<{ id: string }>;
    const assetId = written[written.length - 1]!.id;
    vi.clearAllMocks();
    __setFinykSqliteStateCacheForTests({
      manualAssets: [{ id: assetId, name: "Undo Test", amount: 300 }],
    });
    result.undo();
    expect(mockWrite).toHaveBeenCalledWith("finyk_assets", []);
  });
});

// ─── recurringExpense ─────────────────────────────────────────────────────────

describe("recurringExpense", () => {
  it("returns error for empty name", () => {
    const result = recurringExpense({
      name: "recurring_expense",
      input: { name: "", amount: 100 },
    });
    expect(result).toContain("назва");
  });

  it("returns error for zero or negative amount", () => {
    expect(
      recurringExpense({
        name: "recurring_expense",
        input: { name: "Netflix", amount: 0 },
      }),
    ).toContain("додатною");
    expect(
      recurringExpense({
        name: "recurring_expense",
        input: { name: "Netflix", amount: -5 },
      }),
    ).toContain("додатною");
  });

  it("creates subscription and returns confirmation with id", () => {
    const { result } = recurringExpense({
      name: "recurring_expense",
      input: { name: "Netflix", amount: 199, day_of_month: 15 },
    }) as { result: string };
    expect(result).toContain("Netflix");
    expect(result).toContain("199");
    expect(result).toContain("15-го");
  });

  it("defaults day_of_month to 1 when not provided", () => {
    recurringExpense({
      name: "recurring_expense",
      input: { name: "Gym", amount: 500 },
    });
    const written = mockWrite.mock.calls[0]![1] as Array<{
      billingDay: number;
    }>;
    expect(written[written.length - 1]?.billingDay).toBe(1);
  });

  it("clamps out-of-range day_of_month to 1", () => {
    recurringExpense({
      name: "recurring_expense",
      input: { name: "X", amount: 100, day_of_month: 45 },
    });
    const written = mockWrite.mock.calls[0]![1] as Array<{
      billingDay: number;
    }>;
    expect(written[written.length - 1]?.billingDay).toBe(1);
  });

  it("пише канонічну форму: billingDay і expectedAmount у копійках", () => {
    recurringExpense({
      name: "recurring_expense",
      input: { name: "Gym", amount: 499.5, day_of_month: 12, category: "x" },
    });
    const written = mockWrite.mock.calls[0]![1] as Array<
      Record<string, unknown>
    >;
    const row = written[written.length - 1]!;
    expect(row["billingDay"]).toBe(12);
    expect(row["expectedAmount"]).toBe(49950);
    expect(row).not.toHaveProperty("amount");
    expect(row).not.toHaveProperty("dayOfMonth");
    expect(row).not.toHaveProperty("category");
  });

  it("persists to finyk_subs key", () => {
    recurringExpense({
      name: "recurring_expense",
      input: { name: "Gym", amount: 500 },
    });
    expect(mockWrite).toHaveBeenCalledWith("finyk_subs", expect.any(Array));
  });

  it("undo removes the created subscription", () => {
    const result = recurringExpense({
      name: "recurring_expense",
      input: { name: "Gym", amount: 500 },
    }) as { undo: () => void };
    const written = mockWrite.mock.calls[0]![1] as Array<{ id: string }>;
    const subId = written[written.length - 1]!.id;
    vi.clearAllMocks();
    __setFinykSqliteStateCacheForTests({
      subscriptions: [
        { id: subId, name: "Gym", keyword: "", billingDay: 1, currency: "UAH" },
      ],
    });
    result.undo();
    expect(mockWrite).toHaveBeenCalledWith("finyk_subs", []);
  });
});

describe("cold SQLite cache (data-08)", () => {
  it("addAsset відповідає чесним повідомленням і нічого не пише", () => {
    clearFinykSqliteCache();
    const out = addAsset({
      name: "add_asset",
      input: { name: "Авто", amount: 1000 },
    });
    expect(out).toContain("ще завантажуються");
    expect(mockWrite).not.toHaveBeenCalled();
  });

  it("recurringExpense відповідає чесним повідомленням і нічого не пише", () => {
    clearFinykSqliteCache();
    const out = recurringExpense({
      name: "recurring_expense",
      input: { name: "Gym", amount: 500 },
    });
    expect(out).toContain("ще завантажуються");
    expect(mockWrite).not.toHaveBeenCalled();
  });
});

describe("addAsset: валюта словом чи символом", () => {
  const savedCurrency = (currency: string) => {
    mockWrite.mockClear();
    addAsset({ name: "add_asset", input: { name: "A", amount: 1, currency } });
    return (mockWrite.mock.calls[0]![1] as Array<{ currency: string }>).at(-1)!
      .currency;
  };

  it.each([
    ["грн", "UAH"],
    ["Гривня", "UAH"],
    ["₴", "UAH"],
    ["uah", "UAH"],
    ["$", "USD"],
    ["долари", "USD"],
    ["€", "EUR"],
    ["євро", "EUR"],
    ["pln", "PLN"],
  ])("%s зберігається як %s", (input, expected) => {
    expect(savedCurrency(input)).toBe(expected);
  });
});
