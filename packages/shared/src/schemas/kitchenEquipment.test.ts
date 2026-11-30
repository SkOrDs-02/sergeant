import { describe, expect, it } from "vitest";

import {
  DayPlanSchema,
  KITCHEN_EQUIPMENT_IDS,
  KitchenEquipmentIdSchema,
  RecommendRecipesSchema,
  WeekPlanSchema,
} from "./api";

describe("KitchenEquipmentIdSchema", () => {
  it("has 13 ids and rejects unknown", () => {
    expect(KITCHEN_EQUIPMENT_IDS).toHaveLength(13);
    expect(KitchenEquipmentIdSchema.safeParse("oven").success).toBe(true);
    expect(KitchenEquipmentIdSchema.safeParse("kettle").success).toBe(false);
  });
});

describe("equipment in request schemas", () => {
  const equipment = { owned: ["oven", "airfryer"], custom: ["Казан"] };

  it("recommend-recipes: accepts equipment with preferred, and without", () => {
    const withEq = RecommendRecipesSchema.parse({
      preferences: { equipment: { ...equipment, preferred: "airfryer" } },
    });
    expect(withEq.preferences?.equipment?.preferred).toBe("airfryer");
    expect(RecommendRecipesSchema.safeParse({ preferences: {} }).success).toBe(
      true,
    );
  });

  it("day-plan and week-plan accept equipment and drop preferred", () => {
    const day = DayPlanSchema.parse({
      equipment: { ...equipment, preferred: "x" },
    });
    expect(day.equipment).toEqual(equipment);
    const week = WeekPlanSchema.parse({ equipment });
    expect(week.equipment).toEqual(equipment);
    expect(DayPlanSchema.parse({}).equipment).toBeUndefined();
  });

  it("rejects bad shapes", () => {
    const bad = [
      { owned: ["kettle"], custom: [] },
      { owned: ["oven", "oven"], custom: [] },
      { owned: [], custom: ["a", "b", "c", "d", "e", "f"] },
      { owned: [], custom: ["я".repeat(41)] },
    ];
    for (const eq of bad) {
      expect(DayPlanSchema.safeParse({ equipment: eq }).success).toBe(false);
      expect(WeekPlanSchema.safeParse({ equipment: eq }).success).toBe(false);
      expect(
        RecommendRecipesSchema.safeParse({ preferences: { equipment: eq } })
          .success,
      ).toBe(false);
    }
    expect(
      RecommendRecipesSchema.safeParse({
        preferences: {
          equipment: { owned: [], custom: [], preferred: "я".repeat(41) },
        },
      }).success,
    ).toBe(false);
  });
});
