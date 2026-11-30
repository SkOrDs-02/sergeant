import { describe, expect, it } from "vitest";

import { mergeNutritionPrefsJson } from "./nutritionPrefsMerge.js";

describe("mergeNutritionPrefsJson", () => {
  const local = JSON.stringify({
    recipePantryMode: "only",
    kitchenEquipmentCustom: ["Мангал"],
    dailyTargetKcal: 2000,
  });

  it("вхідні ключі перекривають, локальні відсутні у вхідному лишаються", () => {
    const out = mergeNutritionPrefsJson(
      local,
      JSON.stringify({
        recipePantryMode: "only",
        kitchenEquipmentCustom: ["Тандир"],
      }),
    );
    expect(JSON.parse(out as string)).toEqual({
      recipePantryMode: "only",
      kitchenEquipmentCustom: ["Тандир"],
      dailyTargetKcal: 2000,
    });
  });

  it("порожній масив вхідного перекриває непорожній локальний", () => {
    const out = mergeNutritionPrefsJson(local, { kitchenEquipmentCustom: [] });
    expect(JSON.parse(out as string).kitchenEquipmentCustom).toEqual([]);
  });

  it("приймає вхідне значення обʼєктом", () => {
    const out = mergeNutritionPrefsJson(local, { recipePantryMode: "free" });
    expect(JSON.parse(out as string)).toMatchObject({
      recipePantryMode: "free",
      dailyTargetKcal: 2000,
    });
  });

  it("не-обʼєкт: вхідне як є", () => {
    expect(mergeNutritionPrefsJson(local, "not json")).toBe("not json");
    expect(mergeNutritionPrefsJson(local, "[1]")).toBe("[1]");
    expect(mergeNutritionPrefsJson("garbage", '{"a":1}')).toBe('{"a":1}');
  });
});
