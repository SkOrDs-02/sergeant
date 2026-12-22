// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MealRows, type MealRowsSegment } from "./MealRows";

afterEach(cleanup);

const SEGMENTS: MealRowsSegment[] = [
  { type: "breakfast", label: "Сніданок", kcal: 0, count: 0 },
  { type: "lunch", label: "Обід", kcal: 1790, count: 2, time: "13:00" },
  { type: "dinner", label: "Вечеря", kcal: 0, count: 1 },
  { type: "snack", label: "Перекус", kcal: 0, count: 0 },
];

describe("MealRows", () => {
  it("«Додати» лише в порожніх прийомах", () => {
    render(<MealRows segments={SEGMENTS} onPickMeal={vi.fn()} />);
    expect(screen.getAllByRole("listitem")).toHaveLength(4);
    expect(screen.getAllByText("Додати")).toHaveLength(2);
    expect(screen.getByText("13:00")).toBeInTheDocument();
  });

  it("запис без калорій існує: рядок відкривається, а не пропонує додати", () => {
    render(<MealRows segments={SEGMENTS} onPickMeal={vi.fn()} />);
    expect(
      screen.getByRole("button", {
        name: "Вечеря, 0 ккал. Показати записи вечері",
      }),
    ).toBeInTheDocument();
  });

  it("тап передає тип прийому", () => {
    const onPickMeal = vi.fn();
    render(<MealRows segments={SEGMENTS} onPickMeal={onPickMeal} />);
    fireEvent.click(screen.getByRole("button", { name: /^Обід, 13:00, / }));
    fireEvent.click(
      screen.getByRole("button", { name: /^Сніданок не записаний/ }),
    );
    expect(onPickMeal.mock.calls).toEqual([["lunch"], ["breakfast"]]);
  });
});
