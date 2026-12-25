// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { buildBalanceForecast } from "@sergeant/finyk-domain/domain/balanceForecast";
import { BalanceForecastRow } from "./BalanceForecast";

afterEach(cleanup);

const forecast = (balanceMinor = 1_840_000) =>
  buildBalanceForecast({
    balanceMinor,
    nowMs: Date.parse("2026-12-21T12:00:00+02:00"),
    transactions: [],
    subscriptions: [
      {
        id: "k",
        name: "Комунальні",
        billingDay: 28,
        expectedAmount: 240_000,
      },
      { id: "n", name: "Netflix", billingDay: 5, expectedAmount: 27_950 },
      { id: "u", name: "Хмара", billingDay: 6 },
    ],
    manualDebts: [],
    receivables: [
      { id: "r", name: "Андрій", amount: 2_000, dueDate: "2027-01-10" },
    ],
  });

const text = (el: HTMLElement) =>
  (el.textContent ?? "").replace(/[\s\u00a0\u202f]+/g, " ");

function renderRow(props: { balanceMinor?: number; showBalance?: boolean }) {
  const onAddPayment = vi.fn();
  render(
    <BalanceForecastRow
      forecast={forecast(props.balanceMinor)}
      showBalance={props.showBalance ?? true}
      onAddPayment={onAddPayment}
    />,
  );
  return onAddPayment;
}

describe("BalanceForecastRow", () => {
  it("рядок каже залишок і скільки рухів у ньому", () => {
    renderRow({});
    const row = screen.getByRole("button");
    expect(text(row)).toContain("2 платежі й 1 повернення боргу");
    expect(text(row)).toContain("17 720,50 ₴");
  });

  it("аркуш показує залишок після кожного платежу й що не враховано", () => {
    const onAddPayment = renderRow({});
    fireEvent.click(screen.getByRole("button"));
    const rows = screen.getAllByRole("listitem").map(text);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatch(/28 груд.*Комунальні.*−2 400 ₴лишиться 16 000 ₴/);
    expect(rows[2]).toMatch(/Андрій.*Повернення боргу.*\+2 000 ₴/);
    expect(text(screen.getByRole("dialog"))).toContain(
      "Не враховано: Хмара (сума невідома)",
    );
    expect(text(screen.getByRole("dialog"))).toContain("На 20 січня");
    fireEvent.click(
      screen.getByRole("button", { name: "Додати регулярний платіж" }),
    );
    expect(onAddPayment).toHaveBeenCalledOnce();
  });

  it("мінус має колір, а приховані суми його не видають", () => {
    renderRow({ balanceMinor: 0 });
    expect(text(screen.getByRole("button"))).toContain("−679,50 ₴");
    expect(document.querySelector(".text-danger-strong")).not.toBeNull();
    cleanup();
    renderRow({ balanceMinor: 0, showBalance: false });
    expect(text(screen.getByRole("button"))).toContain("••••");
    expect(text(screen.getByRole("button"))).not.toMatch(/\d ₴/);
    expect(document.querySelector(".text-danger-strong")).toBeNull();
  });
});
