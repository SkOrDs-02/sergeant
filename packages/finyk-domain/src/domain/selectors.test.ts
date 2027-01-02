// Status: Active.
import { describe, expect, it, vi } from "vitest";
import { INTERNAL_TRANSFER_ID } from "../constants";
import {
  compareAmounts,
  computeCategorySpendIndex,
  formatComparisonSummary,
  getCategoryDistribution,
  getCurrentVsPreviousComparison,
  getMonthlySpendSeries,
  getMonthlySummary,
  getTopCategories,
  getTopMerchants,
  getTrendComparison,
  selectCategoryDistributionFromIndex,
  selectTopCategoriesFromIndex,
} from "./selectors";
import type { Category, MonthFilter, Transaction } from "./types";

function tx(
  id: string,
  amount: number,
  date: Date,
  description = "АТБ",
  mcc = 5411,
): Transaction {
  return {
    id,
    amount,
    date: date.toISOString().slice(0, 10),
    categoryId: "",
    type: amount < 0 ? "expense" : "income",
    source: "manual",
    time: Math.floor(date.getTime() / 1000),
    description,
    mcc,
    accountId: null,
    manual: true,
    _source: "manual",
    _accountId: null,
    _manual: true,
  };
}

const jan = new Date(2026, 0, 15, 12);
const feb = new Date(2026, 1, 15, 12);
const customCategories: Category[] = [
  { id: "rent", label: "Rent", color: "#123456", keywords: ["rent"] },
  { id: "fun", label: "Fun", color: "#abcdef" },
];

