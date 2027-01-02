// @vitest-environment jsdom
/** Status: Active. */
import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ToastContainer } from "@shared/components/ui/Toast";
import { ToastProvider } from "@shared/hooks/useToast";
import type { ManualAsset } from "../hooks/useStorage";
import { SavingsAssetDetails } from "./SavingsAssetDetails";

const today = "2026-12-20";
const deposit = {
  id: "savings-1",
  name: "Депозит",
  kind: "deposit",
  amount: 100,
  currency: "USD",
  deposit: {
    ratePct: 6,
    startDate: "2026-09-01",
    endDate: "2026-12-01",
    capitalization: "payout",
    taxPct: 0,
  },
  events: [
    {
      id: "initial-contribution",
      type: "contribution",
      date: "2026-09-01",
      amountMinor: 10_000,
    },
  ],
} satisfies ManualAsset;

function openDetails(initial: ManualAsset) {
  function Harness() {
    const [asset, setAsset] = useState(initial);
    return (
      <>
        <SavingsAssetDetails
          asset={asset}
          today={today}
          showBalance
          onChange={setAsset}
        />
        <ToastContainer />
        <pre data-testid="saved-asset">{JSON.stringify(asset)}</pre>
      </>
    );
  }

  render(
    <ToastProvider>
      <Harness />
    </ToastProvider>,
  );
}

function savedAsset(): ManualAsset {
  return JSON.parse(
    screen.getByTestId("saved-asset").textContent ?? "{}",
  ) as ManualAsset;
}

describe("дії з ощадним активом", () => {
  it.each(["2026-12-03", null])(
    "відкат повторного відкриття повертає дату закриття %s і зберігає новий курс",
    (closedAt) => {
      openDetails({ ...deposit, status: "closed", closedAt });

      fireEvent.click(
        screen.getByRole("button", { name: "Відкрити знову «Депозит»" }),
      );
      expect(savedAsset()).toMatchObject({ status: "active", closedAt: null });

      fireEvent.change(screen.getByRole("textbox", { name: "Курс, ₴" }), {
        target: { value: "42,15" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Оновити курс" }));
      fireEvent.click(screen.getByRole("button", { name: "Повернути" }));

      expect(savedAsset()).toMatchObject({
        status: "closed",
        closedAt,
        fxRate: { uahPerUnit: 42.15, asOf: today },
        events: deposit.events,
      });
    },
  );

  it("закриває депозит після строку й відновлює його разом з історією", () => {
    openDetails(deposit);
    fireEvent.click(
      screen.getByRole("button", { name: "Закрити актив «Депозит»" }),
    );
    expect(savedAsset()).toMatchObject({
      status: "closed",
      closedAt: today,
      events: deposit.events,
    });
    fireEvent.click(screen.getByRole("button", { name: "Повернути" }));
    expect(savedAsset()).toMatchObject({
      status: "active",
      closedAt: null,
      events: deposit.events,
    });
  });

  it("записує повернення ОВДП лише з цілою кількістю в межах наявних", () => {
    const purchase = {
      id: "ovdp-buy",
      type: "contribution",
      date: "2026-09-01",
      amountMinor: 200_000,
      count: 2,
    };
    openDetails({
      id: "ovdp",
      name: "ОВДП",
      kind: "ovdp",
      amount: 2000,
      currency: "UAH",
      ovdp: {
        nominalMinor: 100_000,
        couponRatePct: 10,
        couponsPerYear: 2,
        maturityDate: "2027-09-01",
        taxPct: 0,
      },
      events: [purchase],
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Історія активу «ОВДП»" }),
    );
    fireEvent.click(screen.getByRole("radio", { name: "Повернення" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Сума" }), {
      target: { value: "1000" },
    });

    const count = screen.getByRole("textbox", { name: /кількість|облігацій/i });
    const save = screen.getByRole("button", { name: "Записати" });
    expect(save).toBeDisabled();
    for (const value of ["0", "1.5", "3"]) {
      fireEvent.change(count, { target: { value } });
      expect(save).toBeDisabled();
    }

    fireEvent.change(count, { target: { value: "1" } });
    expect(save).toBeEnabled();
    fireEvent.click(save);
    expect(savedAsset()["events"]).toEqual([
      purchase,
      expect.objectContaining({
        type: "withdrawal",
        date: today,
        amountMinor: 100_000,
        count: 1,
      }),
    ]);
    expect(save).toBeDisabled();
  });

  it("відновлює видалену подію та зберігає дохід, записаний до натискання «Повернути»", () => {
    openDetails(deposit);
    fireEvent.click(
      screen.getByRole("button", { name: "Історія активу «Депозит»" }),
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: "Видалити подію «Внесок» від 01.09.2026",
      }),
    );
    expect(savedAsset()["events"]).toEqual([]);
    expect(screen.getByText("Подій ще немає")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("radio", { name: "Дохід" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Сума" }), {
      target: { value: "15" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Записати" }));
    fireEvent.click(screen.getByRole("button", { name: "Повернути" }));

    expect(savedAsset()["events"]).toHaveLength(2);
    expect(savedAsset()["events"]).toEqual(
      expect.arrayContaining([
        deposit.events[0],
        expect.objectContaining({ type: "income", amountMinor: 1500 }),
      ]),
    );
  });
});
