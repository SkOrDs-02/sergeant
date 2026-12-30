// @vitest-environment jsdom
/**
 * Last validated: 2026-11-18
 * Status: Active
 * «Як учора» і «Нещодавні» в аркуші «Додати» (OD-27 Х-3 а).
 */
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Meal } from "@sergeant/nutrition-domain";
import type { QuickChip } from "../hooks/useNutritionQuickChips";
import { AddSheetRepeat } from "./AddSheetRepeat";

function meal(name: string, kcal: number): Meal {
  return {
    id: name,
    name,
    time: "19:00",
    mealType: "dinner",
    label: "Вечеря",
    macros: { kcal, protein_g: 1, fat_g: 1, carbs_g: 1 },
    source: "manual",
    macroSource: "manual",
    amount_g: null,
    foodId: null,
  };
}

function chip(label: string, kcal: number): QuickChip {
  return {
    id: `quickchip:${label}`,
    label,
    grams: 100,
    macros: { kcal, protein_g: 1, fat_g: 1, carbs_g: 1 },
    source: "recent-meal",
    lastUsedAt: "2026-11-17",
  };
}

describe("AddSheetRepeat", () => {
  it.each([0, undefined, -1, Number.NaN])(
    "вага старого запису %s не дублює порцію без ваги й не ховає справжні 100 г",
    (amount_g) => {
      const yesterday = meal("Йогурт", 120);
      // У старих записах поля може не бути.
      Object.assign(yesterday, { amount_g });
      const known = chip("Йогурт", 120);
      render(
        <AddSheetRepeat
          yesterdayMeals={[yesterday]}
          onCopyYesterday={vi.fn()}
          chips={[{ ...known, id: "unknown", grams: null }, known]}
          onQuickAdd={vi.fn()}
          onDone={vi.fn()}
        />,
      );
      expect(screen.getAllByRole("button")).toHaveLength(2);
      expect(screen.getByRole("button", { name: /Як учора/ })).toBeVisible();
      expect(
        screen.getByRole("button", { name: /Додати Йогурт.*100/ }),
      ).toBeVisible();
    },
  );

  it("не повторює тотожну порцію, але залишає іншу", () => {
    const yogurt = chip("Йогурт", 120);
    render(
      <AddSheetRepeat
        yesterdayMeals={[{ ...meal("Йогурт", 120), amount_g: 100 }]}
        onCopyYesterday={vi.fn()}
        chips={[yogurt, { ...yogurt, grams: 110 }]}
        onQuickAdd={vi.fn()}
        onDone={vi.fn()}
      />,
    );
    expect(screen.getAllByRole("button")).toHaveLength(2);
  });
  it("«Як учора» показує страви й суму і копіює одним тапом", () => {
    const onCopyYesterday = vi.fn();
    const onDone = vi.fn();
    render(
      <AddSheetRepeat
        yesterdayMeals={[meal("Омлет", 310), meal("Лосось з овочами", 655.4)]}
        onCopyYesterday={onCopyYesterday}
        chips={[]}
        onQuickAdd={vi.fn()}
        onDone={onDone}
      />,
    );
    const hint = screen.getByText("Омлет, Лосось з овочами · 965 ккал");
    // Один рядок з обрізанням: довгий список страв не штовхає джерела
    // за край аркуша на 390 × 844.
    expect(hint.className).toContain("truncate");
    fireEvent.click(screen.getByRole("button", { name: /Як учора/ }));
    expect(onCopyYesterday).toHaveBeenCalledOnce();
    expect(onDone).toHaveBeenCalledOnce();
  });

  it("не більше трьох чипів «Нещодавні», тап записує і закриває аркуш", () => {
    const onQuickAdd = vi.fn();
    const onDone = vi.fn();
    const chips = [
      chip("Йогурт", 118),
      chip("Гречка", 540),
      chip("Салат", 45),
      chip("Сир", 200),
    ];
    render(
      <AddSheetRepeat
        yesterdayMeals={[]}
        onCopyYesterday={vi.fn()}
        chips={chips}
        onQuickAdd={onQuickAdd}
        onDone={onDone}
      />,
    );
    expect(screen.queryByRole("button", { name: /Як учора/ })).toBeNull();
    expect(screen.getByText("Нещодавні")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Сир/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Гречка/ }));
    expect(onQuickAdd).toHaveBeenCalledWith(chips[1]);
    expect(onDone).toHaveBeenCalledOnce();
  });

  it("немає ні вчорашнього, ні нещодавнього: блоку немає", () => {
    const { container } = render(
      <AddSheetRepeat
        yesterdayMeals={[]}
        onCopyYesterday={vi.fn()}
        chips={[]}
        onQuickAdd={vi.fn()}
        onDone={vi.fn()}
      />,
    );
    expect(container.innerHTML).toBe("");
  });
});
