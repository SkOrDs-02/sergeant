// @vitest-environment jsdom
/** Status: Active */
import { afterEach, describe, it, expect, vi } from "vitest";
import * as storage from "@shared/lib/storage/storage";
import {
  type Meal,
  type NutritionLog,
  calcNutritionPeriodAverages,
} from "@sergeant/nutrition-domain";
import {
  readConfirmations,
  saveConfirmation,
  isConfirmed,
} from "./dayConfirmation";

function meal(kcal: number): Meal {
  return {
    id: String(kcal),
    name: "Каша",
    time: "08:00",
    mealType: "breakfast",
    label: "Сніданок",
    macros: { kcal, protein_g: null, fat_g: null, carbs_g: null },
    source: "manual",
    macroSource: "manual",
    amount_g: null,
    foodId: null,
  };
}
const storageKey = "nutrition_day_confirmation_v1";

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.removeItem(storageKey);
});

describe("добровільні позначки дня", () => {
  it("залишає разом два знаменники й скидає підтвердження після виправлення", () => {
    const log: NutritionLog = {
      "2026-12-01": { meals: [meal(1800)] },
      "2026-12-02": { meals: [meal(2200)] },
      "2026-12-03": { meals: [meal(200)] },
    };
    const keys = Object.keys(log);
    saveConfirmation("2026-12-01", [meal(1800)], true);
    saveConfirmation("2026-12-02", [meal(2200)], true);
    const saved = readConfirmations();
    const confirmed = keys.filter((date) =>
      isConfirmed(saved, date, log[date]?.meals ?? []),
    );
    expect(calcNutritionPeriodAverages(log, keys)).toMatchObject({
      daysWithMeals: 3,
      avgKcal: 1400,
    });
    expect(calcNutritionPeriodAverages(log, confirmed)).toMatchObject({
      daysWithMeals: 2,
      avgKcal: 2000,
    });
    expect(
      isConfirmed(saved, "2026-12-01", [{ ...meal(1800), amount_g: 555 }]),
    ).toBe(false);
    saveConfirmation("2026-12-01", [meal(1800)], false);
    expect(isConfirmed(readConfirmations(), "2026-12-01", [meal(1800)])).toBe(
      false,
    );
  });
  it("нуль не заважає позначці, день без записів не підтверджується", () => {
    const date = "2026-12-06";
    saveConfirmation(date, [meal(0)], true);
    expect(isConfirmed(readConfirmations(), date, [meal(0)])).toBe(true);
    expect(isConfirmed(readConfirmations(), date, [])).toBe(false);
  });

  it.each(["null", "[]", "3", "{"])(
    "ігнорує некоректний локальний запис %s і приймає нову відмітку",
    (raw) => {
      localStorage.setItem(storageKey, raw);
      expect(readConfirmations()).toEqual({});

      const date = "2026-12-07";
      const meals = [meal(200)];
      expect(saveConfirmation(date, meals, true)).not.toBeNull();
      expect(isConfirmed(readConfirmations(), date, meals)).toBe(true);
    },
  );

  it("зберігає позначку після перестановки страв і знімає її для порожнього списку", () => {
    const date = "2026-12-08";
    const breakfast = meal(350);
    const snack = { ...meal(150), mealType: "snack" as const };
    const meals = [breakfast, snack];
    expect(saveConfirmation(date, meals, true)).not.toBeNull();
    expect(isConfirmed(readConfirmations(), date, [snack, breakfast])).toBe(
      true,
    );

    expect(saveConfirmation(date, [], true)).not.toBeNull();
    expect(isConfirmed(readConfirmations(), date, meals)).toBe(false);
  });

  it("не підтверджує запис, якщо сховище не повернуло щойно записану відмітку", () => {
    const date = "2026-12-09";
    const meals = [meal(200)];
    const write = vi.spyOn(storage, "safeWriteLSDurable").mockReturnValue(true);

    expect(saveConfirmation(date, meals, true)).toBeNull();
    expect(write).toHaveBeenCalledWith(
      storageKey,
      expect.objectContaining({ [date]: expect.any(String) }),
    );
    expect(isConfirmed(readConfirmations(), date, meals)).toBe(false);
  });
});