describe("finyk selectors", () => {
  it("порівнює поточний і попередній місяці, якщо старе налаштування періоду має невідомий тип", () => {
    const restoredFilter = true as unknown as MonthFilter;
    const list = [tx("january", -10_000, jan), tx("february", -25_000, feb)];

    expect(
      getCurrentVsPreviousComparison(list, {
        now: feb,
        currentMonth: restoredFilter,
        previousMonth: restoredFilter,
      }),
    ).toMatchObject({
      currentMonth: "2026-02",
      previousMonth: "2026-01",
      currentSpent: 250,
      prevSpent: 100,
    });
  });

  it.each([
    {
      boundary: "2026-09-30T21:00:00Z",
      currentMonth: "2026-10",
      previousMonth: "2026-09",
    },
    {
      boundary: "2026-12-31T22:00:00Z",
      currentMonth: "2027-01",
      previousMonth: "2026-12",
    },
  ])(
    "розділяє витрати на межі $previousMonth і $currentMonth за Києвом",
    ({ boundary, currentMonth, previousMonth }) => {
      vi.stubEnv("TZ", "America/Los_Angeles");
      try {
        const now = new Date(boundary);
        const transactions = [
          tx("before", -10_000, new Date(now.getTime() - 1000)),
          tx("at-boundary", -25_000, now),
          {
            ...tx("invalid-time", -50_000, now),
            time: Number.POSITIVE_INFINITY,
          },
        ];
        expect(getMonthlySummary(transactions, currentMonth)).toMatchObject({
          spent: 250,
          txCount: 1,
        });
        expect(
          getCurrentVsPreviousComparison(transactions, { now }),
        ).toMatchObject({
          currentMonth,
          previousMonth,
          currentSpent: 250,
          prevSpent: 100,
        });
      } finally {
        vi.unstubAllEnvs();
      }
    },
  );

  it("фільтрує старий виклик за місяцем і пропускає записи без часу", () => {
    const undated = { ...tx("undated", -70_000, jan), time: 0 };
    expect(
      getMonthlySummary(
        [tx("current", -10_000, jan), tx("outside", -50_000, feb), undated],
        "2026-01",
      ),
    ).toMatchObject({ spent: 100 });
  });

  it.each(["2026-13", { year: 2026, month: 1.5 }])(
    "не переносить витрати з неіснуючого місяця %j в інший період",
    (month) => {
      expect(
        getMonthlySummary([tx("january", -10_000, jan)], { month }),
      ).toMatchObject({ spent: 0, txCount: 0 });
    },
  );

  it("у рейтингах ігнорує чисті перекази та враховує ліміт із параметрами", () => {
    const transactions = [
      tx("transfer", -100_000, jan, "Переказ"),
      tx("food", -20_000, jan, "АТБ", 5411),
      tx("cafe", -15_000, jan, "Кавʼярня", 5812),
      tx("next-month", -30_000, feb, "Ресторан", 5812),
    ];
    const options = {
      month: "2026-01",
      txSplits: {
        transfer: [{ categoryId: INTERNAL_TRANSFER_ID, amount: 1000 }],
      },
    };
    expect(getTopMerchants(transactions, options, 1)).toMatchObject([
      { name: "АТБ", totalMinor: 20_000 },
    ]);
    expect(getTopCategories(transactions, options, 1)).toMatchObject([
      { categoryId: "food", spent: 200 },
    ]);
  });

  it("summarizes by month, exclusions and split-adjusted spend", () => {
    const transactions = [
      tx("jan-food", -10_000, jan, "АТБ", 5411),
      tx("jan-income", 25_000, jan, "Salary", 0),
      tx("feb-food", -5_000, feb, "АТБ", 5411),
      tx("excluded", -4_000, jan, "Cafe", 5812),
    ];

    expect(getMonthlySummary(null)).toEqual({
      spent: 0,
      income: 0,
      balance: 0,
      txCount: 0,
      totalExpense: 0,
      totalIncome: 0,
      spentMinor: 0,
      incomeMinor: 0,
    });

    expect(
      getMonthlySummary(transactions, {
        month: "2026-01",
        excludedTxIds: ["excluded"],
        txSplits: {
          "jan-food": [
            { categoryId: "food", amount: 70 },
            { categoryId: INTERNAL_TRANSFER_ID, amount: 30 },
          ],
        },
      }),
    ).toMatchObject({
      spent: 70,
      income: 250,
      balance: 180,
      txCount: 2,
    });

    expect(
      getMonthlySummary(transactions, { month: { year: 2026, month: 2 } }),
    ).toMatchObject({ spent: 50, income: 0, txCount: 1 });
    expect(getMonthlySummary(transactions, { month: "bad" })).toMatchObject({
      spent: 190,
      income: 250,
      txCount: 4,
    });
  });

  it("builds category indexes, top categories and distributions", () => {
    const transactions = [
      tx("split", -20_000, jan, "Rent payment", 0),
      tx("food", -5_000, jan, "АТБ", 5411),
      tx("income", 10_000, jan, "Salary", 0),
      tx("outside", -9_000, feb, "Cafe", 5812),
    ];
    const index = computeCategorySpendIndex(transactions, {
      customCategories,
      txCategories: { food: "fun" },
      txSplits: {
        split: [
          { categoryId: "rent", amount: 150 },
          { categoryId: INTERNAL_TRANSFER_ID, amount: 50 },
          { categoryId: "", amount: 10 },
        ],
      },
      month: "2026-01",
    });

    expect(index).toEqual({
      catSpend: { rent: 150, fun: 50 },
      totalSpent: 200,
    });
    expect(selectTopCategoriesFromIndex(index, customCategories, 1)).toEqual([
      expect.objectContaining({ categoryId: "rent", spent: 150, pct: 75 }),
    ]);
    expect(getTopCategories(transactions, 2).map((c) => c.spent)).toEqual([
      200, 90,
    ]);
    expect(
      getCategoryDistribution(transactions, { customCategories }).length,
    ).toBeGreaterThan(0);
    expect(
      selectCategoryDistributionFromIndex({
        catSpend: { rent: 0 },
        totalSpent: 0,
      }),
    ).toEqual([
      expect.objectContaining({ categoryId: "rent", spent: 0, pct: 0 }),
    ]);
  });

  it("рахує ручну витрату за її categoryId, а не повторно вгадує «Інше»", () => {
    const manual = tx("manual", -10_000, jan, "", 0);
    manual.categoryId = "entertainment";

    expect(computeCategorySpendIndex([manual])).toEqual({
      catSpend: { entertainment: 100 },
      totalSpent: 100,
    });
  });

  it("compares trends and formats summary copy directions", () => {
    const current = [tx("current", -20_000, feb), tx("income", 30_000, feb)];
    const previous = [tx("prev", -10_000, jan), tx("prev-income", 20_000, jan)];
    const comparison = getTrendComparison(current, previous);

    expect(comparison).toMatchObject({
      currentSpent: 200,
      prevSpent: 100,
      diff: 100,
      diffPct: 100,
      currentIncome: 300,
      prevIncome: 200,
      incomeDiff: 100,
      incomeDiffPct: 50,
    });
    expect(formatComparisonSummary(comparison).direction).toBe("up");
    expect(
      formatComparisonSummary({ ...comparison, diff: -50, diffPct: -50 })
        .direction,
    ).toBe("down");
    expect(formatComparisonSummary({ ...comparison, diff: 0 }).direction).toBe(
      "equal",
    );
    expect(
      formatComparisonSummary({
        ...comparison,
        prevSpent: 0,
        currentSpent: 0,
      }).direction,
    ).toBe("no_prev");
    expect(
      formatComparisonSummary({
        ...comparison,
        prevSpent: 0,
        currentSpent: 10,
      }).direction,
    ).toBe("no_prev");
    expect(formatComparisonSummary(null).direction).toBe("no_prev");
    expect(getTrendComparison(current, [])).toMatchObject({
      diffPct: null,
      prevTxCount: 0,
    });
  });

  // Р4 спеки аналітики v2: відсоток лише з точних копійок і лише коли
  // попередній місяць є базою, а не шумом.
  describe("compareAmounts (чесна дельта)", () => {
    it("рахує відсоток з точних копійок: 247,50 → 807,50 дає 226,26 %", () => {
      // З округлених гривень (248 → 808) вийшло б 225,8 %.
      const { diffMinor, pct } = compareAmounts(80_750, 24_750);
      expect(diffMinor).toBe(56_000);
      expect(pct).toBeCloseTo(226.26, 1);
    });

    it("попередній < 10 % поточного: лише абсолютна дельта, без відсотка", () => {
      // Сліпий замір: 247,50 ₴ у серпні проти 2 593,40 ₴ у вересні давало
      // «+946 %»; база 9,5 % від поточного, тож відсотка тут не буває.
      expect(compareAmounts(259_340, 24_750)).toEqual({
        diffMinor: 234_590,
        pct: null,
      });
      // Рівно 10 % — ще база.
      expect(compareAmounts(1_000, 100)?.pct).toBe(900);
    });

    it("попередній 0: відсотка немає", () => {
      expect(compareAmounts(1_000, 0).pct).toBeNull();
      expect(compareAmounts(0, 0)).toEqual({ diffMinor: 0, pct: null });
    });

    it("поточний неповний місяць не впливає на «повність» попереднього", () => {
      // Перший день місяця: витрат ще 0, минулий місяць повний.
      expect(compareAmounts(0, 50_000).pct).toBe(-100);
    });

    it("getTrendComparison бере відсоток з копійок, а не з округлених гривень", () => {
      const prev = [tx("p", -24_750, jan)];
      const curr = [tx("c1", -24_750, feb), tx("c2", -56_000, feb)];
      const comparison = getTrendComparison(curr, prev);
      expect(comparison.prevSpent).toBe(248);
      expect(comparison.currentSpent).toBe(808);
      // З округлених 248 → 808 вийшло б 225,8 %; з точних 247,50 → 807,50
      // рівно 226,26 %.
      expect(comparison.diffPct).toBeCloseTo(226.26, 1);
      expect(comparison.diff).toBe(560);
      expect(comparison.prevTxCount).toBe(1);
      expect(formatComparisonSummary(comparison).text).toContain("(226%)");
    });
  });

  it("compares current and previous months from one transaction list", () => {
    const transactions = [
      tx("dec", -7_000, new Date(2025, 11, 15, 12)),
      tx("jan", -10_000, jan),
      tx("feb", -20_000, feb),
    ];

    expect(
      getCurrentVsPreviousComparison(transactions, {
        currentMonth: "2026-02",
      }),
    ).toMatchObject({
      currentMonth: "2026-02",
      previousMonth: "2026-01",
      currentSpent: 200,
      prevSpent: 100,
    });
    expect(
      getCurrentVsPreviousComparison(transactions, {
        currentMonth: { year: 2026, month: 1 },
      }),
    ).toMatchObject({
      currentMonth: "2026-01",
      previousMonth: "2025-12",
      currentSpent: 100,
      prevSpent: 70,
    });
    expect(
      getCurrentVsPreviousComparison(transactions, {
        currentMonth: "bad",
        previousMonth: { year: 2026, month: 1 },
        now: new Date(2026, 1, 20, 12),
      }),
    ).toMatchObject({ currentMonth: "2026-02", previousMonth: "2026-01" });
  });

  it("groups top merchants and builds monthly spend series", () => {
    const transactions = [
      tx("atb-1", -10_000, jan, "АТБ"),
      tx("atb-2", -15_000, jan, " атб  "),
      tx("split", -20_000, jan, "Landlord"),
      tx("blank", -5_000, jan, "   "),
      tx("income", 25_000, jan, "Salary"),
      tx("feb", -9_000, feb, "Cafe", 5812),
    ];

    expect(
      getTopMerchants(transactions, {
        month: "2026-01",
        txSplits: {
          split: [
            { categoryId: "rent", amount: 120 },
            { categoryId: INTERNAL_TRANSFER_ID, amount: 80 },
          ],
        },
      }),
    ).toEqual([
      { key: "атб", name: "АТБ", count: 2, total: 250, totalMinor: 25_000 },
      {
        key: "landlord",
        name: "Landlord",
        count: 1,
        total: 120,
        totalMinor: 12_000,
      },
    ]);
    expect(getTopMerchants(transactions, 1)).toHaveLength(1);
    expect(
      getTopMerchants(
        transactions,
        { excludedTxIds: new Set(["atb-1"]) },
        2,
      )[0],
    ).toMatchObject({ name: "Landlord" });

    expect(
      getMonthlySpendSeries([
        {
          month: "2026-01",
          transactions,
          excludedTxIds: ["blank"],
        },
        { month: "bad", transactions: null as unknown as Transaction[] },
      ]),
    ).toEqual([
      expect.objectContaining({ month: "2026-01", spent: 540, income: 250 }),
      { month: "bad", label: "bad", spent: 0, income: 0 },
    ]);
    expect(getMonthlySpendSeries(null)).toEqual([]);
  });
});

