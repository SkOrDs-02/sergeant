// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import type { Transaction } from "@sergeant/finyk-domain/domain/types";
import { AnalyticsBankNotes } from "./AnalyticsBankNotes";

function tx(id: string, iso: string, commissionRate?: number) {
  return {
    id,
    amount: -10_000,
    time: Math.floor(new Date(iso).getTime() / 1000),
    commissionRate,
  } as unknown as Transaction;
}

describe("AnalyticsBankNotes", () => {
  afterEach(cleanup);

  it("нічого не малює без комісій і без обрізаної історії", () => {
    const { container } = render(
      <AnalyticsBankNotes
        transactions={[tx("a", "2026-11-05T10:00:00Z")]}
        fromKey="2026-11-01"
        toKey="2026-11-30"
      />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("сумує комісії лише в межах періоду, цілі гривні", () => {
    render(
      <AnalyticsBankNotes
        transactions={[
          tx("a", "2026-11-05T10:00:00Z", 1250),
          tx("b", "2026-11-30T21:30:00Z", 500),
          tx("out", "2026-10-31T10:00:00Z", 99_900),
        ]}
        fromKey="2026-11-01"
        toKey="2026-11-30"
      />,
    );
    expect(
      screen.getByText("Комісії банку за період: 18 ₴"),
    ).toBeInTheDocument();
  });

  it("ховає число в режимі приховування сум", () => {
    render(
      <AnalyticsBankNotes
        transactions={[tx("a", "2026-11-05T10:00:00Z", 1250)]}
        fromKey="2026-11-01"
        toKey="2026-11-30"
        showBalance={false}
      />,
    );
    expect(
      screen.getByText("Комісії банку за період: ••••"),
    ).toBeInTheDocument();
  });

  it("попереджає про обрізану історію банку", () => {
    render(
      <AnalyticsBankNotes
        transactions={[]}
        fromKey="2026-11-01"
        toKey="2026-11-30"
        historyTruncated
      />,
    );
    expect(
      screen.getByText(
        "Показую не всю історію банку: операцій забагато для одного завантаження",
      ),
    ).toBeInTheDocument();
  });
});
