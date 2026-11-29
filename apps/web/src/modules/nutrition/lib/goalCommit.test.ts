/**
 * Last validated: 2026-11-29
 * Status: Active
 */
import { describe, expect, it } from "vitest";
import { defaultNutritionPrefs } from "@sergeant/nutrition-domain";
import { applyGoalCommit } from "./goalCommit";

const base = defaultNutritionPrefs();

describe("applyGoalCommit", () => {
  it("один макро не породжує ккал", () => {
    const next = applyGoalCommit(base, "dailyTargetProtein_g", 100);
    expect(next.dailyTargetProtein_g).toBe(100);
    expect(next.dailyTargetKcal).toBeNull();
  });

  it("два макро не породжують ккал", () => {
    const one = applyGoalCommit(base, "dailyTargetProtein_g", 100);
    const two = applyGoalCommit(one, "dailyTargetFat_g", 50);
    expect(two.dailyTargetKcal).toBeNull();
  });

  it("три макро дають ккал як суму", () => {
    let p = applyGoalCommit(base, "dailyTargetProtein_g", 100);
    p = applyGoalCommit(p, "dailyTargetFat_g", 50);
    p = applyGoalCommit(p, "dailyTargetCarbs_g", 200);
    expect(p.dailyTargetKcal).toBe(1650);
  });

  it("не перезаписує власні ккал, коли задано лише частину макро", () => {
    const withKcal = { ...base, dailyTargetKcal: 2300 };
    const next = applyGoalCommit(withKcal, "dailyTargetProtein_g", 100);
    expect(next.dailyTargetKcal).toBe(2300);
  });

  it("не перезаписує власні ккал і коли задано всі три", () => {
    const custom = {
      ...base,
      dailyTargetKcal: 2300,
      dailyTargetProtein_g: 100,
      dailyTargetFat_g: 50,
    };
    const next = applyGoalCommit(custom, "dailyTargetCarbs_g", 200);
    expect(next.dailyTargetKcal).toBe(2300);
  });

  it("автозначення ккал оновлюється, поки макро повні", () => {
    const full = {
      ...base,
      dailyTargetKcal: 1650,
      dailyTargetProtein_g: 100,
      dailyTargetFat_g: 50,
      dailyTargetCarbs_g: 200,
    };
    const next = applyGoalCommit(full, "dailyTargetProtein_g", 150);
    expect(next.dailyTargetKcal).toBe(1850);
  });

  it("очищення поля лишає ккал як є", () => {
    const full = {
      ...base,
      dailyTargetKcal: 1650,
      dailyTargetProtein_g: 100,
      dailyTargetFat_g: 50,
      dailyTargetCarbs_g: 200,
    };
    const next = applyGoalCommit(full, "dailyTargetFat_g", null);
    expect(next.dailyTargetKcal).toBe(1650);
    expect(next.dailyTargetFat_g).toBeNull();
  });
});
