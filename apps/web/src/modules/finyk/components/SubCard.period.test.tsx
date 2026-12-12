// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { SubCard } from "./SubCard";
import type { Transaction } from "@sergeant/finyk-domain/domain/types";

const baseSub = {
  id: "sub-1",
  name: "Домен",
  keyword: "domain",
  billingDay: 12,
  currency: "UAH",
};

const tx = (id: string, amount: number, iso: string, extra = {}) =>
  ({
    id,
    amount,
    time: new Date(iso).getTime() / 1000,
    description: "domain renew",
    currencyCode: 980,
    ...extra,
  }) as unknown as Transaction;

describe("SubCard: період, невідома валюта, зміна ціни", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-29T09:00:00+02:00"));
    localStorage.clear();
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("річна підписка далі за 45 днів показує календарну дату з роком", () => {
    render(
      <SubCard
        sub={{ ...baseSub, period: "yearly", billingMonth: 3 }}
        transactions={[]}
        onDelete={vi.fn()}
      />,
    );
    expect(screen.getByText(/12 березня 2027/)).toBeInTheDocument();
    expect(screen.getByText(/щороку/)).toBeInTheDocument();
    expect(screen.queryByText(/Через/)).not.toBeInTheDocument();
  });

  it("зберігає період і місяць при редагуванні; місячна знімає поля", () => {
    const onEdit = vi.fn();
    render(
      <SubCard
        sub={baseSub}
        transactions={[]}
        onDelete={vi.fn()}
        onEdit={onEdit}
      />,
    );
    fireEvent.click(screen.getByLabelText("Редагувати підписку"));
    fireEvent.change(screen.getByLabelText("Як часто списується"), {
      target: { value: "quarterly" },
    });
    expect(screen.getByRole("button", { name: "Зберегти" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Місяць першого списання"), {
      target: { value: "2" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Зберегти" }));
    expect(onEdit).toHaveBeenCalledWith(
      expect.objectContaining({ period: "quarterly", billingMonth: 2 }),
    );

    onEdit.mockClear();
    cleanup();
    render(
      <SubCard
        sub={{ ...baseSub, period: "yearly", billingMonth: 3 }}
        transactions={[]}
        onDelete={vi.fn()}
        onEdit={onEdit}
      />,
    );
    fireEvent.click(screen.getByLabelText("Редагувати підписку"));
    fireEvent.change(screen.getByLabelText("Як часто списується"), {
      target: { value: "monthly" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Зберегти" }));
    expect(onEdit).toHaveBeenCalledWith(
      expect.objectContaining({ period: undefined, billingMonth: undefined }),
    );
  });

  it("невідома валюта картки: без числа й без вигаданого ₴", () => {
    // Операція в гривні (980), списано в іншій валюті, код якої невідомий.
    const unknown = tx("t1", -1099, "2026-11-10T12:00:00+02:00", {
      operationAmount: -4500,
      currencyCode: 980,
    });
    render(
      <SubCard sub={baseSub} transactions={[unknown]} onDelete={vi.fn()} />,
    );
    expect(screen.getByText("сума у валюті картки")).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/10[,.]99|₴/);
  });

  it("зміна ціни: показує було/стало з датою, «Зрозуміло» ховає саме цю зміну", () => {
    const txs = [
      tx("a", -19900, "2026-10-12T12:00:00+03:00"),
      tx("b", -24900, "2026-11-12T12:00:00+02:00"),
    ];
    const { unmount } = render(
      <SubCard sub={baseSub} transactions={txs} onDelete={vi.fn()} />,
    );
    expect(
      screen.getByText(/Ціна змінилась: було 199 ₴, стало 249 ₴/),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Зрозуміло" }));
    expect(screen.queryByText(/Ціна змінилась/)).not.toBeInTheDocument();
    unmount();
    render(<SubCard sub={baseSub} transactions={txs} onDelete={vi.fn()} />);
    expect(screen.queryByText(/Ціна змінилась/)).not.toBeInTheDocument();
  });

  it("зміна ціни старша за 60 днів не показується; суми приховані в режимі приховування", () => {
    const old = [
      tx("a", -19900, "2026-05-12T12:00:00+03:00"),
      tx("b", -24900, "2026-06-12T12:00:00+03:00"),
    ];
    const { unmount } = render(
      <SubCard sub={baseSub} transactions={old} onDelete={vi.fn()} />,
    );
    expect(screen.queryByText(/Ціна змінилась/)).not.toBeInTheDocument();
    unmount();
    const fresh = [
      tx("a", -19900, "2026-10-12T12:00:00+03:00"),
      tx("b", -24900, "2026-11-12T12:00:00+02:00"),
    ];
    render(
      <SubCard
        sub={baseSub}
        transactions={fresh}
        onDelete={vi.fn()}
        showBalance={false}
      />,
    );
    expect(
      screen.getByText(/Ціна змінилась, суми приховані/),
    ).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/249/);
  });

  it("needsBillingMonth: рядок «Вкажи місяць списання» відкриває редагування", () => {
    render(
      <SubCard
        sub={{ ...baseSub, period: "yearly" }}
        transactions={[]}
        onDelete={vi.fn()}
        onEdit={vi.fn()}
        needsBillingMonth
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Вкажи місяць списання" }),
    );
    expect(screen.getByLabelText("Місяць списання")).toBeInTheDocument();
  });
});
