// @vitest-environment jsdom
/**
 * `TxListItem` — `memo`, тож рядок не повинен перемальовуватись, коли
 * сторінка рендериться з тими самими даними; інлайн-замикання в пропсах рядка
 * (`() => f(t)`) і ключ-індекс це знищували (звіт 2026-11-29).
 */
import React, { memo } from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";

const rowRenders = vi.hoisted(() => vi.fn());

vi.mock("@shared/components/ui/VirtualList", () => ({
  VirtualList: ({
    items,
    children,
    getItemKey,
  }: {
    items: unknown[];
    children: (item: unknown, index: number) => React.ReactNode;
    getItemKey?: (index: number, item: unknown) => string;
  }) => (
    <div data-testid="virtual-list">
      {items.map((item, i) => (
        <div key={getItemKey ? getItemKey(i, item) : i}>
          {children(item, i)}
        </div>
      ))}
    </div>
  ),
}));

vi.mock("../../components/TxListItem", () => ({
  TxListItem: memo(function MockRow(props: {
    tx: { id: string };
    onOpenDetails?: (tx: { id: string }) => void;
  }) {
    rowRenders(props.tx.id);
    return (
      <button type="button" onClick={() => props.onOpenDetails?.(props.tx)}>
        row-{props.tx.id}
      </button>
    );
  }),
}));

import { TransactionList } from "./TransactionList";
import type { Transaction } from "@sergeant/finyk-domain/domain/types";

const NOOP = (): void => undefined;
const TX_A = {
  id: "a",
  amount: -100,
  time: 1_780_000_000,
  description: "A",
} as unknown as Transaction;
const TX_B = {
  id: "b",
  amount: -200,
  time: 1_780_000_100,
  description: "B",
} as unknown as Transaction;

const stable = {
  loading: false,
  activeTx: [TX_A, TX_B],
  filtered: [TX_A, TX_B],
  groupedByDate: [{ key: "2026-06-04", items: [TX_A, TX_B] }],
  groupCounts: [2],
  flatItems: [TX_A, TX_B],
  collapsedKeys: new Set<string>(),
  daySummaries: {},
  showBalance: true,
  toggleDay: NOOP,
  selectMode: false,
  selectedIds: new Set<string>(),
  hiddenTxIdSet: new Set<string>(),
  excludedStatTxIdSet: new Set<string>(),
  txCategories: {},
  txSplits: {},
  accounts: undefined,
  customCategories: undefined,
  onToggleSelect: NOOP,
  onSwipeHideTx: NOOP,
  onSwipeDeleteManual: NOOP,
};

afterEach(() => {
  cleanup();
  rowRenders.mockClear();
});

describe("TransactionList: мемоізація рядків", () => {
  it("повторний рендер із тими самими даними не перемальовує рядки", () => {
    const onOpenTransaction = vi.fn();
    const { rerender } = render(
      <TransactionList {...stable} onOpenTransaction={onOpenTransaction} />,
    );
    expect(rowRenders).toHaveBeenCalledTimes(2);
    rowRenders.mockClear();
    rerender(
      <TransactionList {...stable} onOpenTransaction={onOpenTransaction} />,
    );
    expect(rowRenders).not.toHaveBeenCalled();
  });

  it("рядок віддає свою операцію у onOpenTransaction", () => {
    const onOpenTransaction = vi.fn();
    render(
      <TransactionList {...stable} onOpenTransaction={onOpenTransaction} />,
    );
    fireEvent.click(screen.getByText("row-b"));
    expect(onOpenTransaction).toHaveBeenCalledWith(TX_B);
  });
});

describe("TransactionList: кнопка підключення в порожньому стані", () => {
  it("перший запуск без даних показує «Підключити Monobank» і викликає onConnectBank", () => {
    const onConnectBank = vi.fn();
    render(
      <TransactionList
        {...stable}
        activeTx={[]}
        filtered={[]}
        groupedByDate={[]}
        groupCounts={[]}
        flatItems={[]}
        onOpenTransaction={NOOP}
        onConnectBank={onConnectBank}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Підключити Monobank" }),
    );
    expect(onConnectBank).toHaveBeenCalledTimes(1);
  });

  it("без onConnectBank кнопки немає", () => {
    render(
      <TransactionList
        {...stable}
        activeTx={[]}
        filtered={[]}
        groupedByDate={[]}
        groupCounts={[]}
        flatItems={[]}
        onOpenTransaction={NOOP}
      />,
    );
    expect(
      screen.queryByRole("button", { name: "Підключити Monobank" }),
    ).toBeNull();
  });
});
