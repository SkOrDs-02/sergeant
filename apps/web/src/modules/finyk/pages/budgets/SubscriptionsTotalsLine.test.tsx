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
      screen.getByText("Ще 1 у валюті: не входить у суму"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Ще 1 без суми: не входить у суму"),
    ).toBeInTheDocument();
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
