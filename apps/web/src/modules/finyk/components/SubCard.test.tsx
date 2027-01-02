// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  render,
  screen,
  fireEvent,
  act,
  cleanup,
} from "@testing-library/react";
import { SubCard } from "./SubCard";
import type { Transaction } from "@sergeant/finyk-domain/domain/types";

const baseSub = {
  id: "sub-1",
  name: "Netflix",
  emoji: "🎬",
  keyword: "netflix",
  billingDay: 15,
  currency: "UAH",
};

describe("SubCard", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-10T09:00:00+03:00"));
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("renders the subscription name without action emoji in read mode", () => {
    render(<SubCard sub={baseSub} transactions={[]} onDelete={vi.fn()} />);
    expect(screen.getByText("Netflix")).toBeInTheDocument();
    expect(screen.queryByText("🎬")).not.toBeInTheDocument();
  });

  it("shows 'Ще не списувалось' when there is no matching transaction", () => {
    render(<SubCard sub={baseSub} transactions={[]} onDelete={vi.fn()} />);
    expect(screen.getByText("Ще не списувалось")).toBeInTheDocument();
  });

  it("masks the amount when showBalance is false", () => {
    const tx = {
      id: "tx-1",
      amount: -29900,
      time: new Date("2026-06-05T12:00:00+03:00").getTime(),
      description: "netflix.com",
      currencyCode: 980,
    } as unknown as Transaction;
    render(
      <SubCard
        sub={baseSub}
        transactions={[tx]}
        onDelete={vi.fn()}
        showBalance={false}
      />,
    );
    expect(screen.getByText("••••")).toBeInTheDocument();
  });

  it("says «Сьогодні» on an unpaid billing day and moves on once today's charge is linked", () => {
    const sub = { ...baseSub, billingDay: 10, linkedTxId: "tx-today" };
    const { unmount } = render(
      <SubCard sub={sub} transactions={[]} onDelete={vi.fn()} />,
    );
    expect(screen.getByText(/Сьогодні · 10-го/)).toBeInTheDocument();
    unmount();

    const paid = {
      id: "tx-today",
      amount: -29900,
      time: new Date("2026-06-10T08:30:00+03:00").getTime() / 1000,
      description: "netflix.com",
      currencyCode: 980,
    } as unknown as Transaction;
    render(<SubCard sub={sub} transactions={[paid]} onDelete={vi.fn()} />);
    expect(screen.getByText(/Через 30 днів · 10-го/)).toBeInTheDocument();
  });

  it("updates tomorrow to today at Kyiv midnight without remounting", () => {
    vi.setSystemTime(new Date("2026-06-09T23:59:59+03:00"));
    render(
      <SubCard
        sub={{ ...baseSub, billingDay: 10 }}
        transactions={[]}
        onDelete={vi.fn()}
      />,
    );
    expect(screen.getByText(/Завтра · 10-го/)).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(2_001);
    });

    expect(screen.getByText(/Сьогодні · 10-го/)).toBeInTheDocument();
  });

  it("refreshes a paid cycle after browser suspension without marking it due again", () => {
    vi.setSystemTime(new Date("2026-06-09T23:00:00+03:00"));
    const paid = {
      id: "tx-paid",
      amount: -29900,
      time: new Date("2026-06-09T08:30:00+03:00").getTime() / 1000,
      description: "netflix.com",
      currencyCode: 980,
    } as unknown as Transaction;
    render(
      <SubCard
        sub={{ ...baseSub, billingDay: 10, linkedTxId: "tx-paid" }}
        transactions={[paid]}
        onDelete={vi.fn()}
      />,
    );
    expect(screen.getByText(/Через 31 день · 10-го/)).toBeInTheDocument();

    vi.setSystemTime(new Date("2026-06-10T08:00:00+03:00"));
    fireEvent(window, new Event("focus"));

    expect(screen.getByText(/Через 30 днів · 10-го/)).toBeInTheDocument();
    expect(screen.queryByText(/Сьогодні · 10-го/)).not.toBeInTheDocument();
  });

  it("fires onDelete from the trash button", () => {
    const onDelete = vi.fn();
    render(<SubCard sub={baseSub} transactions={[]} onDelete={onDelete} />);
    fireEvent.click(screen.getByLabelText("Видалити підписку"));
    expect(onDelete).toHaveBeenCalledTimes(1);
  });

  it("fires onLinkTransactions and shows the bind label", () => {
    const onLink = vi.fn();
    render(
      <SubCard
        sub={baseSub}
        transactions={[]}
        onDelete={vi.fn()}
        onLinkTransactions={onLink}
      />,
    );
    fireEvent.click(screen.getByText(/Привʼязати операцію/));
    expect(onLink).toHaveBeenCalledTimes(1);
  });

  it("поля форми редагування мають доступні назви, а не лише placeholder", () => {
    render(
      <SubCard
        sub={baseSub}
        transactions={[]}
        onDelete={vi.fn()}
        onEdit={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByLabelText("Редагувати підписку"));
    expect(
      screen.getByRole("textbox", { name: "Назва підписки" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("textbox", { name: "Пошук операції за описом" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("spinbutton", { name: "День списання (1-31)" }),
    ).toBeTruthy();
    expect(screen.getByRole("combobox", { name: "Валюта" })).toBeTruthy();
  });

  it("enters edit mode and saves a valid patch", () => {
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
    expect(
      screen.getByText(/для суми підписки знайду найновішу витратну/),
    ).toBeInTheDocument();
    // Now in edit mode — change the name and save.
    const nameInput = screen.getByPlaceholderText("Назва");
    fireEvent.change(nameInput, { target: { value: "Netflix Premium" } });
    fireEvent.click(screen.getByText("Зберегти"));
    expect(onEdit).toHaveBeenCalledTimes(1);
    expect(onEdit.mock.calls[0]![0]).toMatchObject({
      name: "Netflix Premium",
      billingDay: 15,
    });
  });

  it("очікувану суму видно в редагуванні, лише поки немає списання", () => {
    const onEdit = vi.fn();
    const sub = { ...baseSub, expectedAmount: 29900 };
    const open = (ui: React.ReactElement) => {
      const view = render(ui);
      fireEvent.click(screen.getByRole("button", { name: /Редагувати/ }));
      return view;
    };
    const { unmount } = open(
      <SubCard
        sub={sub}
        transactions={[]}
        onDelete={vi.fn()}
        onEdit={onEdit}
      />,
    );
    const amount = screen.getByLabelText("Очікувана сума");
    expect(amount).toHaveValue("299");
    fireEvent.change(amount, { target: { value: "349,50" } });
    fireEvent.click(screen.getByRole("button", { name: "Зберегти" }));
    expect(onEdit).toHaveBeenLastCalledWith(
      expect.objectContaining({ expectedAmount: 34950 }),
    );
    unmount();

    // Суми приховано: поля немає, а збережена сума не губиться.
    open(
      <SubCard
        sub={sub}
        transactions={[]}
        onDelete={vi.fn()}
        onEdit={onEdit}
        showBalance={false}
      />,
    );
    expect(screen.queryByLabelText("Очікувана сума")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Зберегти" }));
    expect(onEdit).toHaveBeenLastCalledWith(
      expect.objectContaining({ expectedAmount: 29900 }),
    );
  });

  it("does not save when the billing day is out of range", () => {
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
    const dayInput = screen.getByPlaceholderText("День (1-31)");
    fireEvent.change(dayInput, { target: { value: "99" } });
    fireEvent.click(screen.getByText("Зберегти"));
    expect(onEdit).not.toHaveBeenCalled();
  });

  it("does not round a fractional billing day", () => {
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
    fireEvent.change(screen.getByPlaceholderText("День (1-31)"), {
      target: { value: "1.5" },
    });
    expect(screen.getByRole("button", { name: "Зберегти" })).toBeDisabled();
    expect(onEdit).not.toHaveBeenCalled();
  });

  it("cancels edit mode and restores the original values", () => {
    render(
      <SubCard
        sub={baseSub}
        transactions={[]}
        onDelete={vi.fn()}
        onEdit={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByLabelText("Редагувати підписку"));
    expect(screen.getByPlaceholderText("Назва")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Скасувати"));
    // Back to read mode.
    expect(screen.getByText("Netflix")).toBeInTheDocument();
  });

  it("запит редагування зі шторки бере ключове слово, збережене після монтування", () => {
    const sub = { ...baseSub, keyword: "" };
    const { rerender } = render(
      <SubCard sub={sub} transactions={[]} onDelete={vi.fn()} />,
    );
    rerender(
      <SubCard
        sub={{ ...sub, keyword: "sh.systems" }}
        transactions={[]}
        onDelete={vi.fn()}
        editSignal={1}
      />,
    );
    expect(screen.getByDisplayValue("sh.systems")).toBeInTheDocument();
  });
});
