// Картки темпу (`spendingVelocity`, `dailyVsWeeklyPace`) віднімають підтверджені
// повернення так само, як План/Огляд: по категорії `max(0, витрати − кредити)`
// у вікні, сума = сума чистих категорій. Без повернень числа ті самі.
import { describe, expect, it } from "vitest";
import { formatNumberUk } from "@sergeant/shared";
import type { RefundCredit } from "@sergeant/finyk-domain/lib/refundNet";
import { spendingVelocityRule } from "./spendingVelocity.js";
import {
  dailyVsWeeklyPaceRule,
  evaluateDailyPace,
} from "./dailyVsWeeklyPace.js";
import {
  DAILY_PACE_REC_ID,
  WEEKLY_PACE_HIGH_REC_ID,
  WEEKLY_PACE_LOW_REC_ID,
} from "./paceSignals.js";
import type { FinanceContext, Transaction } from "../financeContext.js";

function ctx(now: string, overrides: Partial<FinanceContext>): FinanceContext {
  return {
    now: new Date(now),
    monthStart: new Date("2025-06-01T00:00:00Z"),
    transactions: [],
    manualExpenses: [],
    budgets: [],
    limits: [],
    txCategories: {},
    customCategories: [],
    hiddenTxIds: new Set<string>(),
    transferIds: new Set<string>(),
    thisMonthTx: [],
    limitUsage: [],
    canonicalMonthSpend: new Map(),
    canonicalTotalCount: new Map(),
    ...overrides,
  };
}

const tx = (id: string, uah: number, iso: string): Transaction => ({
  id,
  amount: -Math.round(uah * 100),
  time: Date.parse(iso),
});

const credit = (
  uah: number,
  iso: string,
  categoryId = "food",
): RefundCredit => ({
  txId: `refund-${iso}`,
  timeMs: Date.parse(iso),
  amountMinor: Math.round(uah * 100),
  categoryId,
});

const CATS = { this: "food", prev: "food", today: "food" };

describe("spendingVelocityRule × повернення", () => {
  const NOW = "2025-06-18T12:00:00Z"; // середа
  const base = {
    transactions: [
      tx("this", 1500, "2025-06-17T10:00:00Z"),
      tx("prev", 1000, "2025-06-10T10:00:00Z"),
    ],
    txCategories: CATS,
  };

  it("без повернень: те саме, що й раніше (1500 vs 1000 → вище)", () => {
    const plain = spendingVelocityRule.evaluate(ctx(NOW, base));
    expect(plain[0]?.id).toBe(WEEKLY_PACE_HIGH_REC_ID);
    expect(
      spendingVelocityRule.evaluate(ctx(NOW, { ...base, refundCredits: [] })),
    ).toEqual(plain);
  });

  it("повернення цього тижня знімає суму в тексті й змінює картку", () => {
    const recs = spendingVelocityRule.evaluate(
      ctx(NOW, {
        ...base,
        refundCredits: [credit(1000, "2025-06-17T11:00:00Z")],
      }),
    );
    expect(recs).toHaveLength(1);
    expect(recs[0]?.id).toBe(WEEKLY_PACE_LOW_REC_ID);
    expect(recs[0]?.body).toContain(
      `${formatNumberUk(500)} ₴ vs ${formatNumberUk(1000)} ₴`,
    );
  });

  it("надлишок повернення не опускає категорію нижче нуля", () => {
    const recs = spendingVelocityRule.evaluate(
      ctx(NOW, {
        ...base,
        refundCredits: [credit(5000, "2025-06-17T11:00:00Z")],
      }),
    );
    // чистий цей тиждень 0 → правило мовчить (thisSpend <= 0)
    expect(recs).toEqual([]);
  });
});

describe("dailyVsWeeklyPaceRule × повернення", () => {
  const NOW = "2025-06-17T12:00:00Z"; // 15:00 за Києвом
  const prev = [11, 12, 13, 14, 15, 16].map((d) =>
    tx(`p${d}`, 200, `2025-06-${d}T09:00:00Z`),
  );
  const base = {
    transactions: [...prev, tx("today", 700, "2025-06-17T09:00:00Z")],
    txCategories: CATS,
  };

  it("без повернень: сигнал спрацьовує, числа ті самі", () => {
    const plain = evaluateDailyPace(ctx(NOW, base));
    expect(plain?.todaySpend).toBe(700);
    expect(evaluateDailyPace(ctx(NOW, { ...base, refundCredits: [] }))).toEqual(
      plain,
    );
    expect(dailyVsWeeklyPaceRule.evaluate(ctx(NOW, base))[0]?.id).toBe(
      DAILY_PACE_REC_ID,
    );
  });

  it("повернення сьогодні знімає суму й попередження", () => {
    const c = ctx(NOW, {
      ...base,
      refundCredits: [credit(600, "2025-06-17T10:00:00Z")],
    });
    // чисто 100 ₴ < 200 ₴ (noise floor): картки «вище середнього» немає
    expect(evaluateDailyPace(c)).toBeNull();
  });

  it("часткове повернення зменшує цитовану суму", () => {
    const c = ctx(NOW, {
      ...base,
      refundCredits: [credit(200, "2025-06-17T10:00:00Z")],
    });
    expect(evaluateDailyPace(c)?.todaySpend).toBe(500);
    expect(dailyVsWeeklyPaceRule.evaluate(c)[0]?.title).toContain(
      `${formatNumberUk(500)} ₴`,
    );
  });
});
