/**
 * Last validated: 2026-10-08
 * Status: Active
 */
import { describe, expect, it } from "vitest";
import type { NutritionLog } from "@sergeant/nutrition-domain";
import { compareWeekToPrevious } from "./weekCompare";

const meal = (kcal: number) => ({ meals: [{ macros: { kcal } }] });

describe("compareWeekToPrevious", () => {
  // 2026-10-08 четвер; тиждень з понеділка 2026-10-05, минулий з 2026-09-28.
  it("compares weekly averages over days with records", () => {
    const log = {
      "2026-09-28": meal(2000),
      "2026-10-04": meal(2200), // неділя минулого тижня
      "2026-10-05": meal(2300), // понеділок цього
      "2026-10-08": meal(2500),
    } as unknown as NutritionLog;
    expect(compareWeekToPrevious(log, "2026-10-08")).toEqual({
      kind: "compared",
      prevAvgKcal: 2100,
      deltaKcal: 300,
    });
  });

  it("has nothing to compare when the previous week is empty", () => {
    const log = { "2026-10-08": meal(2500) } as unknown as NutritionLog;
    expect(compareWeekToPrevious(log, "2026-10-08")).toEqual({ kind: "none" });
  });

  it("has nothing to compare when this week is empty", () => {
    const log = { "2026-09-30": meal(2000) } as unknown as NutritionLog;
    expect(compareWeekToPrevious(log, "2026-10-08")).toEqual({ kind: "none" });
  });

  it("leaves the unfinished today out of the current week", () => {
    const log = {
      "2026-09-28": meal(2000),
      "2026-10-05": meal(2100),
      "2026-10-08": meal(400),
    } as unknown as NutritionLog;
    expect(compareWeekToPrevious(log, "2026-10-08", "2026-10-08")).toEqual({
      kind: "compared",
      prevAvgKcal: 2000,
      deltaKcal: 100,
    });
  });

  it("leaves meals planned ahead out of the current week", () => {
    const log = {
      "2026-09-28": meal(2000),
      "2026-10-05": meal(2100),
      "2026-10-09": meal(400),
    } as unknown as NutritionLog;
    expect(compareWeekToPrevious(log, "2026-10-08", "2026-10-08")).toEqual({
      kind: "compared",
      prevAvgKcal: 2000,
      deltaKcal: 100,
    });
  });

  it("на межі року округлює різницю після порівняння точних середніх", () => {
    const log = {
      "2026-12-28": meal(1300),
      "2026-12-30": meal(1000),
      "2027-01-02": meal(0),
      "2027-01-03": meal(701),
      "2027-01-04": meal(1000),
      "2027-01-05": meal(1001),
      "2027-01-06": meal(5000),
    } as unknown as NutritionLog;

    // 2001/2 − 3001/3 дає менше ніж пів ккал. Порівняння вже
    // округлених середніх дало б 1001 − 1000 = 1 ккал.
    expect(compareWeekToPrevious(log, "2027-01-06", "2027-01-06")).toEqual({
      kind: "compared",
      prevAvgKcal: 1000,
      deltaKcal: 0,
    });
  });
});
