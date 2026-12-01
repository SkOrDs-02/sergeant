// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { DebtPaymentSheet } from "./DebtPaymentSheet";
import { __resetBalanceFirstPaintMirrorForTests } from "../lib/balanceVisibility";

function setup(over: Partial<Parameters<typeof DebtPaymentSheet>[0]> = {}) {
  const onSubmit = vi.fn();
  render(
    <DebtPaymentSheet
      open
      isReceivable={false}
      name="Позика"
      remaining={2500}
      cashExists
      showBalance
      onSubmit={onSubmit}
      onClose={vi.fn()}
      {...over}
    />,
  );
  return onSubmit;
}

afterEach(() => {
  __resetBalanceFirstPaintMirrorForTests();
});

describe("DebtPaymentSheet", () => {
  it("попереджає про переплату, але дозволяє зберегти", () => {
    const onSubmit = setup();
    fireEvent.change(screen.getByLabelText(/Сума/), {
      target: { value: "3000" },
    });
    expect(screen.getByText(/Це більше за залишок/).textContent).toMatch(
      /Це більше за залишок 2\s500\s₴/,
    );
    fireEvent.click(screen.getByRole("button", { name: "Внести" }));
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ amount: 3000, account: null }),
    );
  });

  it("без суми не зберігає й показує помилку", () => {
    const onSubmit = setup();
    fireEvent.click(screen.getByRole("button", { name: "Внести" }));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByText(/Вкажи суму/)).toBeInTheDocument();
  });

  it("готівка обирається лише коли рахунок існує; дебіторка: «Записати»", () => {
    setup({ cashExists: false, isReceivable: true });
    expect(screen.queryByText("Готівка")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Записати" }),
    ).toBeInTheDocument();
  });

  it("попередження в прихованому режимі без суми залишку", () => {
    setup({ showBalance: false });
    fireEvent.change(screen.getByLabelText(/Сума/), {
      target: { value: "3000" },
    });
    expect(screen.getByText(/Це більше за залишок/).textContent).toContain(
      "••••",
    );
  });

  it("передає готівку й нотатку", () => {
    const onSubmit = setup();
    fireEvent.change(screen.getByLabelText(/Сума/), {
      target: { value: "100" },
    });
    fireEvent.click(screen.getByRole("radio", { name: "Готівка" }));
    fireEvent.change(screen.getByLabelText(/Нотатка/), {
      target: { value: "Ключ" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Внести" }));
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ account: "cash", note: "Ключ", amount: 100 }),
    );
  });
});
