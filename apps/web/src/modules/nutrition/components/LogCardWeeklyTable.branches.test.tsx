// @vitest-environment jsdom
/**
 * Last validated: 2026-07-10
 * Status: Active
 */
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { NutritionLog } from "@sergeant/nutrition-domain";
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
});
