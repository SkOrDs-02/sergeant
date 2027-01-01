// @vitest-environment jsdom
/**
 * Unit tests for useBudgetOverrunInsight.
 *
 * The hook is a pure useMemo derivation — no network, no storage.
 * We verify the three main branches: null guards, overrun detection,
 * and worst-offender selection.
 */
import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import type {
  Transaction,
  LimitBudget,
} from "@sergeant/finyk-domain/domain/types";
import { useBudgetOverrunInsight } from "./useBudgetOverrunInsight";

/**
 * Minimal transaction factory. `amount` is in kopecks (negative = expense).
 *
 * `time` matters: budget limits are monthly, so the hook clamps spend to the
 * current Kyiv month. Fixtures default to 2026-06-10, inside the frozen clock
 * below; pass `timeSec` to place a row in another month.
 */
const JUNE_10_2026 = Math.floor(Date.UTC(2026, 5, 10, 9, 0, 0) / 1000);

function mkTx(
  id: string,
  amountKopecks: number,
  timeSec: number = JUNE_10_2026,
): Transaction {
  return {
    id,
    amount: amountKopecks,
    date: "2026-06-10",
    categoryId: "other",
    type: "expense",
    source: "manual",
    time: timeSec,
    description: "",
    mcc: 0,
    accountId: null,
    manual: true,
    _source: "manual",
    _accountId: null,
    _manual: true,
  };
}

function mkBudget(id: string, categoryId: string, limit: number): LimitBudget {
  return { id, type: "limit", categoryId, limit };
}

