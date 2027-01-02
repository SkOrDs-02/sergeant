// @vitest-environment jsdom
/**
 * Востаннє перевірено: 2026-07-16
 * Статус: Активний
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TxRowTx } from "./TxRow";

vi.mock("@shared/components/ui/SwipeToAction", () => ({
  SwipeToAction: ({
    children,
    disabled,
    onSwipeLeft,
    onSwipeRight,
    leftLabel,
    leftColor,
    rightLabel,
    rightColor,
    showHint,
  }: {
    children: ReactNode;
    disabled?: boolean;
    onSwipeLeft?: () => void;
    onSwipeRight?: () => void;
    leftLabel?: ReactNode;
    leftColor?: string;
    rightLabel?: ReactNode;
    rightColor?: string;
    showHint?: boolean;
  }) => (
    <div
      data-testid="swipe"
      data-color={rightColor}
      data-left-color={leftColor}
      data-has-right={String(typeof onSwipeRight === "function")}
      data-disabled={String(Boolean(disabled))}
      data-show-hint={String(Boolean(showHint))}
    >
      <span>{rightLabel}</span>
      <span>{leftLabel}</span>
      <button type="button" onClick={onSwipeLeft}>
        swipe-left
      </button>
      <button type="button" onClick={onSwipeRight}>
        swipe-right
      </button>
      {children}
    </div>
  ),
}));

vi.mock("./TxRow", () => ({
  TxRow: ({
    onClick,
    onCatChange,
    onSplitChange,
    onHide,
  }: {
    onClick?: () => void;
    onCatChange?: () => void;
    onSplitChange?: () => void;
    onHide?: () => void;
  }) => (
    <button
      type="button"
      onClick={onClick}
      data-inline-category={String(Boolean(onCatChange))}
      data-inline-split={String(Boolean(onSplitChange))}
      data-inline-hide={String(Boolean(onHide))}
    >
      transaction
    </button>
  ),
}));

import { TxListItem } from "./TxListItem";

const baseProps = {
  rowIndex: 0,
  selectMode: false,
  selected: false,
  hidden: false,
  txSplits: {},
  accounts: [],
  hideAmount: false,
  onToggleSelect: vi.fn(),
};

afterEach(cleanup);

describe("TxListItem swipe label", () => {
  it("labels a manual transaction swipe as delete", () => {
    const tx = {
      id: "manual-1",
      amount: -100,
      description: "Кава",
      _manual: true,
      _manualId: "manual-1",
    } as TxRowTx;

    render(<TxListItem {...baseProps} tx={tx} onSwipeDeleteManual={vi.fn()} />);

    expect(screen.getByText("Видалити")).toBeInTheDocument();
    expect(screen.getByTestId("swipe")).toHaveAttribute(
      "data-color",
      "bg-danger-strong",
    );
  });

  it("routes repeat and delete independently on a manual expense", () => {
    const tx = {
      id: "manual-row",
      amount: -100,
      description: "Кава",
      _manual: true,
      _manualId: "manual-source",
    } as TxRowTx;
    const onRepeatExpense = vi.fn();
    const onSwipeDeleteManual = vi.fn();
    render(
      <TxListItem
        {...baseProps}
        tx={tx}
        onRepeatExpense={onRepeatExpense}
        onSwipeDeleteManual={onSwipeDeleteManual}
      />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Повторити витрату Кава" }),
    );
    expect(onRepeatExpense).toHaveBeenCalledExactlyOnceWith("manual-source");
    expect(onSwipeDeleteManual).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "swipe-left" }));
    expect(onSwipeDeleteManual).toHaveBeenCalledExactlyOnceWith(tx);
    expect(onRepeatExpense).toHaveBeenCalledTimes(1);
  });

  it.each([
    { name: "an income", amount: 100 },
    { name: "a cancelled expense", amount: -100, isCancelled: true },
    { name: "selection mode", amount: -100, selectMode: true },
  ])("hides repeat for $name", ({ amount, isCancelled, selectMode }) => {
    const tx = {
      id: "manual-row",
      amount,
      description: "Кава",
      _manual: true,
      _manualId: "manual-source",
    } as TxRowTx;

    render(
      <TxListItem
        {...baseProps}
        tx={tx}
        isCancelled={isCancelled ?? false}
        selectMode={selectMode ?? false}
        onRepeatExpense={vi.fn()}
      />,
    );

    expect(
      screen.queryByRole("button", { name: /^Повторити витрату/ }),
    ).toBeNull();
  });

  it("keeps the hide label for an imported transaction", () => {
    const tx = {
      id: "bank-1",
      amount: -100,
      description: "Кава",
    } as TxRowTx;

    render(<TxListItem {...baseProps} tx={tx} onSwipeHideTx={vi.fn()} />);

    expect(screen.getByText("Приховати")).toBeInTheDocument();
    expect(screen.getByTestId("swipe")).toHaveAttribute(
      "data-color",
      "bg-warning-strong",
    );
  });

  it("toggles row selection and disables swipe while select mode is active", () => {
    const onToggleSelect = vi.fn();
    const tx = {
      id: "bank-2",
      amount: -100,
      description: "Кава",
    } as TxRowTx;

    render(
      <TxListItem
        {...baseProps}
        tx={tx}
        selectMode
        selected
        onToggleSelect={onToggleSelect}
        onSwipeHideTx={vi.fn()}
      />,
    );

    const pick = screen.getByRole("button", { name: /^Вибрати: Кава, / });
    expect(pick).toHaveAttribute("aria-pressed", "true");
    // Сума в назві з типографським мінусом, як і у видимому тексті.
    expect(pick.getAttribute("aria-label")).toMatch(/, [−+]\d/);
    expect(pick.getAttribute("aria-label")).not.toContain("-");
    fireEvent.click(pick);
    expect(onToggleSelect).toHaveBeenCalledWith("bank-2");
    expect(screen.getByTestId("swipe")).toHaveAttribute(
      "data-disabled",
      "true",
    );
  });

  it("routes swipe callbacks for manual and imported transactions", () => {
    const onSwipeDeleteManual = vi.fn();
    const onSwipeHideTx = vi.fn();
    const manualTx = {
      id: "manual-2",
      amount: -100,
      description: "Кава",
      _manual: true,
      _manualId: "manual-2",
    } as TxRowTx;
    const importedTx = {
      id: "bank-3",
      amount: -100,
      description: "Кава",
    } as TxRowTx;

    const { rerender } = render(
      <TxListItem
        {...baseProps}
        tx={manualTx}
        onSwipeDeleteManual={onSwipeDeleteManual}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "swipe-left" }));
    expect(onSwipeDeleteManual).toHaveBeenCalledWith(manualTx);

    rerender(
      <TxListItem
        {...baseProps}
        tx={importedTx}
        onSwipeHideTx={onSwipeHideTx}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "swipe-left" }));
    expect(onSwipeHideTx).toHaveBeenCalledWith("bank-3");
    expect(screen.getByTestId("swipe")).toHaveAttribute(
      "data-show-hint",
      "true",
    );
  });

  it("opens canonical details for a manual transaction from the row click", () => {
    const onOpenDetails = vi.fn();
    const tx = {
      id: "manual-3",
      amount: -100,
      description: "Кава",
      _manual: true,
      _manualId: "manual-3",
    } as TxRowTx;

    render(<TxListItem {...baseProps} tx={tx} onOpenDetails={onOpenDetails} />);

    fireEvent.click(screen.getByRole("button", { name: "transaction" }));
    expect(onOpenDetails).toHaveBeenCalledWith(tx);
  });

  it("opens canonical details for an imported transaction from the row click", () => {
    const onOpenDetails = vi.fn();
    const tx = {
      id: "bank-9",
      amount: -100,
      description: "Кава",
    } as TxRowTx;

    render(<TxListItem {...baseProps} tx={tx} onOpenDetails={onOpenDetails} />);

    const row = screen.getByRole("button", { name: "transaction" });
    fireEvent.click(row);
    expect(onOpenDetails).toHaveBeenCalledWith(tx);
  });

  it("does not expose duplicate inline edit actions on an imported row", () => {
    const tx = {
      id: "bank-10",
      amount: -100,
      description: "Кава",
    } as TxRowTx;

    render(<TxListItem {...baseProps} tx={tx} onOpenDetails={vi.fn()} />);

    const row = screen.getByRole("button", { name: "transaction" });
    expect(row).toHaveAttribute("data-inline-category", "false");
    expect(row).toHaveAttribute("data-inline-split", "false");
    expect(row).toHaveAttribute("data-inline-hide", "false");
    expect(screen.getByTestId("swipe")).toHaveAttribute(
      "data-has-right",
      "false",
    );
  });

  it("у режимі вибору кнопки рядків мають різні назви з описом і сумою, aria-pressed і неактивний рядок під оверлеєм", () => {
    const { container, rerender } = render(
      <TxListItem
        {...baseProps}
        tx={{ id: "a", amount: -99050, description: "Сільпо" } as TxRowTx}
        selectMode
      />,
    );
    const first = screen.getByRole("button", { name: /^Вибрати: Сільпо, / });
    expect(first.getAttribute("aria-label")).toMatch(/990,50/);
    expect(first).toHaveAttribute("aria-pressed", "false");
    // Рядок під оверлеєм не в табуляції: Enter вибирає, а не відкриває деталі.
    expect(container.querySelector("[inert]")).not.toBeNull();

    rerender(
      <TxListItem
        {...baseProps}
        tx={{ id: "b", amount: -100, description: "Кава" } as TxRowTx}
        selectMode
        hideAmount
      />,
    );
    expect(
      screen.getByRole("button", { name: "Вибрати: Кава" }),
    ).toBeInTheDocument();
  });

  it("поза режимом вибору рядок не inert і оверлея немає", () => {
    const { container } = render(
      <TxListItem
        {...baseProps}
        tx={{ id: "c", amount: -100, description: "Кава" } as TxRowTx}
      />,
    );
    expect(container.querySelector("[inert]")).toBeNull();
    expect(screen.queryByRole("button", { name: /^Вибрати/ })).toBeNull();
  });

  it.each([
    { manual: false, amount: -100, name: "Операція" },
    { manual: true, amount: -100, name: "Ручна витрата" },
    { manual: true, amount: 100, name: "Ручне надходження" },
  ])("називає операцію без опису «$name»", ({ manual, amount, name }) => {
    const onToggleSelect = vi.fn();
    const tx = { id: "unnamed", amount, _manual: manual } as TxRowTx;
    render(
      <TxListItem
        {...baseProps}
        tx={tx}
        selectMode
        hideAmount
        onToggleSelect={onToggleSelect}
      />,
    );

    const select = screen.getByRole("button", { name: `Вибрати: ${name}` });
    expect(select).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(select);
    expect(onToggleSelect).toHaveBeenCalledExactlyOnceWith("unnamed");
  });

  it("не пропонує повторно приховати вже приховану операцію", () => {
    const onSwipeHideTx = vi.fn();
    const tx = { id: "hidden", amount: -100, description: "Кава" } as TxRowTx;
    render(
      <TxListItem
        {...baseProps}
        tx={tx}
        hidden
        onSwipeHideTx={onSwipeHideTx}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "swipe-left" }));
    expect(onSwipeHideTx).not.toHaveBeenCalled();
    expect(screen.getByTestId("swipe")).toHaveAttribute(
      "data-show-hint",
      "false",
    );
  });
});
