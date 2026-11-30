import { describe, expect, it } from "vitest";

import {
  KITCHEN_EQUIPMENT_IDS,
  KITCHEN_EQUIPMENT_LABELS,
  KITCHEN_EQUIPMENT_MISSING_LABELS,
  equipmentSignature,
  isEquipmentMissing,
  normalizeCustomEquipment,
  normalizeKitchenEquipment,
} from "./kitchenEquipment.js";
import { normalizeNutritionPrefs } from "./nutritionPrefs.js";

describe("kitchenEquipment tables", () => {
  it("has 13 ids with labels and ready warning strings", () => {
    expect(KITCHEN_EQUIPMENT_IDS).toHaveLength(13);
    for (const id of KITCHEN_EQUIPMENT_IDS) {
      expect(KITCHEN_EQUIPMENT_LABELS[id]).toBeTruthy();
      expect(KITCHEN_EQUIPMENT_MISSING_LABELS[id]).toMatch(/^Потріб/);
    }
    expect(KITCHEN_EQUIPMENT_MISSING_LABELS.oven).toBe("Потрібна духовка");
    expect(KITCHEN_EQUIPMENT_MISSING_LABELS.blender).toBe("Потрібен блендер");
  });
});

describe("normalizeKitchenEquipment", () => {
  it("drops unknown, non-strings and duplicates", () => {
    expect(
      normalizeKitchenEquipment(["oven", "oven", "x", 5, null, "airfryer"]),
    ).toEqual(["oven", "airfryer"]);
  });
  it("returns [] for non-arrays", () => {
    expect(normalizeKitchenEquipment("oven")).toEqual([]);
    expect(normalizeKitchenEquipment(undefined)).toEqual([]);
  });
});

describe("normalizeCustomEquipment", () => {
  it("trims, strips control/unsafe chars and collapses spaces", () => {
    expect(
      normalizeCustomEquipment(['  Ка"зан\n{x}\t[y]<z>\\  ящик ']),
    ).toEqual(["Казан x yz ящик"]);
  });
  it("cuts to 40 chars", () => {
    const [n] = normalizeCustomEquipment(["а".repeat(60)]);
    expect(n).toHaveLength(40);
  });
  it("drops empty and case-insensitive duplicates", () => {
    expect(normalizeCustomEquipment(["", "  ", "Казан", "казан", 3])).toEqual([
      "Казан",
    ]);
  });
  it("keeps the first 5", () => {
    const r = normalizeCustomEquipment(["a", "b", "c", "d", "e", "f", "g"]);
    expect(r).toEqual(["a", "b", "c", "d", "e"]);
  });
  it("returns [] for non-arrays", () => {
    expect(normalizeCustomEquipment("x")).toEqual([]);
  });
});

describe("isEquipmentMissing", () => {
  it("is false when both lists are empty", () => {
    expect(isEquipmentMissing([], [], { id: "oven" })).toBe(false);
    expect(isEquipmentMissing([], [], { id: "other", label: "Казан" })).toBe(
      false,
    );
  });
  it("is false without equipment", () => {
    expect(isEquipmentMissing(["stove"], [], null)).toBe(false);
  });
  it("list id: missing iff not owned", () => {
    expect(isEquipmentMissing(["stove"], [], { id: "oven" })).toBe(true);
    expect(isEquipmentMissing(["oven"], [], { id: "oven" })).toBe(false);
  });
  it("other: matches custom case/space-insensitively", () => {
    expect(
      isEquipmentMissing([], ["Казан"], { id: "other", label: " казан " }),
    ).toBe(false);
    expect(
      isEquipmentMissing(["oven"], ["Казан"], { id: "other", label: "Тандир" }),
    ).toBe(true);
    expect(isEquipmentMissing(["oven"], [], { id: "other", label: null })).toBe(
      true,
    );
  });
});

describe("equipmentSignature", () => {
  it("is empty when nothing is set", () => {
    expect(equipmentSignature([], [])).toBe("");
  });
  it("is order and case independent", () => {
    expect(equipmentSignature(["oven", "stove"], ["Казан", "Тандир"])).toBe(
      equipmentSignature(["stove", "oven"], ["тандир", "КАЗАН"]),
    );
  });
  it("кома в назві й збіг свого приладу з id не дають колізій", () => {
    expect(equipmentSignature([], ["a,b"])).not.toBe(
      equipmentSignature([], ["a", "b"]),
    );
    expect(equipmentSignature(["oven"], [])).not.toBe(
      equipmentSignature([], ["oven"]),
    );
    expect(equipmentSignature(["oven"], [], "")).not.toBe(
      equipmentSignature(["oven"], ["|"], ""),
    );
  });
  it("changes with the list and with preferred", () => {
    const base = equipmentSignature(["oven"], []);
    expect(equipmentSignature(["oven", "stove"], [])).not.toBe(base);
    expect(equipmentSignature(["oven"], [], "oven")).not.toBe(base);
  });
});

describe("normalizeNutritionPrefs: свій прилад зі списку (правило A)", () => {
  it("переносить «Духовка» з custom у чип, обидва ключі разом", () => {
    const p = normalizeNutritionPrefs({
      kitchenEquipment: ["stove"],
      kitchenEquipmentCustom: ["духовка", "Казан"],
    });
    expect(p.kitchenEquipment).toEqual(["stove", "oven"]);
    expect(p.kitchenEquipmentCustom).toEqual(["Казан"]);
  });
});
