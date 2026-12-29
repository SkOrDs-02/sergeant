// @vitest-environment jsdom
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
} from "@testing-library/react";
import type { Transaction } from "@sergeant/finyk-domain/domain/types";
import { ToastProvider } from "@shared/hooks/useToast";

const undo = vi.hoisted(() => ({ last: null as null | (() => void) }));
vi.mock("@shared/lib/ui/undoToast", () => ({
  showUndoToast: (_t: unknown, o: { onUndo: () => void }) => {
    undo.last = o.onUndo;
    return 1;
  },
}));
import { useDebtPayment } from "./useDebtPayment";

const wrapper = ({ children }: { children: ReactNode }) => (
  <ToastProvider>{children}</ToastProvider>
);

function setup() {
  const addManualExpense = vi.fn((e) => ({ id: "mx1", ...e }));
  const removeManualExpense = vi.fn();
  const setLinkedTxRole = vi.fn();
  const view = renderHook(
    () =>
      useDebtPayment({
        addManualExpense,
        removeManualExpense,
        setLinkedTxRole,
        showBalance: true,
      }),
    { wrapper },
  );
  return { view, addManualExpense, removeManualExpense, setLinkedTxRole };
}

describe("useDebtPayment", () => {
  it("борг: витрата категорії debt і привʼязка payment під manual_ ключем", () => {
    const { view, addManualExpense, setLinkedTxRole } = setup();
    act(() =>
      view.result.current.submit(
        "debt",
        { id: "d1", name: "Позика" },
        { amount: 500, dayKey: "2026-11-20", account: "cash", note: "" },
      ),
    );
    expect(addManualExpense).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "expense",
        category: "debt",
        amount: 500,
        account: "cash",
      }),
    );
    expect(setLinkedTxRole).toHaveBeenCalledWith(
      "d1",
      "manual_mx1",
      "debt",
      "payment",
      500,
    );
  });

  it("дебіторка: надходження debt-income, без рахунку", () => {
    const { view, addManualExpense, setLinkedTxRole } = setup();
    act(() =>
      view.result.current.submit(
        "receivable",
        { id: "r1", name: "Петро" },
        { amount: 70, dayKey: "2026-11-20", account: null, note: "" },
      ),
    );
    const arg = addManualExpense.mock.calls[0]![0];
    expect(arg).toMatchObject({ kind: "income", category: "debt-income" });
    expect(arg).not.toHaveProperty("account");
    expect(setLinkedTxRole).toHaveBeenCalledWith(
      "r1",
      "manual_mx1",
      "receivable",
      "payment",
      70,
    );
  });

  it("link: привʼязує наявну операцію, нової не створює, undo знімає привʼязку", () => {
    const { view, addManualExpense, removeManualExpense, setLinkedTxRole } =
      setup();
    act(() =>
      view.result.current.link("receivable", { id: "r1", name: "Петро" }, {
        id: "bank1",
        amount: 1_000_050,
      } as Transaction),
    );
    expect(setLinkedTxRole).toHaveBeenCalledWith(
      "r1",
      "bank1",
      "receivable",
      "payment",
      10_000.5,
    );
    act(() => undo.last?.());
    expect(setLinkedTxRole).toHaveBeenLastCalledWith(
      "r1",
      "bank1",
      "receivable",
      null,
    );
    expect(addManualExpense).not.toHaveBeenCalled();
    expect(removeManualExpense).not.toHaveBeenCalled();
  });

  it("один undo-тост знімає операцію разом з привʼязкою", () => {
    const addManualExpense = vi.fn((e) => ({ id: "mx9", ...e }));
    const removeManualExpense = vi.fn();
    function Host() {
      const { submit } = useDebtPayment({
        addManualExpense,
        removeManualExpense,
        setLinkedTxRole: vi.fn(),
        showBalance: true,
      });
      return (
        <button
          onClick={() =>
            submit(
              "debt",
              { id: "d1", name: "Позика" },
              { amount: 5, dayKey: "2026-11-20", account: null, note: "" },
            )
          }
        >
          pay
        </button>
      );
    }
    render(
      <ToastProvider>
        <Host />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByText("pay"));
    expect(removeManualExpense).not.toHaveBeenCalled();
    act(() => undo.last?.());
    expect(removeManualExpense).toHaveBeenCalledWith("mx9");
  });
});
