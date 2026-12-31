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

describe("повернення для розбитих і згрупованих витрат", () => {
  it.each([
    { format: "масив", excludedTxIds: ["hidden"] },
    { format: "Set", excludedTxIds: new Set(["hidden"]) },
  ])(
    "часткові повернення зменшують лише витратні частки за період (виключення: $format)",
    ({ excludedTxIds }) => {
      const date = "2026-11-03T12:00:00+02:00";
      const refund = (
        txId: string,
        categoryId: string,
        amountMinor: number,
      ) => ({
        txId,
        categoryId,
        amountMinor,
        timeMs: Date.parse(date),
      });
      const result = netSpendWithRefunds({
        transactions: [
          null,
          exp("split", date, 14_999),
          exp("normal", date, 2_001),
          exp("transfer", date, 1_000),
          exp("hidden", date, 50_000),
          exp("previous-month", "2026-10-31T12:00:00+02:00", 50_000),
          inc("income", date, 25_000),
        ],
        excludedTxIds,
        inWindow: (tx) => tx.id !== "previous-month",
        txCategories: { normal: "food" },
        txSplits: {
          split: [
            { categoryId: "food", amount: 79.99 },
            { categoryId: "transport", amount: 20 },
            { categoryId: INTERNAL_TRANSFER_ID, amount: 50 },
          ],
          transfer: [{ categoryId: INTERNAL_TRANSFER_ID, amount: 10 }],
        },
        refundCredits: [
          refund("food-one", "food", 2_000),
          refund("food-two", "food", 10_000),
          refund("transport-one", "transport", 555),
          refund("other-one", "shopping", 4_000),
        ],
      });

      expect(result).toEqual({
        rawTotal: 120,
        netTotal: 14.45,
        appliedTotalMinor: 10_555,
        netByCategory: { food: 0, transport: 14.45 },
        appliedMinorByCategory: { food: 10_000, transport: 555 },
      });
    },
  );

  it("підсумовує повернення, коли дві категорії зведено в один кошик звіту", () => {
    const date = "2026-11-03T12:00:00+02:00";
    const result = netSpendWithRefunds({
      transactions: [
        exp("food", date, 4_030),
        exp("shopping", date, 2_570),
        exp("transport", date, 999),
      ],
      categoryKey: (tx) => (tx.id === "transport" ? "transport" : "home"),
      refundCategoryKey: (id) => (id === "transport" ? "transport" : "home"),
      refundCredits: [
        {
          txId: "r-food",
          categoryId: "food",
          timeMs: Date.parse(date),
          amountMinor: 151,
        },
        {
          txId: "r-shopping",
          categoryId: "shopping",
          timeMs: Date.parse(date),
          amountMinor: 249,
        },
      ],
    });

    expect(result.netByCategory).toEqual({ home: 62, transport: 9.99 });
    expect(result.appliedMinorByCategory).toEqual({ home: 400 });
    expect(result.netTotal).toBe(71.99);
  });

  it("знімає кредит у день повернення, а залишок бере з найпізнішого дня витрат", () => {
    expect(
      distributeRefundAcrossDays(
        { "2026-11-01": 1.03, "2026-11-04": 2.11, "2026-11-06": 4.22 },
        { "2026-11-04": 122, "2026-11-05": 189 },
        311,
      ),
    ).toEqual({
      "2026-11-01": 1.03,
      "2026-11-04": 0.89,
      "2026-11-06": 2.33,
    });
  });
});
