/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { toKyivISODate } from "@sergeant/shared";
import { manualExpenseToTransaction } from "@sergeant/finyk-domain/domain/transactions";

const stat = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
vi.mock("../hooks/useFinykStatTransactions", () => ({
  useFinykStatTransactions: () => stat.current,
}));

import { ManualExpenseLimitPreview } from "./ManualExpenseLimitPreview";

const today = toKyivISODate();
const entry = (id: string, amount: number) =>
  manualExpenseToTransaction({
    id,
    amount,
    category: "restaurant",
    date: `${today}T09:00:00.000Z`,
    kind: "expense",
  });

function seed(over: Record<string, unknown> = {}) {
  stat.current = {
    statTransactions: [entry("a", 1480)],
    refundCredits: [],
    slots: {
      budgets: [
        { id: "l", type: "limit", categoryId: "restaurant", limit: 2500 },
      ],
      txCategories: {},
      txSplits: {},
      customCategories: [],
      showBalance: true,
      ...over,
    },
  };
}

const show = (
  props: Partial<Parameters<typeof ManualExpenseLimitPreview>[0]>,
) =>
  render(
    <ManualExpenseLimitPreview
      expenseId={null}
      amount={0}
      category="restaurant"
      date={today}
      {...props}
    />,
  );
const text = () =>
  screen.getByRole("status").textContent?.replace(/[\s\u00a0\u202f]+/g, " ");

beforeEach(() => seed());
afterEach(cleanup);

describe("ManualExpenseLimitPreview", () => {
  it("показує залишок після запису", () => {
    show({ amount: 380 });
    expect(text()).toContain("Після запису лишиться 640");
  });

  it("попереджає про перевищення і каже, скільки лишалось", () => {
    show({ amount: 1200 });
    expect(text()).toContain("Вийде на 180");
    expect(text()).toContain("лишалось 1 020");
  });

  it("рівно на межі ліміт вичерпано, а не «на 0 ₴ понад»", () => {
    show({ amount: 1020 });
    expect(text()).toContain("Ліміт буде вичерпано");
  });

  it("мовчить без суми, без ліміту на категорію і для запису поза статистикою", () => {
    show({ amount: 0 });
    show({ amount: 100, category: "transport" });
    show({ amount: 100, expenseId: "hidden" });
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("редагування не рахує старий запис удруге", () => {
    show({ amount: 1500, expenseId: "a" });
    expect(text()).toContain("Після запису лишиться 1 000");
  });

  it("з прихованими сумами чисел немає", () => {
    seed({ showBalance: false });
    show({ amount: 1200 });
    expect(text()).toBe("Вийде понад ліміт");
    cleanup();
    show({ amount: 1020 });
    expect(text()).toBe("Ліміт буде вичерпано");
  });

  it("правка без зміни дня рахує збережену мить, а не полудень", () => {
    const day = "2026-12-24";
    const saved = `${day}T08:00:00.000Z`;
    seed({
      budgets: [
        {
          id: "l",
          type: "limit",
          categoryId: "restaurant",
          limit: 2500,
          period: "one_time",
          createdAt: `${day}T15:00:00.000Z`,
        },
      ],
    });
    stat.current["statTransactions"] = [
      manualExpenseToTransaction({
        id: "a",
        amount: 100,
        category: "restaurant",
        date: saved,
        kind: "expense",
      }),
    ];
    show({ expenseId: "a", amount: 300, date: day, initialDate: saved });
    expect(screen.queryByRole("status")).toBeNull();
  });
});
