// @vitest-environment jsdom
/** Status: Active */
import { fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import {
  addDaysISODate,
  type Meal,
  type NutritionLog,
} from "@sergeant/nutrition-domain";
import { HISTORY_FROM_DAYS, LogCard } from "./LogCard";

const monday = "2026-06-22";
const wednesday = addDaysISODate(monday, 2);
const mealNames = [
  "Гречка",
  "Омлет",
  "Борщ",
  "Сирники",
  "Вівсянка",
  "Картопля",
  "Кабачки",
];

const log: NutritionLog = Object.fromEntries(
  Array.from({ length: HISTORY_FROM_DAYS }, (_, index) => {
    const date = addDaysISODate(monday, index);
    const meal: Meal = {
      id: date,
      name: mealNames[index] ?? "Овочі",
      time: "13:00",
      mealType: "lunch",
      label: "Обід",
      macros: { kcal: 250, protein_g: null, fat_g: null, carbs_g: null },
      source: "manual",
      macroSource: "manual",
      amount_g: null,
      foodId: null,
    };
    return [date, { meals: [meal] }];
  }),
);

function Journal() {
  const [selectedDate, setSelectedDate] = useState(monday);
  return (
    <LogCard
      log={log}
      selectedDate={selectedDate}
      setSelectedDate={setSelectedDate}
    />
  );
}

describe("перехід до дня в журналі харчування", () => {
  it("повертається з таблиці тижня до вибраного дня", () => {
    render(<Journal />);
    fireEvent.click(screen.getByRole("button", { name: "Тиждень" }));
    const week = within(screen.getByRole("table"));
    fireEvent.click(week.getByRole("button", { name: /^ср, /i }));

    expect(screen.queryByRole("table")).toBeNull();
    const day = screen.getByRole("region", {
      name: `Записи за ${wednesday}`,
    });
    expect(within(day).getByRole("button", { name: /^Борщ/ })).toBeVisible();
  });

  it("відкриває день знайденої страви і закриває пошук", async () => {
    render(<Journal />);
    fireEvent.click(screen.getByRole("button", { name: "Шукати в журналі" }));
    const search = screen.getByRole("textbox", { name: "Пошук по журналу" });
    fireEvent.change(search, { target: { value: "борщ" } });
    fireEvent.click(await screen.findByRole("button", { name: /^Борщ/ }));

    expect(search).not.toBeInTheDocument();
    const day = screen.getByRole("region", {
      name: `Записи за ${wednesday}`,
    });
    expect(within(day).getByRole("button", { name: /^Борщ/ })).toBeVisible();
  });
});
