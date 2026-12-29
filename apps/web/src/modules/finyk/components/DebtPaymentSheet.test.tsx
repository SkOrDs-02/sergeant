// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import type { Transaction } from "@sergeant/finyk-domain/domain/types";

const linkable = vi.hoisted(() => ({
  error: null as unknown,
  loading: false,
  refetch: vi.fn(),
}));
vi.mock("../hooks/useLinkableTransactions", () => ({
  useLinkableTransactions: ({ base }: { base: Transaction[] }) => ({
    transactions: base,
    ...linkable,
  }),
}));

import { DebtPaymentSheet } from "./DebtPaymentSheet";
import { __resetBalanceFirstPaintMirrorForTests } from "../lib/balanceVisibility";

const income = (id: string, uah: number, description: string) =>
  ({
    id,
    amount: uah * 100,
    description,
    time: Date.UTC(2026, 11, 28, 10) / 1000,
  }) as Transaction;

const RETURN = income("ret", 10_000, "Від: Саша Предущенко");
const SALARY = income("sal", 40_000, "Зарплата");

type SheetProps = Parameters<typeof DebtPaymentSheet>[0];

function setup({
  transactions = [] as Transaction[],
  hasBank = true,
  kind = "receivable" as "receivable" | "debt",
  ...over
}: {
  transactions?: Transaction[];
  hasBank?: boolean;
  kind?: "receivable" | "debt";
} & Partial<SheetProps> = {}) {
  const props = {
    remaining: 10_000,
    cashExists: true,
    showBalance: true,
    onSubmit: vi.fn(),
    onLink: vi.fn(),
    onBrowseAll: vi.fn(),
    onClose: vi.fn(),
    ...over,
  };
  render(
    <DebtPaymentSheet
      source={{
        target: { kind, item: { id: "x", name: "Саша предущенко", amount: 1 } },
        transactions,
        linkedTxIds: [],
        hasBank,
      }}
      {...props}
    />,
  );
  return props;
}

const typeAmount = (value: string) =>
  fireEvent.change(screen.getByLabelText(/Сума/), { target: { value } });
const click = (role: "button" | "radio", name: string | RegExp) =>
  fireEvent.click(screen.getByRole(role, { name }));

afterEach(() => {
  linkable.error = null;
  linkable.loading = false;
  __resetBalanceFirstPaintMirrorForTests();
});

