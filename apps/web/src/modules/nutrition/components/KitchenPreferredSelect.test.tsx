// @vitest-environment jsdom
/**
 * Last validated: 2026-11-30
 * Status: Active
 */
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  defaultNutritionPrefs,
  type NutritionPrefs,
} from "@sergeant/nutrition-domain";
import { KitchenPreferredSelect } from "./KitchenPreferredSelect";

const withEq = (patch: Partial<NutritionPrefs>): NutritionPrefs => ({
  ...defaultNutritionPrefs(),
  ...patch,
});

describe("KitchenPreferredSelect", () => {
  it("порожня техніка: нічого не рендерить", () => {
    const { container } = render(
      <KitchenPreferredSelect
        prefs={withEq({})}
        value={null}
        onChange={vi.fn()}
      />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("«Будь-чим» першим, далі прилади зі списку й свої", () => {
    render(
      <KitchenPreferredSelect
        prefs={withEq({
          kitchenEquipment: ["airfryer"],
          kitchenEquipmentCustom: ["Казан"],
        })}
        value={null}
        onChange={vi.fn()}
      />,
    );
    expect(screen.getByText("Сьогодні готую в")).toBeInTheDocument();
    const radios = screen.getAllByRole("radio");
    expect(radios.map((r) => r.textContent)).toEqual([
      "Будь-чим",
      "Аерогриль",
      "Казан",
    ]);
    expect(radios[0]).toHaveAttribute("aria-checked", "true");
  });

  it("вибір передає id або назву, «Будь-чим» знімає вибір", () => {
    const onChange = vi.fn();
    render(
      <KitchenPreferredSelect
        prefs={withEq({
          kitchenEquipment: ["airfryer"],
          kitchenEquipmentCustom: ["Казан"],
        })}
        value="airfryer"
        onChange={onChange}
      />,
    );
    fireEvent.click(screen.getByRole("radio", { name: "Казан" }));
    expect(onChange).toHaveBeenLastCalledWith("Казан");
    fireEvent.click(screen.getByRole("radio", { name: "Будь-чим" }));
    expect(onChange).toHaveBeenLastCalledWith(null);
  });

  it("застарілий вибір (прилад прибрано зі списку) показується як «Будь-чим»", () => {
    render(
      <KitchenPreferredSelect
        prefs={withEq({ kitchenEquipment: ["oven"] })}
        value="airfryer"
        onChange={vi.fn()}
      />,
    );
    expect(screen.getByRole("radio", { name: "Будь-чим" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
  });
});
