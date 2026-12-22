// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { ToastProvider } from "@shared/hooks/useToast";

const undo = vi.hoisted(() => ({ last: null as null | (() => void) }));
vi.mock("@shared/lib/ui/undoToast", () => ({
  showUndoToast: (_t: unknown, o: { onUndo: () => void }) => {
    undo.last = o.onUndo;
    return 1;
  },
}));
import type { ManualAsset } from "../hooks/useStorage";
import { AssetsInflows } from "./AssetsInflows";
import { AssetsCashOnHand } from "./AssetsCashOnHand";
import { AssetsNetworthCard } from "./AssetsNetworthCard";
import { ManualAssetRow } from "./ManualAssetRow";

const future = new Date();
future.setFullYear(future.getFullYear() + 1);
const endDate = `${future.getFullYear()}-${String(future.getMonth() + 1).padStart(2, "0")}-15`;
const start = `${future.getFullYear() - 1}-01-10`;

const deposit = {
  id: "dep",
  name: "Депозит ПУМБ",
  amount: 0,
  currency: "UAH",
  kind: "deposit",
  status: "active",
  deposit: {
    ratePct: 15,
    startDate: start,
    endDate,
    capitalization: "monthly",
    taxPct: 23,
  },
  events: [
    { id: "e1", type: "contribution", date: start, amountMinor: 10_000_000 },
  ],
} as unknown as ManualAsset;

describe("AssetsInflows", () => {
  it("порожній блок не показується", () => {
    render(<AssetsInflows manualAssets={[]} showBalance />);
    expect(screen.queryByTestId("finyk-asset-inflows")).toBeNull();
  });

  it("показує кінець депозиту з датою, назвою й сумою; ховає суму", () => {
    const { rerender } = render(
      <AssetsInflows manualAssets={[deposit]} showBalance />,
    );
    expect(screen.getByText("Найближчі надходження")).toBeInTheDocument();
    expect(screen.getByText("Депозит ПУМБ")).toBeInTheDocument();
    expect(screen.getByText(/Кінець депозиту/)).toBeInTheDocument();
    rerender(<AssetsInflows manualAssets={[deposit]} showBalance={false} />);
    expect(screen.getByTestId("finyk-asset-inflows").textContent).toContain(
      "••••",
    );
  });
});

describe("AssetsCashOnHand: готівка в мінусі", () => {
  const noop = () => {};
  it("пише пояснення в рядку й дає вказати фактичну суму", () => {
    render(
      <AssetsCashOnHand
        balanceMinor={-5000}
        onCreate={noop}
        onSetActual={noop}
        showBalance
      />,
    );
    expect(
      screen.getByText("Витрат більше, ніж було готівки: перевір залишок"),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^Готівка на руках/ }));
    fireEvent.click(
      screen.getByRole("button", { name: "Вказати фактичну суму" }),
    );
    expect(screen.getByLabelText(/Фактична сума/)).toBeInTheDocument();
  });

  it("з плюсом рядка немає; перемикачі руху є і викликають onToggleOption", () => {
    const onToggleOption = vi.fn();
    render(
      <AssetsCashOnHand
        balanceMinor={5000}
        onCreate={noop}
        onSetActual={noop}
        showBalance
        onToggleOption={onToggleOption}
      />,
    );
    expect(screen.queryByText(/Витрат більше/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Готівка на руках/ }));
    const flow = screen.getByTestId("finyk-cash-flow");
    fireEvent.click(within(flow).getAllByRole("switch")[0]!);
    expect(onToggleOption).toHaveBeenCalledWith("countDeposits", true);
  });
});

describe("AssetsNetworthCard: копія", () => {
  it("називає суми без курсу, а з прихованими сумами лише факт", () => {
    const props = {
      networth: 100,
      totalAssets: 100,
      totalDebt: 0,
      excluded: [
        { symbol: "$", amount: 1200 },
        { symbol: "€", amount: 300 },
      ],
    };
    const { rerender } = render(<AssetsNetworthCard {...props} showBalance />);
    expect(
      screen.getByText(/^Без 1\s200 \$ і 300 €: для них немає курсу$/),
    ).toBeInTheDocument();
    rerender(<AssetsNetworthCard {...props} showBalance={false} />);
    expect(screen.getByText(/Частина активів без курсу/)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/200/);
  });

  it("новачку під нулями: пояснення й «Додати актив»", () => {
    const onAddAsset = vi.fn();
    render(
      <AssetsNetworthCard
        networth={0}
        totalAssets={0}
        totalDebt={0}
        showBalance
        onAddAsset={onAddAsset}
      />,
    );
    expect(screen.getByText(/зʼявиться твій капітал/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Додати актив" }));
    expect(onAddAsset).toHaveBeenCalled();
  });
});

describe("Закриття активу без глухого кута", () => {
  const closed = { ...deposit, status: "closed", closedAt: "2026-01-01" };
  const renderRow = (asset: ManualAsset, onChange = vi.fn()) => {
    render(
      <ToastProvider>
        <ManualAssetRow
          asset={asset}
          today="2026-11-29"
          showBalance
          onEdit={vi.fn()}
          onDelete={vi.fn()}
          onChange={onChange}
        />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: /^Депозит ПУМБ/ }));
    return onChange;
  };

  it("закритий актив можна відкрити знову, з undo-тостом", () => {
    const onChange = renderRow(closed as ManualAsset);
    fireEvent.click(
      screen.getByRole("button", { name: /Відкрити знову «Депозит ПУМБ»/ }),
    );
    expect(onChange.mock.calls[0]![0]).toMatchObject({ status: "active" });
    act(() => undo.last?.());
    const undoFn = onChange.mock.calls[1]![0] as (
      p: ManualAsset,
    ) => ManualAsset;
    expect(undoFn(onChange.mock.calls[0]![0])).toMatchObject({
      status: "closed",
    });
  });

  it("видалення події журналу дає undo, що повертає подію", () => {
    const onChange = renderRow(deposit);
    fireEvent.click(screen.getByRole("button", { name: /Історія активу/ }));
    fireEvent.click(screen.getByRole("button", { name: /Видалити подію/ }));
    expect((onChange.mock.calls[0]![0] as ManualAsset)["events"]).toHaveLength(
      0,
    );
    act(() => undo.last?.());
    const restore = onChange.mock.calls[1]![0] as (
      p: ManualAsset,
    ) => ManualAsset;
    const restored = restore({ ...deposit, events: [] } as ManualAsset);
    expect(restored["events"]).toHaveLength(1);
  });

  it("рядок: символ ₴ замість UAH, копійки парою", () => {
    renderRow(deposit);
    expect(
      screen.getByRole("button", { name: /^Депозит ПУМБ/ }),
    ).toHaveTextContent(/₴/);
    expect(screen.queryByText(/UAH/)).toBeNull();
  });
});
