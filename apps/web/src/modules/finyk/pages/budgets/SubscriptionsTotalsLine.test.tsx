// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import type { Transaction } from "@sergeant/finyk-domain/domain/types";
import { SubscriptionsTotalsLine } from "./SubscriptionsTotalsLine";

const subs = [
  { id: "a", keyword: "", billingDay: 1, expectedAmount: 30000 },
  {
    id: "b",
    keyword: "",
    billingDay: 1,
    period: "yearly" as const,
    billingMonth: 3,
    expectedAmount: 120000,
  },
  { id: "c", keyword: "", billingDay: 1, currency: "USD", expectedAmount: 999 },
  { id: "d", keyword: "", billingDay: 1 },
];

describe("SubscriptionsTotalsLine", () => {
  it("рахує місяць і рік у цілих гривнях, річну ділить на 12", () => {
    render(
      <SubscriptionsTotalsLine
        subscriptions={subs}
        transactions={[] as Transaction[]}
      />,
    );
    // 300 + 1200/12 = 400 на місяць, 4 800 на рік.
    const line = screen.getByTestId("subscriptions-totals").textContent ?? "";
    expect(line).toMatch(/Підписки: 400\s₴ на місяць · 4\s800\s₴ на рік/);
    expect(
      screen.getByText("Ще 1 у валюті: без курсу, не входить у суму"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Ще 1 без суми: не входить у суму"),
    ).toBeInTheDocument();
  });

  it("валютна підписка входить у суму за відомим курсом", () => {
    // Курс приїхав разом з операцією валютної картки: 9,99 $ * 40 = 399,60 грн.
    const fxTx = {
      id: "t1",
      amount: -4000,
      time: 1_700_000_000,
      accountCurrencyCode: 840,
      amountUah: -4000,
      fxRate: { uahPerUnit: 40, date: "2026-11-20" },
    } as unknown as Transaction;
    render(
      <SubscriptionsTotalsLine subscriptions={subs} transactions={[fxTx]} />,
    );
    // 300 + 100 + 399,60 = 799,60 -> 800 на місяць.
    const line = screen.getByTestId("subscriptions-totals").textContent ?? "";
    expect(line).toMatch(/Підписки: 800\s₴ на місяць/);
    expect(screen.queryByText(/у валюті/)).not.toBeInTheDocument();
  });

  it("у режимі приховування не друкує сум", () => {
    render(
      <SubscriptionsTotalsLine
        subscriptions={subs}
        transactions={[] as Transaction[]}
        showBalance={false}
      />,
    );
    expect(screen.getByText("Підписки: суми приховані")).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/400/);
  });

  it("порожній список нічого не рендерить", () => {
    const { container } = render(
      <SubscriptionsTotalsLine subscriptions={[]} transactions={[]} />,
    );
    expect(container.firstChild).toBeNull();
  });
});
