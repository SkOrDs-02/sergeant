// @status active
import { describe, expect, it, vi } from "vitest";
import {
  isMealTypeId,
  labelForMealType,
  mealTypeByHour,
  mealTypeByNow,
  mealTypeFromLabel,
} from "./mealTypes.js";

describe("meal type labels for stored records", () => {
  it("restores a known label with whitespace", () => {
    expect(mealTypeFromLabel(" Обід ")).toBe("lunch");
    expect(isMealTypeId("lunch")).toBe(true);
    expect(labelForMealType("lunch")).toBe("Обід");
  });

  it("defaults missing or unknown labels to a snack", () => {
    expect(mealTypeFromLabel(undefined)).toBe("snack");
    expect(mealTypeFromLabel("Бранч")).toBe("snack");
  });

  it("uses the generic label for an unrecognized stored type", () => {
    expect(isMealTypeId(undefined)).toBe(false);
    expect(isMealTypeId("brunch")).toBe(false);
    expect(labelForMealType("brunch")).toBe("Прийом їжі");
  });
});

describe("mealTypeByHour", () => {
  it("maps 5–10 to breakfast", () => {
    for (let h = 5; h <= 10; h++) expect(mealTypeByHour(h)).toBe("breakfast");
  });

  it("maps 11–15 to lunch", () => {
    for (let h = 11; h <= 15; h++) expect(mealTypeByHour(h)).toBe("lunch");
  });

  it("maps 16–21 to dinner (including the 16:00 boundary)", () => {
    // Regression: the original split used 17–21 for dinner and 11–15 for
    // lunch, which left hour 16 falling through to "snack". 4 PM is a
    // common meal time and should not collapse to Перекус.
    for (let h = 16; h <= 21; h++) expect(mealTypeByHour(h)).toBe("dinner");
  });

  it("maps late-night and pre-dawn hours to snack", () => {
    for (const h of [22, 23, 0, 1, 2, 3, 4]) {
      expect(mealTypeByHour(h)).toBe("snack");
    }
  });
});

describe("mealTypeByNow", () => {
  it("uses the local hour when the UTC hour belongs to another meal", () => {
    const date = new Date("2026-12-27T12:00:00.000Z");
    const localHour = vi.spyOn(date, "getHours").mockReturnValue(16);
    try {
      expect(mealTypeByNow(date)).toBe("dinner");
    } finally {
      localHour.mockRestore();
    }
  });

  it("uses the current local clock when no date is supplied", () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date(2026, 11, 27, 22));
      expect(mealTypeByNow()).toBe("snack");
    } finally {
      vi.useRealTimers();
    }
  });
});
