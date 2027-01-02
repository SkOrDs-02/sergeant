// Status: Active.
import { describe, expect, it } from "vitest";
import { INTERNAL_TRANSFER_ID } from "../constants";
import { collectRefundCredits } from "./refundCredits";
import {
  distributeRefundAcrossDays,
  netSpendWithRefunds,
} from "./refundNetSpend";
import {
  calcFinykPeriodAggregate,
  calcFinykSpendingByDate,
  calcFinykSpendingTotal,
} from "./spending";
import { dailySpendSeries } from "./dailySpendSeries";
import { calcCategorySpent } from "./transactions";
import { getMonthlySummary } from "../domain/selectors";
import { computeFinykQuickStats } from "./quickStats";

const ts = (iso: string) => Math.floor(Date.parse(iso) / 1000);
const exp = (id: string, iso: string, minor: number) => ({
  id,
  amount: -minor,
  time: ts(iso),
  description: "Shop",
  mcc: 0,
});
const inc = (id: string, iso: string, minor: number) => ({
  id,
  amount: minor,
  time: ts(iso),
  description: "Shop refund",
  mcc: 0,
});
const NOV = Date.parse("2026-11-01T00:00:00+02:00");
const DEC = Date.parse("2026-12-01T00:00:00+02:00");
const kyivKey = (d: Date) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Kyiv" }).format(d);

// Повернення 1000 більше за листопадову витрату shopping (0): кредит не
// з'їдає food.
const tx1 = [
  exp("p1", "2026-10-20T12:00:00+03:00", 100_000),
  exp("f1", "2026-11-03T12:00:00+02:00", 200_000),
  inc("r1", "2026-11-05T12:00:00+02:00", 100_000),
];
const cats1 = { p1: "shopping", f1: "food", r1: "refund:shopping" };
const credits1 = collectRefundCredits({
  transactions: tx1,
  txCategories: cats1,
  excludedStatTxIds: ["r1"],
});
const stat1 = tx1.filter((t) => t.id !== "r1");
const nov1 = stat1.filter((t) => t.time * 1000 >= NOV && t.time * 1000 < DEC);

// shopping 1000 + food 2000, повернення shopping 300 у листопаді.
const tx2 = [
  exp("p1", "2026-11-02T12:00:00+02:00", 100_000),
  exp("f1", "2026-11-03T12:00:00+02:00", 200_000),
  inc("r1", "2026-11-05T12:00:00+02:00", 30_000),
];
const cats2 = { p1: "shopping", f1: "food", r1: "refund:shopping" };
const credits2 = collectRefundCredits({
  transactions: tx2,
  txCategories: cats2,
  excludedStatTxIds: ["r1"],
});
const stat2 = tx2.filter((t) => t.id !== "r1");

describe("чисті витрати зі сплітами й фільтрами", () => {
  const when = "2026-11-02T12:00:00+02:00";
  const split = exp("split", when, 10_001);
  const transactions = [
    null,
    split,
    exp("excluded", when, 5_000),
    exp("older", "2026-10-11T12:00:00+03:00", 4_000),
    exp("transfer", when, 3_000),
    inc("return", when, 7_500),
  ];
  const txSplits = {
    split: [
      { categoryId: "food", amount: 50.01 },
      { categoryId: "shopping", amount: 20 },
      { categoryId: INTERNAL_TRANSFER_ID, amount: 30 },
    ],
    transfer: [{ categoryId: INTERNAL_TRANSFER_ID, amount: 30 }],
  };
  const foodCredit = {
    txId: "return",
    timeMs: Date.parse(when),
    amountMinor: 7_500,
    categoryId: "food",
  };

  it.each([
    { excludedTxIds: ["excluded"] },
    { excludedTxIds: new Set(["excluded"]) },
  ])(
    "не переносить надлишок повернення між частинами витрати (%#)",
    ({ excludedTxIds }) => {
      const { rawTotal, ...result } = netSpendWithRefunds({
        transactions,
        excludedTxIds,
        txSplits,
        inWindow: (tx) =>
          "time" in tx && typeof tx.time === "number" && tx.time * 1000 >= NOV,
        refundCredits: [foodCredit],
      });
      expect(Math.round(rawTotal * 100)).toBe(7_001);
      expect(result).toEqual({
        netByCategory: { food: 0, shopping: 20 },
        appliedMinorByCategory: { food: 5_001 },
        appliedTotalMinor: 5_001,
        netTotal: 20,
      });
    },
  );

  it("зіставляє витрату й повернення в одному кошику звіту", () => {
    const result = netSpendWithRefunds({
      transactions: [split],
      txSplits,
      categoryKey: () => "essentials",
      refundCategoryKey: (id) => (id === "food" ? "essentials" : "other"),
      refundCredits: [{ ...foodCredit, amountMinor: 2_500 }],
    });
    expect(result.netByCategory).toEqual({ essentials: 45.01 });
    expect(result.appliedMinorByCategory).toEqual({ essentials: 2_500 });
    expect(result.netTotal).toBe(45.01);
  });

  it("віднімає кредит у день повернення, а залишок знімає з пізніших витрат", () => {
    const result = distributeRefundAcrossDays(
      { "2026-11-01": 50, "2026-11-04": 25.01, "2026-11-08": 10 },
      { "2026-11-01": 1_007, "2026-11-07": 1_000 },
      2_007,
    );
    expect(result).toEqual({
      "2026-11-01": 39.93,
      "2026-11-04": 25.01,
      "2026-11-08": 0,
    });
    expect(
      Object.values(result).reduce(
        (minor, day) => minor + Math.round(day * 100),
        0,
      ),
    ).toBe(6_494);
  });
});

