// @vitest-environment jsdom
/**
 * Last validated: 2026-06-23
 * Status: Active
 * Unit tests for `ItemEditSheet`.
 */
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useState, type SetStateAction } from "react";

import type { Pantry } from "@sergeant/nutrition-domain";

import { ItemEditSheet, type ItemEditState } from "./ItemEditSheet";

/** Три відомі місця — перемикач місця показується лише коли їх >1. */
const PLACES: Pantry[] = [
  { id: "fridge", name: "Холодильник", items: [], text: "" },
  { id: "freezer", name: "Морозилка", items: [], text: "" },
  { id: "home", name: "Комора", items: [], text: "" },
];

function state(overrides: Partial<ItemEditState> = {}): ItemEditState {
  return {
    open: true,
    idx: 0,
    name: "Молоко",
    qty: "2",
    unit: "л",
    err: "",
    pantryId: "fridge",
    itemId: "",
    ...overrides,
  };
}

describe("ItemEditSheet", () => {
  it("renders the item name and current qty/unit", () => {
    render(
      <ItemEditSheet
        itemEdit={state()}
        setItemEdit={vi.fn()}
        onClose={vi.fn()}
        onSave={vi.fn()}
        onRemove={vi.fn()}
        onFinish={vi.fn(() => null)}
        onHalved={vi.fn()}
        places={PLACES}
      />,
    );
    expect((screen.getByLabelText("Кількість") as HTMLInputElement).value).toBe(
      "2",
    );
    expect((screen.getByLabelText("Одиниця") as HTMLInputElement).value).toBe(
      "л",
    );
  });

  it("«Знайти страву» лише коли є страва й залишок", () => {
    const onFindRecipe = vi.fn();
    const sheet = (qty: string, find?: () => void) => (
      <ItemEditSheet
        itemEdit={state({ qty })}
        setItemEdit={vi.fn()}
        onClose={vi.fn()}
        onSave={vi.fn()}
        onRemove={vi.fn()}
        onFinish={vi.fn(() => null)}
        onHalved={vi.fn()}
        onFindRecipe={find}
        places={PLACES}
      />
    );
    const button = () =>
      screen.queryByRole("button", { name: "Знайти страву" });
    const { rerender } = render(sheet("2"));
    expect(button()).toBeNull();
    rerender(sheet("0", onFindRecipe));
    expect(button()).toBeNull();
    rerender(sheet("2", onFindRecipe));
    fireEvent.click(button()!);
    expect(onFindRecipe).toHaveBeenCalledOnce();
  });

  it("saves the parsed qty + normalized unit", () => {
    const onSave = vi.fn();
    render(
      <ItemEditSheet
        itemEdit={state({ qty: "3,5", unit: "л" })}
        setItemEdit={vi.fn()}
        onClose={vi.fn()}
        onSave={onSave}
        onRemove={vi.fn()}
        onFinish={vi.fn(() => null)}
        onHalved={vi.fn()}
        places={PLACES}
      />,
    );
    fireEvent.click(screen.getByText("Зберегти"));
    // Пʼятий аргумент — місце позиції: воно їде разом зі «Зберегти».
    expect(onSave).toHaveBeenCalledWith(
      0,
      "Молоко",
      3.5,
      expect.any(String),
      "fridge",
    );
  });

  it("flags an invalid quantity", () => {
    const setItemEdit = vi.fn();
    const onSave = vi.fn();
    render(
      <ItemEditSheet
        itemEdit={state({ qty: "abc" })}
        setItemEdit={setItemEdit}
        onClose={vi.fn()}
        onSave={onSave}
        onRemove={vi.fn()}
        onFinish={vi.fn(() => null)}
        onHalved={vi.fn()}
        places={PLACES}
      />,
    );
    fireEvent.click(screen.getByText("Зберегти"));
    expect(onSave).not.toHaveBeenCalled();
    expect(setItemEdit).toHaveBeenCalled();
  });

  it("saves null qty when the field is empty", () => {
    const onSave = vi.fn();
    render(
      <ItemEditSheet
        itemEdit={state({ qty: "", unit: "" })}
        setItemEdit={vi.fn()}
        onClose={vi.fn()}
        onSave={onSave}
        onRemove={vi.fn()}
        onFinish={vi.fn(() => null)}
        onHalved={vi.fn()}
        places={PLACES}
      />,
    );
    fireEvent.click(screen.getByText("Зберегти"));
    expect(onSave).toHaveBeenCalledWith(0, "Молоко", null, null, "fridge");
  });

  it("invokes onClose from the close button", () => {
    const onClose = vi.fn();
    render(
      <ItemEditSheet
        itemEdit={state()}
        setItemEdit={vi.fn()}
        onClose={onClose}
        onSave={vi.fn()}
        onRemove={vi.fn()}
        onFinish={vi.fn(() => null)}
        onHalved={vi.fn()}
        places={PLACES}
      />,
    );
    fireEvent.click(screen.getAllByRole("button", { name: "Закрити" })[0]!);
    expect(onClose).toHaveBeenCalled();
  });

  it("renders an error message when present", () => {
    render(
      <ItemEditSheet
        itemEdit={state({ err: "Некоректна кількість." })}
        setItemEdit={vi.fn()}
        onClose={vi.fn()}
        onSave={vi.fn()}
        onRemove={vi.fn()}
        onFinish={vi.fn(() => null)}
        onHalved={vi.fn()}
        places={PLACES}
      />,
    );
    expect(screen.getByText("Некоректна кількість.")).toBeInTheDocument();
  });

  it("clears the error when qty or unit fields change", () => {
    let current = state({ err: "Некоректна кількість." });
    const setItemEdit = vi.fn((update: SetStateAction<ItemEditState>) => {
      current = typeof update === "function" ? update(current) : update;
    });
    render(
      <ItemEditSheet
        itemEdit={current}
        setItemEdit={setItemEdit}
        onClose={vi.fn()}
        onSave={vi.fn()}
        onRemove={vi.fn()}
        onFinish={vi.fn(() => null)}
        onHalved={vi.fn()}
        places={PLACES}
      />,
    );

    fireEvent.change(screen.getByLabelText("Кількість"), {
      target: { value: "4" },
    });
    expect(current).toMatchObject({ qty: "4", err: "" });

    current = state({ err: "Некоректна кількість." });
    fireEvent.change(screen.getByLabelText("Одиниця"), {
      target: { value: "кг" },
    });
    expect(current).toMatchObject({ unit: "кг", err: "" });
  });

  it("«Прибрати з комори» віддає дію власнику аркуша", () => {
    const onRemove = vi.fn();
    render(
      <ItemEditSheet
        itemEdit={state()}
        setItemEdit={vi.fn()}
        onClose={vi.fn()}
        onSave={vi.fn()}
        onRemove={onRemove}
        onFinish={vi.fn(() => null)}
        onHalved={vi.fn()}
        places={PLACES}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Прибрати з комори" }));
    expect(onRemove).toHaveBeenCalledTimes(1);
  });

  /** Аркуш зі справжнім станом: кнопки міняють поле, яке самі ж читають. */
  function Harness({
    initial,
    ...props
  }: {
    initial?: Partial<ItemEditState>;
  } & Partial<Parameters<typeof ItemEditSheet>[0]>) {
    const [itemEdit, setItemEdit] = useState(() => state(initial));
    return (
      <ItemEditSheet
        onClose={vi.fn()}
        onSave={vi.fn()}
        onRemove={vi.fn()}
        onFinish={vi.fn(() => null)}
        onHalved={vi.fn()}
        places={PLACES}
        {...props}
        itemEdit={itemEdit}
        setItemEdit={setItemEdit}
      />
    );
  }

  it("крок «−» і «+» залежить від одиниці, нижче нуля не йде", () => {
    render(<Harness initial={{ qty: "80", unit: "г" }} />);
    const qty = screen.getByLabelText("Кількість");
    fireEvent.click(
      screen.getByRole("button", { name: "Збільшити кількість" }),
    );
    expect(qty).toHaveValue("130");
    const less = screen.getByRole("button", { name: "Зменшити кількість" });
    for (let i = 0; i < 3; i += 1) fireEvent.click(less);
    expect(qty).toHaveValue("0");
    expect(less).toBeDisabled();
  });

  it("«Лишилась половина» зберігає одним дотиком", () => {
    const onSave = vi.fn();
    const onHalved = vi.fn();
    render(
      <Harness
        initial={{ qty: "0,5", unit: "л" }}
        onSave={onSave}
        onHalved={onHalved}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Лишилась половина" }));
    expect(onSave).toHaveBeenCalledWith(0, "Молоко", 0.25, "л", "fridge");
    expect(onHalved).toHaveBeenCalledWith("0,25 л");
  });

  it("«Закінчилось» прибирає продукт і пропонує покупки", () => {
    const undo = vi.fn();
    const onAddToShopping = vi.fn();
    const onClose = vi.fn();
    render(
      <Harness
        onFinish={() => undo}
        onAddToShopping={onAddToShopping}
        onClose={onClose}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Закінчилось" }));
    expect(screen.getByRole("status")).toHaveTextContent("Прибрано з комори.");
    fireEvent.click(screen.getByRole("button", { name: "Додати в покупки" }));
    expect(onAddToShopping).toHaveBeenCalledWith("Молоко");
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(undo).not.toHaveBeenCalled();
  });

  it("після відмови запису лишає аркуш відкритим і дозволяє повторити", () => {
    const undo = vi.fn();
    const onAddToShopping = vi
      .fn()
      .mockReturnValueOnce(false)
      .mockReturnValueOnce(true);
    const onClose = vi.fn();
    render(
      <Harness
        onFinish={() => undo}
        onAddToShopping={onAddToShopping}
        onClose={onClose}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Закінчилось" }));
    fireEvent.click(screen.getByRole("button", { name: "Додати в покупки" }));

    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Не вдалося додати в покупки. Спробуй ще раз.",
    );
    expect(
      screen.getByRole("button", { name: "Повернути в комору" }),
    ).toBeEnabled();

    fireEvent.click(screen.getByRole("button", { name: "Додати в покупки" }));

    expect(onAddToShopping).toHaveBeenNthCalledWith(1, "Молоко");
    expect(onAddToShopping).toHaveBeenNthCalledWith(2, "Молоко");
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(undo).not.toHaveBeenCalled();
  });

  it("«Повернути в комору» відкочує «Закінчилось»", () => {
    const undo = vi.fn();
    render(<Harness onFinish={() => undo} />);
    fireEvent.click(screen.getByRole("button", { name: "Закінчилось" }));
    // Без списку покупок (хмара ще не підтягнулась) пропозиції немає.
    expect(
      screen.queryByRole("button", { name: "Додати в покупки" }),
    ).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Повернути в комору" }));
    expect(undo).toHaveBeenCalledTimes(1);
  });
});
