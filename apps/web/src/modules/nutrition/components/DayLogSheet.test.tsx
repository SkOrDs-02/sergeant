// @vitest-environment jsdom
/**
 * Last validated: 2026-12-22
 * Status: Active
 */
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Meal } from "@sergeant/nutrition-domain";
import { DayLogSheet } from "./DayLogSheet";

vi.mock("../lib/mealPhotoStorage", () => ({
  getMealThumbnailBlob: () => Promise.resolve(null),
}));

const DATE = "2026-07-09";

function meal(overrides: Partial<Meal>): Meal {
  return {
    id: "m1",
    name: "Борщ",
    mealType: "lunch",
    time: "13:20",
    macros: { kcal: 400, protein_g: 20, fat_g: 10, carbs_g: 50 },
    ...overrides,
  } as Meal;
}

function setup(lunch: Meal[]) {
  const props = {
    onAddMeal: vi.fn(),
    onOpenMealType: vi.fn(),
    onRemoveMeal: vi.fn(),
    onEditMeal: vi.fn(),
  };
  render(
    <DayLogSheet
      meals={lunch}
      groups={{ lunch }}
      selectedDate={DATE}
      {...props}
    />,
  );
  return props;
}

const text = () =>
  screen
    .getByRole("region", { name: `Записи за ${DATE}` })
    .textContent!.replace(/\s/g, " ");

afterEach(() => vi.clearAllMocks());

describe("DayLogSheet", () => {
  it("підсумок дня складає калорії й БЖВ", () => {
    setup([
      meal({}),
      meal({
        id: "m2",
        name: "Хліб",
        macros: { kcal: 800, protein_g: 2, fat_g: 1, carbs_g: 15 },
      }),
    ]);
    expect(text()).toContain("1 200 ккал");
    expect(text()).toContain("Білки 22 г · Жири 11 г · Вуглеводи 65 г");
    expect(text()).not.toContain("оцінка з фото");
  });

  it("частку фото-оцінки видно навіть малу, а не «0%»", () => {
    setup([
      meal({ macros: { kcal: 1000, protein_g: 1, fat_g: 1, carbs_g: 1 } }),
      meal({
        id: "m2",
        name: "Чай",
        macroSource: "photoAI",
        macros: { kcal: 2, protein_g: 0, fat_g: 0, carbs_g: 0 },
      }),
    ]);
    expect(text()).toContain("З них 1% – оцінка з фото");
  });

  it("невідому калорійність не видає за нуль", () => {
    setup([
      meal({
        macros: { kcal: null, protein_g: null, fat_g: null, carbs_g: null },
      }),
    ]);
    expect(text()).not.toMatch(/\d+ ккал/);
  });

  it("порожній прийом додає свій тип, заповнений відкривається", () => {
    const p = setup([meal({})]);
    fireEvent.click(screen.getByRole("button", { name: "Додати: Вечеря" }));
    expect(p.onAddMeal).toHaveBeenCalledWith("dinner");
    expect(screen.queryByRole("button", { name: "Додати: Обід" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Обід/ }));
    expect(p.onOpenMealType).toHaveBeenCalledWith("lunch");
  });

  it("спільний час стоїть у заголовку, різний у рядках страв", () => {
    setup([meal({}), meal({ id: "m2", name: "Чай", time: "14:00" })]);
    expect(
      screen.getByRole("button", { name: /^Обід/ }).textContent,
    ).not.toMatch(/\d\d:\d\d/);
    expect(screen.getByRole("button", { name: /^Борщ/ })).toHaveTextContent(
      "13:20",
    );
    expect(screen.getByRole("button", { name: /^Чай/ })).toHaveTextContent(
      "14:00",
    );
  });

  it("без обробника видалення не пропонує цю дію", () => {
    const lunch = [meal({})];
    render(
      <DayLogSheet
        meals={lunch}
        groups={{ lunch }}
        selectedDate={DATE}
        onAddMeal={vi.fn()}
        onOpenMealType={vi.fn()}
        onEditMeal={vi.fn()}
      />,
    );
    expect(screen.getByText("Борщ")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Видалити/ })).toBeNull();
  });

  it("рядок веде в редагування, хрестика в рядку немає", () => {
    const m = meal({});
    const p = setup([m]);
    fireEvent.click(screen.getByRole("button", { name: /^Борщ/ }));
    expect(p.onEditMeal).toHaveBeenCalledWith(DATE, m);
    expect(screen.queryByRole("button", { name: "Видалити Борщ" })).toBeNull();
  });
});
