// @vitest-environment jsdom
/** @status Active */
import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@shared/hooks/useToast";
import type { ManualAsset } from "../hooks/useStorage";
import { SavingsAssetDetails } from "./SavingsAssetDetails";

const undo = vi.hoisted(() => ({ last: null as (() => void) | null }));
vi.mock("@shared/lib/ui/undoToast", () => ({
  showUndoToast: (_toast: unknown, options: { onUndo: () => void }) => {
    undo.last = options.onUndo;
  },
}));

const today = "2026-12-27";
const asset: ManualAsset = {
  id: "fund",
  name: "Резерв",
  amount: 1000,
  kind: "fund",
  currency: "UAH",
};

function open(initial: ManualAsset) {
  function Harness() {
    const [current, setCurrent] = useState(initial);
    return (
      <ToastProvider>
        <SavingsAssetDetails
          asset={current}
          today={today}
          showBalance
          onChange={setCurrent}
        />
        <div data-testid="record">{JSON.stringify(current)}</div>
      </ToastProvider>
    );
  }
  render(<Harness />);
  return () =>
    JSON.parse(
      screen.getByTestId("record").textContent ?? "null",
    ) as ManualAsset;
}

describe("SavingsAssetDetails: операції з активом", () => {
  it("закриває депозит після завершення строку і повертає його за скасуванням", () => {
    const record = open({
      ...asset,
      kind: "deposit",
      deposit: { ratePct: 10, endDate: "2026-12-01" },
    });
    expect(screen.getByRole("status")).toHaveTextContent("Строк минув");
    fireEvent.click(screen.getByRole("button", { name: /Закрити актив/ }));
    expect(record()).toMatchObject({ status: "closed", closedAt: today });
    act(() => {
      undo.last?.();
    });
    expect(record()).toMatchObject({ status: "active", closedAt: null });
  });

  it("оновлює валютний курс із десятковою комою", () => {
    const record = open({ ...asset, currency: "USD" });
    const field = screen.getByRole("textbox", { name: "Курс, ₴" });
    const save = screen.getByRole("button", { name: "Оновити курс" });
    expect(save).toBeDisabled();
    fireEvent.change(field, { target: { value: "41,5" } });
    fireEvent.click(save);
    expect(record()).toMatchObject({
      fxRate: { uahPerUnit: 41.5, asOf: today },
    });
  });

  it("скасування повторного відкриття повертає початкову дату закриття", () => {
    const record = open({ ...asset, status: "closed", closedAt: "2026-10-12" });
    fireEvent.click(screen.getByRole("button", { name: /Відкрити знову/ }));
    expect(record()).toMatchObject({ status: "active", closedAt: null });
    expect(undo.last).toBeTypeOf("function");
    act(() => {
      undo.last?.();
    });
    expect(record()).toMatchObject({
      status: "closed",
      closedAt: "2026-10-12",
    });
  });

  it("записує подію активу після виправлення дати за допустимою межею", () => {
    const record = open(asset);
    fireEvent.click(screen.getByRole("button", { name: /Історія активу/ }));
    fireEvent.change(screen.getByRole("textbox", { name: "Сума" }), {
      target: { value: "100" },
    });
    const date = screen.getByLabelText("Дата");
    const save = screen.getByRole("button", { name: "Записати" });
    fireEvent.change(date, { target: { value: "2100-01-02" } });

    expect(screen.getByText("Дата поза допустимим діапазоном.")).toBeVisible();
    fireEvent.click(save);
    expect(record()["events"] ?? []).toHaveLength(0);
    expect(save).toBeDisabled();

    fireEvent.change(date, { target: { value: "2100-01-01" } });
    fireEvent.click(save);
    expect(record()["events"]).toEqual([
      expect.objectContaining({ date: "2100-01-01", amountMinor: 10000 }),
    ]);
  });

  it("дозволяє внесок в ОВДП без кількості, але відхиляє 0, мінус і дроби", () => {
    const record = open({
      ...asset,
      kind: "ovdp",
      ovdp: {
        nominalMinor: 100000,
        count: 1,
        couponRatePct: 12,
        couponsPerYear: 2,
        maturityDate: "2027-09-01",
        taxPct: 0,
      },
    });
    fireEvent.click(screen.getByRole("button", { name: /Історія активу/ }));
    fireEvent.change(screen.getByRole("textbox", { name: "Сума" }), {
      target: { value: "500" },
    });
    const count = screen.getByRole("textbox", { name: "Облігацій, шт" });
    const save = screen.getByRole("button", { name: "Записати" });
    expect(save).toBeEnabled();
    for (const value of ["-1", "0", "1.5", "1e2"]) {
      fireEvent.change(count, { target: { value } });
      expect(save).toBeDisabled();
    }
    fireEvent.change(count, { target: { value: "2" } });
    fireEvent.click(save);
    expect(record()["events"]).toEqual([
      expect.objectContaining({
        type: "contribution",
        amountMinor: 50000,
        count: 2,
      }),
    ]);
  });
});
