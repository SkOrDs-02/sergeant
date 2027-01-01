// Status: Active
import { fireEvent, render, within } from "@testing-library/react-native";
import { STORAGE_KEYS } from "@sergeant/shared";

import { safeRemoveLS, safeWriteLS } from "@/lib/storage";
import ExpensesCard from "./ExpensesCard";

const collapseKey = "hub_reports_collapsed_v1:spending";

function localNoon(day: number): number {
  return new Date(2027, 0, day, 12).getTime();
}

describe("ExpensesCard", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(localNoon(13));
  });

  afterEach(() => {
    safeRemoveLS(STORAGE_KEYS.FINYK_TX_CACHE);
    safeRemoveLS(STORAGE_KEYS.FINYK_HIDDEN_TXS);
    safeRemoveLS(STORAGE_KEYS.FINYK_TX_CATS);
    safeRemoveLS(collapseKey);
    jest.useRealTimers();
  });

  it.each(["array", "object"] as const)(
    "рахує видимі витрати з кешу формату %s і оновлює графік після зміни періоду",
    (format) => {
      const txs = [
        { id: "seconds", amount: -123450, time: localNoon(11) / 1000 },
        { id: "milliseconds", amount: -5550, time: localNoon(11) },
        { id: "past", amount: -64500, time: localNoon(4) },
        { id: "income", amount: 200000, time: localNoon(11) },
        { id: "hidden", amount: -30000, time: localNoon(11) },
        { id: "transfer", amount: -50000, time: localNoon(11) },
        { id: "outside", amount: -90000, time: localNoon(18) },
        { id: "invalid-amount", amount: "-5000", time: localNoon(11) },
        { id: "invalid-time", amount: -5000, time: "invalid" },
        { amount: -5000, time: localNoon(11) },
        null,
      ];
      safeWriteLS(
        STORAGE_KEYS.FINYK_TX_CACHE,
        format === "array" ? txs : { txs },
      );
      safeWriteLS(STORAGE_KEYS.FINYK_HIDDEN_TXS, ["hidden"]);
      safeWriteLS(STORAGE_KEYS.FINYK_TX_CATS, {
        transfer: "internal_transfer",
      });

      const ui = render(<ExpensesCard period="week" offset={0} />);
      expect(ui.getByText(/^1\s290\s₴$/)).toBeOnTheScreen();
      expect(ui.getByText("+100%")).toBeOnTheScreen();
      expect(ui.queryByLabelText("Графік")).toBeNull();

      fireEvent.press(ui.getByRole("button", { expanded: false }));
      expect(ui.getByText("Минулий: 645 ₴")).toBeOnTheScreen();

      const monday = within(ui.getByLabelText("Графік")).getAllByRole(
        "button",
      )[0]!;
      fireEvent.press(monday);
      expect(ui.getByText(/^11\.01: 1\s290\s₴$/)).toBeOnTheScreen();

      ui.rerender(<ExpensesCard period="week" offset={-1} />);
      expect(ui.getByText("645 ₴")).toBeOnTheScreen();
      expect(ui.getByText("Минулий: 0 ₴")).toBeOnTheScreen();
      expect(ui.queryByText(/^11\.01:/)).toBeNull();

      ui.unmount();
      const reopened = render(<ExpensesCard period="week" offset={-1} />);
      expect(
        reopened.getByRole("button", { expanded: true }),
      ).toBeOnTheScreen();
      expect(reopened.getByText("Минулий: 0 ₴")).toBeOnTheScreen();
    },
  );

  it("показує нульові витрати й порожній графік, якщо кеш має неочікувану форму", () => {
    safeWriteLS(STORAGE_KEYS.FINYK_TX_CACHE, { txs: "invalid" });
    const ui = render(<ExpensesCard period="month" offset={0} />);

    expect(ui.getByText("0 ₴")).toBeOnTheScreen();
    fireEvent.press(ui.getByRole("button", { expanded: false }));
    expect(ui.getByText("Минулий: 0 ₴")).toBeOnTheScreen();
    expect(ui.getByText("Немає даних")).toBeOnTheScreen();
  });
});