describe("похідні числа з точних копійок (канон § 6.1)", () => {
  it("баланс: 300,80 − 130,45 = 170,35 → +170, а не 301 − 130 = +171", () => {
    const summary = getMonthlySummary(
      [
        tx("in", 30_080, jan, "Salary", 0),
        tx("out", -13_045, jan, "АТБ", 5411),
      ],
      { month: { year: 2026, month: 1 } },
    );
    expect(summary.balance).toBe(170);
    expect(summary.spent).toBe(130);
    expect(summary.income).toBe(301);
    expect(summary.incomeMinor - summary.spentMinor).toBe(17_035);
  });

  it("баланс: 100,40 + 100,40 − 50,40 → точна різниця 150,40 → +150", () => {
    const summary = getMonthlySummary([
      tx("a", 10_040, jan, "Salary", 0),
      tx("b", 10_040, jan, "Salary", 0),
      tx("c", -5_040, jan, "АТБ", 5411),
    ]);
    expect(summary.balance).toBe(150);
  });

  it("частка категорії в розподілі з точної суми, а не з округленої гривні", () => {
    const rows = getCategoryDistribution([
      tx("f", -250, jan, "АТБ", 5411),
      tx("r", -750, jan, "Кафе", 5812),
    ]);
    const pct = Object.fromEntries(rows.map((r) => [r.categoryId, r.pct]));
    expect(pct["food"]).toBe(25);
    expect(pct["restaurant"]).toBe(75);
  });
});
