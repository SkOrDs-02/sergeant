// @vitest-environment jsdom
import type { PantryItem } from "@sergeant/nutrition-domain";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { SavedRecipe } from "../lib/recipeBook";
import { PantryRecipesSheet } from "./PantryRecipesSheet";

const recipe = (title: string, ingredients: string[]) =>
  ({ id: title, title, ingredients, steps: ["Змішай."] }) as SavedRecipe;
const item = (name: string, qty: number, unit: string) =>
  ({ name, qty, unit, notes: null }) as PantryItem;

const recipes = [
  recipe("Сирники", ["Сир кисломолочний, 200 г", "Яйця, 1 шт"]),
  recipe("Омлет", ["Яйця, 2 шт", "Сир твердий, 50 г"]),
  recipe("Яблука із сиром", ["Сир кисломолочний, 150 г", "Яблука, 2 шт"]),
  recipe("Без складу", []),
];
const pantry = [
  item("Сир кисломолочний", 180, "г"),
  item("Яблука", 3, "шт"),
  item("Мед", 40, "г"),
];

function open(product = "Сир кисломолочний") {
  const onClose = vi.fn();
  render(
    <PantryRecipesSheet
      product={product}
      recipes={recipes}
      pantryItems={pantry}
      onClose={onClose}
    />,
  );
}
const titles = () =>
  screen
    .getAllByRole("button", { expanded: false })
    .map((b) => (b.textContent ?? "").replaceAll("\u00a0", " "));

describe("PantryRecipesSheet", () => {
  it("страви з продуктом: спершу ті, на які все є, далі чого бракує", () => {
    open();
    expect(titles()).toEqual([
      "Яблука із сиромУсе є",
      "СирникиБракує: Сир кисломолочний 20 г, Яйця 1 шт",
    ]);
  });

  it("продукт можна змінити або зняти; без страв його у виборі немає", () => {
    open();
    const select = screen.getByLabelText("Продукт");
    expect([...select.querySelectorAll("option")].map((o) => o.text)).toEqual([
      "Усі",
      "Сир кисломолочний",
      "Яблука",
    ]);
    fireEvent.change(select, { target: { value: "" } });
    expect(titles().join()).toContain("Омлет");
    expect(titles().join()).not.toContain("Без складу");
    fireEvent.change(select, { target: { value: "Яблука" } });
    expect(titles()).toHaveLength(1);
  });

  it("«Лише з наявного» ховає страви, на які бракує", () => {
    open();
    fireEvent.click(screen.getByRole("switch", { name: "Лише з наявного" }));
    expect(titles()).toEqual(["Яблука із сиромУсе є"]);
  });

  it("нічого не вистачає: пояснює, як побачити решту", () => {
    render(
      <PantryRecipesSheet
        product="Яйця"
        recipes={recipes.slice(0, 2)}
        pantryItems={[item("Яйця", 1, "шт")]}
        onClose={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("switch", { name: "Лише з наявного" }));
    expect(screen.getByRole("status")).toHaveTextContent(
      "На жодну страву не вистачає продуктів",
    );
  });

  it("рядок розкриває склад і кроки", () => {
    open();
    fireEvent.click(screen.getByRole("button", { name: /Сирники/ }));
    expect(screen.getByText("Сир кисломолочний, 200 г")).toBeVisible();
  });
});
