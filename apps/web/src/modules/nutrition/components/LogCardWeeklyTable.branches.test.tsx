// @vitest-environment jsdom
/**
 * Last validated: 2026-07-10
 * Status: Active
 */
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Meal, NutritionLog } from "@sergeant/nutrition-domain";
import { LogCardWeeklyTable } from "./LogCardWeeklyTable";

const LOG = {
  "2026-07-09": {
    meals: [
      {
        id: "m1",
        time: "08:00",
        name: "Сніданок",
        macros: { kcal: 400, protein_g: 20, fat_g: 10, carbs_g: 45 },
      },
    ],
  },
} as unknown as NutritionLog;

describe("LogCardWeeklyTable", () => {
  it("таблицю видно одразу, дата відкриває свій день", () => {
    const onPickDay = vi.fn();
    render(
      <LogCardWeeklyTable
        log={LOG}
        selectedDate="2026-07-09"
        onPickDay={onPickDay}
      />,
    );
    expect(screen.getByRole("table")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^пн, 6 лип/ }));
    expect(onPickDay).toHaveBeenCalledWith("2026-07-06");
  });

  it("рахує календарний тиждень Пн-Нд обраного дня з людськими датами", () => {
    // 2026-07-09 — четвер: тиждень 06.07 (Пн) … 12.07 (Нд), а не 03.07–09.07.
    render(
      <LogCardWeeklyTable
        log={LOG}
        selectedDate="2026-07-09"
        onPickDay={vi.fn()}
      />,
    );
    const rows = screen.getAllByRole("row").slice(1);
    expect(rows).toHaveLength(7);
    expect(rows[0]!.textContent).toMatch(/^пн, 6 лип/);
    expect(rows[6]!.textContent).toMatch(/^нд, 12 лип/);
    // Сирий ключ «07-06» більше не показується.
    expect(screen.queryByText("07-06")).toBeNull();
  });

  it("порожній день каже «немає записів», а не «0»", () => {
    render(
      <LogCardWeeklyTable
        log={LOG}
        selectedDate="2026-07-09"
        onPickDay={vi.fn()}
      />,
    );
    const rows = screen.getAllByRole("row").slice(1);
    expect(rows[0]!.textContent).toContain("немає записів");
    expect(rows[0]!.textContent).not.toMatch(/\b0\b/);
    // Четвер із записом: числа на місці.
    expect(rows[3]!.textContent).toContain("400");
  });

  it("день, який ще не настав, показує лише дату", () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 6, 9, 12) });
    render(
      <LogCardWeeklyTable
        log={LOG}
        selectedDate="2026-07-09"
        onPickDay={vi.fn()}
      />,
    );
    const rows = screen.getAllByRole("row").slice(1);
    expect(rows[2]!.textContent).toContain("немає записів");
    expect(rows[4]!.textContent).toMatch(/^пт, 10 лип\.?$/);
    vi.useRealTimers();
  });

  it("на межі року відрізняє виміряний нуль від відсутнього значення", () => {
    const meal: Meal = {
      id: "year-end-meal",
      name: "Овочі",
      mealType: "lunch",
      label: "Обід",
      time: "12:30",
      macros: { kcal: 0, protein_g: null, fat_g: 2.6, carbs_g: null },
      source: "manual",
      macroSource: "manual",
      amount_g: null,
      foodId: null,
    };
    const onPickDay = vi.fn();
    const fridayMeal: Meal = {
      ...meal,
      id: "new-year-meal",
      macros: { kcal: null, protein_g: 0, fat_g: null, carbs_g: 0 },
    };
    render(
      <LogCardWeeklyTable
        log={{
          "2026-12-31": { meals: [meal] },
          "2027-01-01": { meals: [fridayMeal] },
        }}
        selectedDate="2027-01-01"
        onPickDay={onPickDay}
      />,
    );
    const rows = screen.getAllByRole("row").slice(1);
    expect(rows).toHaveLength(7);
    expect(rows[0]).toHaveTextContent(/^пн, 28 груд/);
    expect(rows[6]).toHaveTextContent(/^нд, 3 січ/);

    const thursday = within(screen.getByRole("row", { name: /^чт, 31 груд/ }));
    const friday = within(screen.getByRole("row", { name: /^пт, 1 січ/ }));
    const values = (row: typeof thursday) =>
      row
        .getAllByRole("cell")
        .slice(1)
        .map((cell) => cell.textContent);
    expect(values(thursday)).toEqual(["0", "—", "3", "—"]);
    expect(values(friday)).toEqual(["—", "0", "—", "0"]);
    fireEvent.click(thursday.getByRole("button"));
    expect(onPickDay).toHaveBeenCalledExactlyOnceWith("2026-12-31");
  });
});
