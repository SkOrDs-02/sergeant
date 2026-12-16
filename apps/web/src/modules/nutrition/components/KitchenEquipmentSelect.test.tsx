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
import { equipmentRequest } from "../lib/equipmentRequest";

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
  fireEvent.click(screen.getByRole("button", { name: /^Кухонна техніка/ }));

describe("KitchenEquipmentSelect", () => {
  it("згорнутий за замовчуванням: підсумок «не вказано», чипів немає", () => {
    render(<Harness />);
    const toggle = screen.getByRole("button", {
      name: "Кухонна техніка: не вказано",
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
      screen.getByRole("button", { name: "Кухонна техніка: 3" }),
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
    expect(latest.kitchenEquipment).toEqual(["stove", "airfryer"]);
    expect(chip).toHaveAttribute("aria-pressed", "true");
    expect(
      screen.getByRole("button", { name: "Кухонна техніка: 2" }),
    ).toBeInTheDocument();
    fireEvent.click(chip);
    expect(latest.kitchenEquipment).toEqual(["stove"]);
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

  it("дубль за equipmentNameKey («Тандир.», «тандир!») нічого не додає", () => {
    render(<Harness />);
    open();
    const input = screen.getByRole("textbox", { name: "Назва свого приладу" });
    for (const v of ["Тандир", "Тандир.", "тандир!"]) {
      fireEvent.change(input, { target: { value: v } });
      fireEvent.keyDown(input, { key: "Enter" });
    }
    expect(latest.kitchenEquipmentCustom).toEqual(["Тандир"]);
  });

  it("будь-який запис техніки пише обидва ключі парою (toggle, видалення)", () => {
    // Рядок без ключів техніки (старший за фічу).
    render(<Harness initial={{}} />);
    open();
    fireEvent.click(screen.getByRole("button", { name: "Аерогриль" }));
    expect(latest.kitchenEquipment).toEqual(["stove", "airfryer"]);
    expect(latest.kitchenEquipmentCustom).toEqual([]);
    const input = screen.getByRole("textbox", { name: "Назва свого приладу" });
    fireEvent.change(input, { target: { value: "Казан" } });
    fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.click(
      screen.getByRole("button", { name: "Видалити прилад Казан" }),
    );
    expect(latest.kitchenEquipment).toEqual(["stove", "airfryer"]);
    expect(latest.kitchenEquipmentCustom).toEqual([]);
  });

  it("порожній ввід не додається: кнопка вимкнена", () => {
    render(<Harness />);
    open();
    expect(screen.getByRole("button", { name: "Додати" })).toBeDisabled();
  });

  it("невідомий id лишається в збереженому списку: тап по чипу «Гриль»", () => {
    render(<Harness initial={{ kitchenEquipment: ["oven", "wok"] }} />);
    open();
    fireEvent.click(screen.getByRole("button", { name: "Гриль" }));
    expect(latest.kitchenEquipment).toEqual(["oven", "wok", "grill"]);
    // Запит до сервера бачить лише відомі.
    expect(equipmentRequest(latest)).toEqual({
      owned: ["oven", "grill"],
      custom: [],
    });
    fireEvent.click(screen.getByRole("button", { name: "Гриль" }));
    expect(latest.kitchenEquipment).toEqual(["oven", "wok"]);
  });

  it("невідомий id лишається при додаванні й видаленні свого приладу", () => {
    render(<Harness initial={{ kitchenEquipment: ["oven", "wok"] }} />);
    open();
    const input = screen.getByRole("textbox", { name: /прилад/i });
    fireEvent.change(input, { target: { value: "Казан" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(latest.kitchenEquipment).toEqual(["oven", "wok"]);
    fireEvent.click(screen.getByRole("button", { name: /Казан/ }));
    expect(latest.kitchenEquipment).toEqual(["oven", "wok"]);
  });

  it("два швидкі додавання до перемальовки: ліміт за свіжими даними", () => {
    render(
      <Harness
        initial={{
          kitchenEquipment: ["stove"],
          kitchenEquipmentCustom: ["A", "B", "C", "D"],
        }}
      />,
    );
    open();
    const input = screen.getByRole("textbox", { name: /прилад/i });
    fireEvent.change(input, { target: { value: "E" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(latest.kitchenEquipmentCustom).toHaveLength(5);
    fireEvent.change(input, { target: { value: "F" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(latest.kitchenEquipmentCustom).toHaveLength(5);
    expect(screen.getByRole("status").textContent).not.toBe("");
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
    expect(latest.kitchenEquipment).toEqual(["stove", "oven"]);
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
    const toggle = screen.getByRole("button", { name: /^Кухонна техніка/ });
    expect(toggle).not.toHaveAttribute("aria-controls");
    fireEvent.click(toggle);
    const id = toggle.getAttribute("aria-controls");
    expect(id).toBeTruthy();
    expect(document.getElementById(id!)).not.toBeNull();
  });

  it("перший вибір «Аерогриль» вмикає й плиту, з поясненням", () => {
    render(<Harness />);
    open();
    fireEvent.click(screen.getByRole("button", { name: "Аерогриль" }));
    expect(latest.kitchenEquipment).toEqual(["stove", "airfryer"]);
    expect(screen.getByRole("button", { name: "Плита" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(
      screen.getByText("Плиту додав теж. Зніми, якщо її немає."),
    ).toHaveAttribute("aria-live", "polite");
  });

  it("плита знята вручну лишається знятою після наступного вибору", () => {
    render(<Harness />);
    open();
    fireEvent.click(screen.getByRole("button", { name: "Аерогриль" }));
    fireEvent.click(screen.getByRole("button", { name: "Плита" }));
    expect(latest.kitchenEquipment).toEqual(["airfryer"]);
    fireEvent.click(screen.getByRole("button", { name: "Мікрохвильовка" }));
    expect(latest.kitchenEquipment).toEqual(["airfryer", "microwave"]);
  });

  it("перший вибір «Плита» нічого не додає й без пояснення", () => {
    render(<Harness />);
    open();
    fireEvent.click(screen.getByRole("button", { name: "Плита" }));
    expect(latest.kitchenEquipment).toEqual(["stove"]);
    expect(screen.queryByText(/Плиту додав теж/)).toBeNull();
  });

  it("перший свій прилад теж додає плиту", () => {
    render(<Harness />);
    open();
    fireEvent.change(
      screen.getByRole("textbox", { name: "Назва свого приладу" }),
      { target: { value: "Казан" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "Додати" }));
    expect(latest.kitchenEquipment).toEqual(["stove"]);
    expect(latest.kitchenEquipmentCustom).toEqual(["Казан"]);
    expect(screen.getByText(/Плиту додав теж/)).toBeInTheDocument();
  });

  it("пояснення зникає при наступній зміні й при згортанні", () => {
    render(<Harness />);
    open();
    fireEvent.click(screen.getByRole("button", { name: "Аерогриль" }));
    expect(screen.getByText(/Плиту додав теж/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Мікрохвильовка" }));
    expect(screen.queryByText(/Плиту додав теж/)).toBeNull();
    // знову порожньо -> перший вибір -> пояснення; згортання його гасить
    fireEvent.click(screen.getByRole("button", { name: "Мікрохвильовка" }));
    fireEvent.click(screen.getByRole("button", { name: "Аерогриль" }));
    fireEvent.click(screen.getByRole("button", { name: "Плита" }));
    fireEvent.click(screen.getByRole("button", { name: "Блендер" }));
    expect(screen.getByText(/Плиту додав теж/)).toBeInTheDocument();
    open();
    open();
    expect(screen.queryByText(/Плиту додав теж/)).toBeNull();
  });

  it("зняли все й почали знову: плита додається знову", () => {
    render(<Harness />);
    open();
    fireEvent.click(screen.getByRole("button", { name: "Аерогриль" }));
    fireEvent.click(screen.getByRole("button", { name: "Аерогриль" }));
    fireEvent.click(screen.getByRole("button", { name: "Плита" }));
    expect(latest.kitchenEquipment).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Блендер" }));
    expect(latest.kitchenEquipment).toEqual(["stove", "blender"]);
  });
});
