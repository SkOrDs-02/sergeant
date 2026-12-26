// @vitest-environment jsdom
/**
 * `ReceiptPantrySheet`: позиції чека з чекбоксами, збіги зі списком
 * покупок і запис лише після підтвердження.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ToastProvider } from "@shared/hooks/useToast";

const state = vi.hoisted(() => ({
  persistPantries: vi.fn(() => true),
  persistShoppingList: vi.fn((_list: unknown) => true),
  quantity: "",
}));

vi.mock("../lib/nutritionStorage", () => ({
  loadPantries: () => [{ id: "home", name: "Комора", items: [], text: "" }],
  loadActivePantryId: () => "home",
  persistPantries: state.persistPantries,
  appendNutritionPantryEvent: vi.fn(),
}));
vi.mock("../lib/shoppingListStorage", () => ({
  loadShoppingList: () => ({
    categories: [
      {
        name: "Молочне",
        items: [
          {
            id: "s1",
            name: "Молоко",
            quantity: state.quantity,
            note: "",
            checked: false,
          },
        ],
      },
    ],
  }),
  persistShoppingList: state.persistShoppingList,
}));

import { ReceiptPantrySheet } from "./ReceiptPantrySheet";
import { isReceiptPantryApplied } from "../lib/receiptPantry";

const receipt = {
  id: 11,
  store: "Сільпо",
  purchasedAt: "2026-12-03T10:00:00Z",
  items: [
    { id: 1, name: "Молоко Яготинське 2,6% 900г", qty: 1, priceKopiykas: 5000 },
    { id: 2, name: "Пральний порошок Persil", qty: 1, priceKopiykas: 20000 },
  ],
};

function renderSheet(onClose = vi.fn()) {
  render(
    <ToastProvider>
      <ReceiptPantrySheet open onClose={onClose} receipt={receipt} />
    </ToastProvider>,
  );
  return onClose;
}

beforeEach(() => {
  state.persistPantries.mockClear();
  state.persistShoppingList.mockClear();
  state.quantity = "";
  localStorage.clear();
});

describe("ReceiptPantrySheet", () => {
  it("відновлює вибір, після запису двічі показує лише підсумок", () => {
    renderSheet();
    fireEvent.click(screen.getByText(/Молоко Яготинське/));
    cleanup();
    renderSheet();
    expect(screen.getByText("Додати продуктів у комору: 0")).toBeTruthy();
    fireEvent.click(screen.getByText(/Молоко Яготинське/));
    fireEvent.click(screen.getByText("Додати продуктів у комору: 1"));
    for (let i = 0; i < 2; i++) {
      cleanup();
      renderSheet();
      expect(screen.getAllByText("Молоко").length).toBeGreaterThan(0);
      expect(screen.getByText("Викреслено зі списку 1")).toBeTruthy();
      expect(screen.queryByText(/Додати продуктів/)).toBeNull();
    }
    expect(state.persistPantries).toHaveBeenCalledTimes(1);
    expect(state.persistShoppingList).toHaveBeenCalledTimes(1);
  });
  it("показує їстівне з галочкою, збіг списку, і нічого не пише до підтвердження", () => {
    renderSheet();
    expect(screen.getByText(/Молоко Яготинське/)).toBeTruthy();
    expect(screen.getByText("Додати продуктів у комору: 1")).toBeTruthy();
    expect(screen.getByText("Закреслю в списку покупок")).toBeTruthy();
    expect(state.persistPantries).not.toHaveBeenCalled();
  });

  it("підтвердження пише комору, закреслює список і закриває аркуш", () => {
    const onClose = renderSheet();
    fireEvent.click(screen.getByText("Додати продуктів у комору: 1"));
    expect(state.persistPantries).toHaveBeenCalledTimes(1);
    expect(state.persistShoppingList).toHaveBeenCalledTimes(1);
    expect(isReceiptPantryApplied(11)).toBe(true);
    expect(onClose).toHaveBeenCalled();
  });

  it("зняті всі галочки - кнопка неактивна", () => {
    renderSheet();
    fireEvent.click(screen.getByText(/Молоко Яготинське/));
    const cta = screen.getByText("Додати продуктів у комору: 0");
    expect((cta.closest("button") as HTMLButtonElement).disabled).toBe(true);
  });

  it("показує обидві кількості; лишений пункт не закреслюється, а комора поповнюється раз", () => {
    state.quantity = "3 шт";
    renderSheet();
    const box = () => screen.getByRole("checkbox", { name: "Молоко" });
    expect(screen.getByText(/У списку 3 шт, у чеку 1\sшт/)).toBeTruthy();
    expect(box().getAttribute("aria-checked")).toBe("true");
    fireEvent.click(box());
    cleanup();
    renderSheet();
    expect(box().getAttribute("aria-checked")).toBe("false");
    fireEvent.click(screen.getByText("Додати продуктів у комору: 1"));
    expect(state.persistPantries).toHaveBeenCalledTimes(1);
    expect(state.persistShoppingList).not.toHaveBeenCalled();
    cleanup();
    renderSheet();
    expect(screen.getByText("Викреслено зі списку 0")).toBeTruthy();
    expect(state.persistPantries).toHaveBeenCalledTimes(1);
  });

  it("без кількості у списку зайвого підпису немає", () => {
    renderSheet();
    expect(screen.queryByText(/у чеку/)).toBeNull();
  });
});