describe("refund: єдине правило нетто по категорії", () => {
  it("1. надлишок кредиту не з'їдає інші категорії: листопад 2000", () => {
    const r = netSpendWithRefunds({
      transactions: nov1,
      txCategories: cats1,
      refundCredits: credits1,
    });
    expect(r.netByCategory).toEqual({ food: 2000 });
    expect(r.appliedTotalMinor).toBe(0);
    expect(r.netTotal).toBe(2000);
    expect(
      calcFinykSpendingTotal(nov1, {
        txCategories: cats1,
        refundCredits: credits1,
      }),
    ).toBe(2000);
    expect(
      getMonthlySummary(nov1 as never, {
        txCategories: cats1,
        refundCredits: credits1,
      }).spent,
    ).toBe(2000);
  });

  it("повне повернення дає рівно +0, а не -0 від похибки float", () => {
    const r = netSpendWithRefunds({
      transactions: [
        { id: "a", amount: -100_246, time: 1_772_323_200 },
        { id: "b", amount: -1_080_046, time: 1_772_323_200 },
      ] as never,
      txCategories: { a: "food", b: "food" },
      refundCredits: [
        {
          txId: "r-a",
          timeMs: 1_772_323_200_000,
          amountMinor: 1_180_292,
          categoryId: "food",
        },
      ] as never,
    });
    expect(Object.is(r.netTotal, 0)).toBe(true);
  });

  it("1. часткове повернення знімає лише свою категорію", () => {
    const r = netSpendWithRefunds({
      transactions: stat2,
      txCategories: cats2,
      refundCredits: credits2,
    });
    expect(r.netByCategory).toEqual({ shopping: 700, food: 2000 });
    expect(r.appliedMinorByCategory).toEqual({ shopping: 30_000 });
    expect(r.netTotal).toBe(2700);
  });

  it("2. агрегат без categoryKey: 2700, не 3000", () => {
    const a = calcFinykPeriodAggregate(stat2, {
      start: NOV,
      end: DEC,
      txCategories: cats2,
      refundCredits: credits2,
    });
    expect(a.totalSpent).toBe(2700);
  });

  it("2. quickStats budgetLeft = план − 2700", () => {
    const q = computeFinykQuickStats({
      transactions: stat2,
      txCategories: cats2,
      refundCredits: credits2,
      planExpense: 5000,
      todayStartMs: Date.parse("2026-11-20T00:00:00+02:00"),
      todayEndMs: Date.parse("2026-11-21T00:00:00+02:00"),
      monthStartMs: NOV,
    });
    expect(q.budgetLeft).toBe(2300);
  });

  it("3. денний агрегат: повернення в день без витрат, підсумок 2700", () => {
    const dateSet = new Set(
      Array.from(
        { length: 30 },
        (_, i) => `2026-11-${String(i + 1).padStart(2, "0")}`,
      ),
    );
    const r = calcFinykSpendingByDate(stat2, {
      dateSet,
      localDateKeyFn: kyivKey,
      txCategories: cats2,
      refundCredits: credits2,
    });
    expect(r.total).toBe(2700);
    expect(Object.values(r.daily).reduce((s, v) => s + v, 0)).toBe(2700);
  });

  it("3. стрічка місяця сумується у 2700", () => {
    const series = dailySpendSeries(
      stat2,
      { year: 2026, month: 11, daysInMonth: 30 },
      { txCategories: cats2, refundCredits: credits2 },
    );
    expect(series.reduce((s, d) => s + d.spent, 0)).toBe(2700);
  });

  it("5. calcCategorySpent: 100,50 − 0,50 = 100 (округлення раз)", () => {
    const txs = [exp("a", "2026-11-02T12:00:00+02:00", 10_050)];
    const cats = { a: "shopping", r: "refund:shopping" };
    const cr = collectRefundCredits({
      transactions: [...txs, inc("r", "2026-11-03T12:00:00+02:00", 50)],
      txCategories: cats,
      excludedStatTxIds: ["r"],
    });
    expect(calcCategorySpent(txs, "shopping", cats, {}, [], cr)).toBe(100);
  });

  it("без повернень числа ті самі", () => {
    expect(calcFinykSpendingTotal(stat2, { txCategories: cats2 })).toBe(3000);
    expect(
      calcFinykPeriodAggregate(stat2, { start: NOV, end: DEC }).totalSpent,
    ).toBe(3000);
  });
});

describe("тренд місяців і порівняння", () => {
  it("buildMonthlyTrend: місяць повернення = кільце того місяця", async () => {
    const { buildMonthlyTrend } = await import("../domain/trends");
    const pts = buildMonthlyTrend(stat2 as never, {
      now: new Date("2026-11-20T12:00:00+02:00"),
      txCategories: cats2,
      refundCredits: credits2,
    });
    expect(pts.find((p) => p.month === "2026-11")?.spentMinor).toBe(270_000);
  });
});
