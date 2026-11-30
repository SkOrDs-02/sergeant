// @vitest-environment jsdom
/** Плани харчування в бекапі Їжі (секції `dayPlan` / `weekPlan`). */
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  applyNutritionBackupSections,
  parseNutritionBackupSections,
  readNutritionBackupSections,
} from "./nutritionBackupSections";
import * as planStorage from "../lib/planStorage";
import {
  __setNutritionSqliteCacheForTests,
  clearNutritionSqliteCache,
} from "../lib/sqliteReader";

const PLAN = { meals: [{ title: "Омлет" }], totalKcal: 400 };

beforeEach(() => {
  localStorage.clear();
  clearNutritionSqliteCache();
  planStorage.__resetPlanStorageForTests();
  vi.restoreAllMocks();
});

describe("parseNutritionBackupSections: плани", () => {
  it("розбирає денний і тижневий план", () => {
    const sections = parseNutritionBackupSections({
      dayPlan: { plan: PLAN, savedAt: 5 },
      weekPlan: { plan: null, raw: "текст", savedAt: 6 },
    });
    expect(sections.dayPlan).toEqual({ plan: PLAN, savedAt: 5 });
    expect(sections.weekPlan).toEqual({ plan: null, raw: "текст", savedAt: 6 });
  });

  it("порожній / зіпсований план - секції немає (файл план не чіпає)", () => {
    const sections = parseNutritionBackupSections({
      dayPlan: { plan: { meals: [] } },
      weekPlan: { plan: { days: [] }, raw: "" },
    });
    expect(sections.dayPlan).toBeUndefined();
    expect(sections.weekPlan).toBeUndefined();
    expect(
      parseNutritionBackupSections({ dayPlan: "x", weekPlan: [] }),
    ).toEqual({});
  });
});

describe("readNutritionBackupSections: плани", () => {
  it("віддає плани, які є; без планів ключів немає", () => {
    __setNutritionSqliteCacheForTests({});
    expect(readNutritionBackupSections()).not.toHaveProperty("dayPlan");
    expect(readNutritionBackupSections()).not.toHaveProperty("weekPlan");

    localStorage.setItem(
      planStorage.NUTRITION_DAY_PLAN_KEY,
      JSON.stringify({ plan: PLAN, savedAt: 9 }),
    );
    expect(readNutritionBackupSections().dayPlan).toEqual({
      plan: PLAN,
      savedAt: 9,
    });
  });
});

describe("applyNutritionBackupSections: плани", () => {
  it("replace: план файлу перемагає; merge: лише коли плану ще немає", async () => {
    const saveDay = vi.spyOn(planStorage, "saveDayPlan");
    localStorage.setItem(
      planStorage.NUTRITION_DAY_PLAN_KEY,
      JSON.stringify({ plan: { meals: [{ title: "моє" }] }, savedAt: 1 }),
    );
    await applyNutritionBackupSections(
      { dayPlan: { plan: PLAN, savedAt: 5 } },
      "merge",
    );
    expect(saveDay).not.toHaveBeenCalled();

    await applyNutritionBackupSections(
      { dayPlan: { plan: PLAN, savedAt: 5 } },
      "replace",
    );
    expect(saveDay).toHaveBeenCalledWith(PLAN, { savedAt: 5 });
    expect(planStorage.loadDayPlan()?.plan).toEqual(PLAN);
  });
});
