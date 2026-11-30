// @vitest-environment jsdom
/**
 * Last validated: 2026-11-30
 * Status: Active
 */
import { useEffect, useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  defaultNutritionPrefs,
  type NutritionPrefs,
} from "@sergeant/nutrition-domain";
import { KitchenEquipmentSelect } from "./KitchenEquipmentSelect";

let latest: NutritionPrefs = defaultNutritionPrefs();

function Harness({ initial }: { initial?: Partial<NutritionPrefs> }) {
  const [prefs, setPrefs] = useState<NutritionPrefs>({
    ...defaultNutritionPrefs(),
    ...initial,
  });
  useEffect(() => {
    latest = prefs;
  });
  return <KitchenEquipmentSelect prefs={prefs} setPrefs={setPrefs} />;
}

const open = () =>
  fireEvent.click(screen.getByRole("button", { name: /^Моя техніка/ }));

describe("KitchenEquipmentSelect", () => {
  it("згорнутий за замовчуванням: підсумок «не вказано», чипів немає", () => {
    render(<Harness />);
    const toggle = screen.getByRole("button", {
      name: "Моя техніка: не вказано",
    });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("button", { name: "Плита" })).toBeNull();
  });

  it("підсумок згорнутого блоку рахує і зі списку, і свої", () => {
    render(
      <Harness
        initial={{
          kitchenEquipment: ["oven", "airfryer"],
          kitchenEquipmentCustom: ["Казан"],
        }}
      />,
    );
    expect(
      screen.getByRole("button", { name: "Моя техніка: 3" }),
    ).toBeInTheDocument();
  });

  it("розгортання показує 13 чипів з aria-pressed=false", () => {
    render(<Harness />);
    open();
    expect(screen.getByRole("button", { expanded: true })).toBeTruthy();
    const chips = screen
      .getAllByRole("button")
      .filter((b) => b.hasAttribute("aria-pressed"));
    expect(chips).toHaveLength(13);
    expect(chips.every((c) => c.getAttribute("aria-pressed") === "false")).toBe(
      true,
    );
  });

  it("перемикання чипа пише prefs і повертається назад", () => {
    render(<Harness />);
    open();
    const chip = screen.getByRole("button", { name: "Аерогриль" });
    fireEvent.click(chip);
    expect(latest.kitchenEquipment).toEqual(["airfryer"]);
    expect(chip).toHaveAttribute("aria-pressed", "true");
    expect(
      screen.getByRole("button", { name: "Моя техніка: 1" }),
    ).toBeInTheDocument();
    fireEvent.click(chip);
    expect(latest.kitchenEquipment).toEqual([]);
    expect(chip).toHaveAttribute("aria-pressed", "false");
  });

  it("свій прилад: додається кнопкою й Enter, нормалізується, дубль ігнорується", () => {
    render(<Harness />);
    open();
    const input = screen.getByRole("textbox", { name: "Назва свого приладу" });
    fireEvent.change(input, { target: { value: "  Казан  " } });
    fireEvent.click(screen.getByRole("button", { name: "Додати" }));
    expect(latest.kitchenEquipmentCustom).toEqual(["Казан"]);
    expect(input).toHaveValue("");
    fireEvent.change(input, { target: { value: "казан" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(latest.kitchenEquipmentCustom).toEqual(["Казан"]);
    fireEvent.change(input, { target: { value: "Тандир" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(latest.kitchenEquipmentCustom).toEqual(["Казан", "Тандир"]);
  });

  it("порожній ввід не додається: кнопка вимкнена", () => {
    render(<Harness />);
    open();
    expect(screen.getByRole("button", { name: "Додати" })).toBeDisabled();
  });

  it("шостий свій прилад не додається, з'являється повідомлення", () => {
    render(
      <Harness
        initial={{ kitchenEquipmentCustom: ["А", "Б", "В", "Г", "Д"] }}
      />,
    );
    open();
    const input = screen.getByRole("textbox", { name: "Назва свого приладу" });
    fireEvent.change(input, { target: { value: "Е" } });
    fireEvent.click(screen.getByRole("button", { name: "Додати" }));
    expect(latest.kitchenEquipmentCustom).toEqual(["А", "Б", "В", "Г", "Д"]);
    expect(
      screen.getByText("Можна додати до 5 своїх приладів."),
    ).toBeInTheDocument();
  });

  it("свій прилад видаляється чипом, повідомлення про ліміт зникає", () => {
    render(
      <Harness
        initial={{ kitchenEquipmentCustom: ["А", "Б", "В", "Г", "Д"] }}
      />,
    );
    open();
    fireEvent.change(
      screen.getByRole("textbox", { name: "Назва свого приладу" }),
      { target: { value: "Е" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Додати" }));
    fireEvent.click(screen.getByRole("button", { name: "Видалити прилад В" }));
    expect(latest.kitchenEquipmentCustom).toEqual(["А", "Б", "Г", "Д"]);
    expect(screen.queryByText("Можна додати до 5 своїх приладів.")).toBeNull();
  });

  it("свій «Духовка» вмикає чип, а не стає своїм приладом; поле чиститься", () => {
    render(<Harness />);
    open();
    const input = screen.getByRole("textbox", { name: "Назва свого приладу" });
    fireEvent.change(input, { target: { value: "духовка" } });
    fireEvent.click(screen.getByRole("button", { name: "Додати" }));
    expect(latest.kitchenEquipment).toEqual(["oven"]);
    expect(latest.kitchenEquipmentCustom).toEqual([]);
    expect(input).toHaveValue("");
    expect(screen.getByRole("button", { name: "Духовка" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("при 5 своїх дубль не показує повідомлення про ліміт", () => {
    render(
      <Harness
        initial={{ kitchenEquipmentCustom: ["А", "Б", "В", "Г", "Д"] }}
      />,
    );
    open();
    const input = screen.getByRole("textbox", { name: "Назва свого приладу" });
    fireEvent.change(input, { target: { value: "а" } });
    fireEvent.click(screen.getByRole("button", { name: "Додати" }));
    expect(screen.queryByText("Можна додати до 5 своїх приладів.")).toBeNull();
    expect(latest.kitchenEquipmentCustom).toEqual(["А", "Б", "В", "Г", "Д"]);
  });

  it("a11y: кнопка видалення без aria-pressed; фокус після видалення на сусідові", () => {
    render(<Harness initial={{ kitchenEquipmentCustom: ["А", "Б", "В"] }} />);
    open();
    const del = screen.getByRole("button", { name: "Видалити прилад Б" });
    expect(del).not.toHaveAttribute("aria-pressed");
    fireEvent.click(del);
    expect(screen.getByRole("button", { name: "Видалити прилад В" })).toBe(
      document.activeElement,
    );
    fireEvent.click(screen.getByRole("button", { name: "Видалити прилад В" }));
    expect(screen.getByRole("button", { name: "Видалити прилад А" })).toBe(
      document.activeElement,
    );
    fireEvent.click(screen.getByRole("button", { name: "Видалити прилад А" }));
    expect(screen.getByRole("textbox", { name: "Назва свого приладу" })).toBe(
      document.activeElement,
    );
  });

  it("a11y: aria-controls лише коли панель у DOM", () => {
    render(<Harness />);
    const toggle = screen.getByRole("button", { name: /^Моя техніка/ });
    expect(toggle).not.toHaveAttribute("aria-controls");
    fireEvent.click(toggle);
    const id = toggle.getAttribute("aria-controls");
    expect(id).toBeTruthy();
    expect(document.getElementById(id!)).not.toBeNull();
  });
});