describe("DebtPaymentSheet: карткою", () => {
  it("операція з імʼям боржника вже обрана, «Привʼязати» не створює нової", () => {
    const p = setup({ transactions: [SALARY, RETURN] });
    const radio = screen.getByRole("radio", { name: /Саша Предущенко/ });
    expect(radio).toHaveAttribute("aria-checked", "true");
    expect(radio.textContent).toContain("схоже на повернення");
    click("button", "Привʼязати");
    expect(p.onLink).toHaveBeenCalledWith(RETURN);
    expect(p.onSubmit).not.toHaveBeenCalled();
  });

  it("без ймовірної нічого не обрано; вибір людини діє й попереджає про переплату", () => {
    const p = setup({ transactions: [SALARY] });
    expect(screen.getByRole("button", { name: "Привʼязати" })).toBeDisabled();
    click("radio", /Зарплата/);
    expect(screen.getByText(/Це більше за залишок/)).toBeInTheDocument();
    click("button", "Привʼязати");
    expect(p.onLink).toHaveBeenCalledWith(SALARY);
  });

  it("запис вручну попереджає про подвоєння й повертає до списку", () => {
    const p = setup({ transactions: [RETURN] });
    click("button", "Немає в списку, записати вручну");
    expect(screen.getByText(/їх буде дві/)).toBeInTheDocument();
    typeAmount("500");
    click("button", "Записати");
    expect(p.onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ amount: 500, account: null }),
    );
    click("button", "Обрати зі списку");
    expect(screen.getByRole("radio", { name: /Саша/ })).toBeInTheDocument();
  });

  it("«Усі операції» віддає керування повному списку", () => {
    const p = setup({ transactions: [RETURN] });
    click("button", "Усі операції");
    expect(p.onBrowseAll).toHaveBeenCalled();
  });

  it("банк є, надходжень немає: каже про це, а не показує форму", () => {
    setup();
    expect(
      screen.getByText("Надходжень за останні 90 днів немає."),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText(/Сума/)).toBeNull();
  });

  it("помилка завантаження дає повторити", () => {
    linkable.error = new Error("x");
    setup();
    click("button", "Повторити");
    expect(linkable.refetch).toHaveBeenCalled();
  });

  it("без банку й операцій одразу форма, запис без рахунку", () => {
    const p = setup({ hasBank: false, kind: "debt" });
    typeAmount("100");
    click("button", "Внести");
    expect(p.onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ amount: 100, account: null }),
    );
  });

  it("відхиляє платіж поза нижньою межею та зберігає суму і нотатку після виправлення", () => {
    const { onSubmit } = setup({ hasBank: false, kind: "debt" });
    const date = screen.getByLabelText<HTMLInputElement>("Дата");
    const amount = screen.getByLabelText(/Сума/);
    const save = screen.getByRole("button", { name: "Внести", exact: true });
    typeAmount("52,75");
    fireEvent.change(screen.getByLabelText(/Нотатка/), {
      target: { value: "Повернення" },
    });
    fireEvent.change(date, { target: { value: "1969-12-31" } });

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Дата поза допустимим діапазоном.",
    );
    fireEvent.click(save);
    fireEvent.keyDown(amount, { key: "Enter" });
    expect(onSubmit).not.toHaveBeenCalled();
    expect(save).toBeDisabled();

    const tomorrow = new Date(`${date.max}T12:00:00Z`);
    tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
    fireEvent.change(date, {
      target: { value: tomorrow.toISOString().slice(0, 10) },
    });
    expect(screen.getByRole("alert")).toHaveTextContent("Дата в майбутньому.");
    expect(save).toBeDisabled();
    fireEvent.keyDown(amount, { key: "Enter" });
    expect(onSubmit).not.toHaveBeenCalled();

    fireEvent.change(date, { target: { value: "1970-01-01" } });
    expect(save).toBeEnabled();
    fireEvent.keyDown(amount, { key: "Enter" });
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith({
      account: null,
      amount: 52.75,
      dayKey: "1970-01-01",
      note: "Повернення",
    });
  });

  it("у прихованому режимі сум немає", () => {
    setup({ transactions: [SALARY], showBalance: false });
    click("radio", /Зарплата/);
    const text = screen.getByRole("dialog").textContent;
    expect(text).toContain("••••");
    expect(text).not.toMatch(/40\s000|10\s000/);
  });
});

describe("DebtPaymentSheet: готівкою", () => {
  it("створює операцію з рахунком готівки й нотаткою", () => {
    const p = setup({ transactions: [RETURN] });
    click("radio", "Готівкою");
    typeAmount("100");
    fireEvent.change(screen.getByLabelText(/Нотатка/), {
      target: { value: "Ключ" },
    });
    click("button", "Записати");
    expect(p.onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ account: "cash", note: "Ключ", amount: 100 }),
    );
    expect(p.onLink).not.toHaveBeenCalled();
  });

  it("облік готівки не ведеться: операція без рахунку", () => {
    const p = setup({ cashExists: false });
    click("radio", "Готівкою");
    typeAmount("100");
    click("button", "Записати");
    expect(p.onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ account: null }),
    );
  });

  it("попереджає про переплату, без суми не зберігає", () => {
    const p = setup({ remaining: 2500 });
    click("radio", "Готівкою");
    click("button", "Записати");
    expect(p.onSubmit).not.toHaveBeenCalled();
    expect(screen.getByText(/Вкажи суму/)).toBeInTheDocument();
    typeAmount("3000");
    expect(screen.getByText(/Це більше за залишок/).textContent).toMatch(
      /2\s500\s₴/,
    );
    click("button", "Записати");
    expect(p.onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ amount: 3000 }),
    );
  });
});
