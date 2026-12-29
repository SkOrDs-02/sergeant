// @vitest-environment jsdom
/**
 * Last validated: 2026-10-08
 * Status: Active
 */
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { addDaysISODate, todayISODate } from "@sergeant/nutrition-domain";
import { CopyMealSheet } from "./CopyMealSheet";

describe("CopyMealSheet", () => {
  it("пропонує завтра з вибраним часом без списання запасу", () => {
    const onCopy = vi.fn();
    render(
      <CopyMealSheet mealType="breakfast" onClose={vi.fn()} onCopy={onCopy} />,
    );
    expect(screen.getByText(/Копія не списує продукти/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Завтра" }));
    fireEvent.change(screen.getByLabelText(/Час копії/), {
      target: { value: "08:25" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Скопіювати" }));
    expect(onCopy).toHaveBeenCalledWith(
      addDaysISODate(todayISODate(), 1),
      "breakfast",
      "08:25",
    );
  });
  it("за замовчуванням: сьогодні і той самий прийом", () => {
    const onCopy = vi.fn();
    render(
      <CopyMealSheet mealType="breakfast" onClose={vi.fn()} onCopy={onCopy} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Скопіювати" }));
    expect(onCopy).toHaveBeenCalledWith(todayISODate(), "breakfast");
  });

  it("віддає обрані дату й інший прийом", () => {
    const onCopy = vi.fn();
    render(
      <CopyMealSheet mealType="breakfast" onClose={vi.fn()} onCopy={onCopy} />,
    );
    fireEvent.change(screen.getByLabelText("Дата копії"), {
      target: { value: "2026-05-09" },
    });
    fireEvent.click(screen.getByRole("radio", { name: /Вечеря/ }));
    fireEvent.click(screen.getByRole("button", { name: "Скопіювати" }));
    expect(onCopy).toHaveBeenCalledWith("2026-05-09", "dinner");
  });

  it("порожня дата блокує копію", () => {
    render(
      <CopyMealSheet mealType="lunch" onClose={vi.fn()} onCopy={vi.fn()} />,
    );
    fireEvent.change(screen.getByLabelText("Дата копії"), {
      target: { value: "" },
    });
    expect(screen.getByRole("button", { name: "Скопіювати" })).toBeDisabled();
  });

  it("копіює прийом після виправлення дати за допустимою межею", () => {
    const onCopy = vi.fn();
    render(
      <CopyMealSheet mealType="lunch" onClose={vi.fn()} onCopy={onCopy} />,
    );
    const date = screen.getByLabelText("Дата копії");
    const submit = screen.getByRole("button", { name: "Скопіювати" });

    fireEvent.change(date, { target: { value: "2100-01-02" } });
    expect(screen.getByText("Дата поза допустимим діапазоном.")).toBeVisible();
    fireEvent.click(submit);
    expect(onCopy).not.toHaveBeenCalled();
    expect(submit).toBeDisabled();

    fireEvent.change(date, { target: { value: "2100-01-01" } });
    expect(
      screen.getByText("Незвична дата, перевір, чи не помилка в році."),
    ).toBeVisible();
    fireEvent.click(submit);
    expect(onCopy).toHaveBeenCalledExactlyOnceWith("2100-01-01", "lunch");
  });
});