describe("useBudgetOverrunInsight", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    // 2026-06-15 12:00 Kyiv (EEST, UTC+3).
    vi.setSystemTime(new Date("2026-06-15T09:00:00Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns null when there are no limit budgets", () => {
    const { result } = renderHook(() =>
      useBudgetOverrunInsight({
        budgets: [],
        transactions: [mkTx("t1", -50000)],
        txCategories: {},
        txSplits: {},
      }),
    );
    expect(result.current).toBeNull();
  });

  it("returns null when there are no transactions", () => {
    const { result } = renderHook(() =>
      useBudgetOverrunInsight({
        budgets: [mkBudget("b1", "food", 500)],
        transactions: [],
        txCategories: {},
        txSplits: {},
      }),
    );
    expect(result.current).toBeNull();
  });

  it("returns null while the limit is not exceeded", () => {
    // Limit 1000 UAH; 99% = 990 UAH = 99 000 kopecks stays under `overLimit`.
    const tx = mkTx("t1", -99_000);
    const { result } = renderHook(() =>
      useBudgetOverrunInsight({
        budgets: [mkBudget("b1", "food", 1000)],
        transactions: [tx],
        txCategories: { t1: "food" },
        txSplits: {},
      }),
    );
    expect(result.current).toBeNull();
  });

  it("fires from exactly 100%, the same `overLimit` the Planning card uses", () => {
    // Р5 (spec finyk-analytics-v2): the former 110% margin let the Planning
    // card say «Перевищено» while the hub stayed silent and «Закрито
    // сьогодні» claimed «перевищень немає».
    const tx = mkTx("t1", -100_000);
    const { result } = renderHook(() =>
      useBudgetOverrunInsight({
        budgets: [mkBudget("b1", "food", 1000)],
        transactions: [tx],
        txCategories: { t1: "food" },
        txSplits: {},
      }),
    );
    expect(result.current!.title).toContain("100% використано");
    expect(result.current!.subtitle).toContain("Ліміт вичерпано");
    expect(result.current!.askAiPrompt).not.toContain("+0%");
  });

  it("показує перевищення на одну копійку без округлення до нуля", () => {
    const { result } = renderHook(() =>
      useBudgetOverrunInsight({
        budgets: [mkBudget("b1", "food", 1000)],
        transactions: [mkTx("t1", -100_001)],
        txCategories: { t1: "food" },
        txSplits: {},
      }),
    );
    expect(result.current?.subtitle).toContain("Перевищено на 0,01\u202F₴");
    expect(result.current?.askAiPrompt).toContain("0,01\u202F₴");
  });

  it("fires an insight when spend exceeds the overrun threshold", () => {
    // Limit 1000 UAH; spend 1200 UAH (120%) = 120 000 kopecks.
    const tx = mkTx("t1", -120_000);
    const { result } = renderHook(() =>
      useBudgetOverrunInsight({
        budgets: [mkBudget("b1", "food", 1000)],
        transactions: [tx],
        txCategories: { t1: "food" },
        txSplits: {},
      }),
    );
    expect(result.current).not.toBeNull();
    expect(result.current!.id).toBe("finyk-budget-overrun-food");
    expect(result.current!.module).toBe("finyk");
    // Percent-of-limit, the same base the Overview plashka renders.
    expect(result.current!.title).toContain("120% використано");
    expect(result.current!.action).toMatchObject({
      type: "navigate",
      path: "/finyk/budgets?limit=b1&period=2026-06",
    });
  });

  // PR-F8 (аудит 2026-09-13, хвиля 7): на Огляді Фініка перевищений ліміт
  // уже показує `BudgetAlertsList`, тож картка перевищення живе лише на хабі.
  // `FinykInsightsBlock.branches.test.tsx` пінить фільтр блоку на МОКОВАНІЙ
  // картці; сама позначка `showOn` у хуку не була запінена, і «both»
  // повертав на Огляд другий сигнал про той самий ліміт без жодного червоного.
  it("картка перевищення лише для хабу, не другим сигналом на Огляді (PR-F8)", () => {
    const { result } = renderHook(() =>
      useBudgetOverrunInsight({
        budgets: [mkBudget("b1", "food", 1000)],
        transactions: [mkTx("t1", -120_000)],
        txCategories: { t1: "food" },
        txSplits: {},
      }),
    );
    expect(result.current?.showOn).toBe("hub");
  });

  // Регресія W3-8: «Залишилось N днів» рахувалось до кінця МІСЯЦЯ для будь-якого
  // періоду ліміту. Тижневий ліміт, перевищений у вівторок, казав «27 днів».
  describe("дні до кінця періоду самого ліміту", () => {
    const weekBudget = (): LimitBudget => ({
      id: "bw",
      type: "limit",
      categoryId: "food",
      limit: 1000,
      period: "week",
    });
    const run = (budget: LimitBudget, timeSec: number) =>
      renderHook(() =>
        useBudgetOverrunInsight({
          budgets: [budget],
          transactions: [mkTx("t1", -120_000, timeSec)],
          txCategories: { t1: "food" },
          txSplits: {},
        }),
      ).result.current;

    it("тижневий ліміт у вівторок: 5 днів, а не дні до кінця місяця", () => {
      vi.setSystemTime(new Date("2026-06-16T09:00:00Z")); // вівторок
      const insight = run(weekBudget(), JUNE_10_2026 + 6 * 86_400);
      expect(insight!.subtitle).toContain("Залишилось 5 днів");
      expect(insight!.action).toMatchObject({
        path: expect.stringContaining("&period=2026-W25"),
      });
      expect(insight!.subtitle).not.toContain("14");
    });

    it("у неділю тижневого ліміту — останній день, без «0 днів»", () => {
      vi.setSystemTime(new Date("2026-06-21T09:00:00Z")); // неділя
      const insight = run(weekBudget(), JUNE_10_2026 + 11 * 86_400);
      expect(insight!.subtitle).toContain("Сьогодні останній день періоду");
      expect(insight!.subtitle).not.toContain("0 днів");
    });

    it("разовий ліміт: рядка про дні немає", () => {
      const insight = run(
        {
          id: "bo",
          type: "limit",
          categoryId: "food",
          limit: 1000,
          period: "one_time",
          createdAt: "2026-06-01T00:00:00.000Z",
        },
        JUNE_10_2026,
      );
      expect(insight).not.toBeNull();
      expect(insight!.subtitle).not.toContain("Залишилось");
      expect(insight!.action).toMatchObject({
        path: "/finyk/budgets?limit=bo",
      });
    });

    it("місячний ліміт: дні до кінця місяця", () => {
      const insight = run(mkBudget("bm", "food", 1000), JUNE_10_2026);
      expect(insight!.subtitle).toContain("Залишилось 15 днів");
    });

    it("оновлюється після півночі (денний ключ у залежностях)", () => {
      vi.setSystemTime(new Date("2026-06-16T09:00:00Z"));
      const { result, rerender } = renderHook(() =>
        useBudgetOverrunInsight({
          budgets: [mkBudget("bm", "food", 1000)],
          transactions: [mkTx("t1", -120_000)],
          txCategories: { t1: "food" },
          txSplits: {},
        }),
      );
      expect(result.current!.subtitle).toContain("Залишилось 14 днів");
      vi.setSystemTime(new Date("2026-06-17T09:00:00Z"));
      rerender();
      expect(result.current!.subtitle).toContain("Залишилось 13 днів");
    });
  });

  it("selects the worst offender when multiple budgets are overrun", () => {
    // food: 150% overrun; transport: 120% overrun — food should win.
    const txFood = mkTx("t1", -150_000); // 1500 UAH on food (limit 1000)
    const txTransport = mkTx("t2", -240_000); // 2400 UAH on transport (limit 2000)

    const { result } = renderHook(() =>
      useBudgetOverrunInsight({
        budgets: [
          mkBudget("b1", "food", 1000),
          mkBudget("b2", "transport", 2000),
        ],
        transactions: [txFood, txTransport],
        txCategories: { t1: "food", t2: "transport" },
        txSplits: {},
      }),
    );

    // food ratio = 1.5, transport ratio = 1.2 → food wins
    expect(result.current).not.toBeNull();
    expect(result.current!.id).toBe("finyk-budget-overrun-food");
  });

  // Regression: founder report 2026-07-31 — «Продукти: використано 521%
  // ліміту» on the 1st/2nd day of a month. Callers hand this hook the full
  // transaction history (the sibling MoM / recurring insights need it), and a
  // monthly limit was being compared against multi-month spend.
  it("ignores spend from previous months when scoring a monthly limit", () => {
    const may = Math.floor(Date.UTC(2026, 4, 12, 9, 0, 0) / 1000);
    const april = Math.floor(Date.UTC(2026, 3, 12, 9, 0, 0) / 1000);
    const { result } = renderHook(() =>
      useBudgetOverrunInsight({
        budgets: [mkBudget("b1", "food", 1000)],
        // 900 UAH this month (90% — under threshold) plus 4 000 UAH of older
        // history that must not count toward the June limit.
        transactions: [
          mkTx("t1", -90_000),
          mkTx("t2", -200_000, may),
          mkTx("t3", -200_000, april),
        ],
        txCategories: { t1: "food", t2: "food", t3: "food" },
        txSplits: {},
      }),
    );
    expect(result.current).toBeNull();
  });

  it("still fires on a genuine overrun inside the current month", () => {
    const may = Math.floor(Date.UTC(2026, 4, 12, 9, 0, 0) / 1000);
    const { result } = renderHook(() =>
      useBudgetOverrunInsight({
        budgets: [mkBudget("b1", "food", 1000)],
        transactions: [mkTx("t1", -120_000), mkTx("t2", -500_000, may)],
        txCategories: { t1: "food", t2: "food" },
        txSplits: {},
      }),
    );
    // Only June's 1 200 UAH counts → 120% of the limit, not 620%.
    expect(result.current).not.toBeNull();
    expect(result.current!.title).toContain("120% використано");
  });
});
