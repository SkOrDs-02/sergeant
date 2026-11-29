/**
 * Last validated: 2026-11-29
 * Status: Active
 */
import { describe, expect, it } from "vitest";
import { buildMacroSummary, macroDeviation } from "./planMacroSummary";

const targets = {
  dailyTargetProtein_g: 140,
  dailyTargetFat_g: 70,
  dailyTargetCarbs_g: 250,
};

describe("planMacroSummary (D6)", () => {
  it("відхилення понад 15% позначається, у межах — ні", () => {
    expect(macroDeviation(160, 140)).toBeNull();
    expect(macroDeviation(44, 70)).toBe("below");
    expect(macroDeviation(276, 250)).toBeNull();
    expect(macroDeviation(300, 250)).toBe("above");
  });

  it("L5: межа «понад 15%» — виключна: рівно 15% без позначки, понад — з нею", () => {
    // 250 · 0.85 = 212.5: рівно −15% не позначається; 213–215 (−14…−15%) теж.
    expect(macroDeviation(212.5, 250)).toBeNull();
    expect(macroDeviation(213, 250)).toBeNull();
    expect(macroDeviation(215, 250)).toBeNull();
    expect(macroDeviation(212, 250)).toBe("below");
    expect(macroDeviation(287.5, 250)).toBeNull();
    expect(macroDeviation(288, 250)).toBe("above");
  });

  it("повертає три рядки з округленими сумами", () => {
    const rows = buildMacroSummary(
      { totalProtein_g: 160.4, totalFat_g: 44, totalCarbs_g: 276 },
      targets,
    )!;
    expect(rows.map((r) => [r.key, r.total, r.target, r.deviation])).toEqual([
      ["protein", 160, 140, null],
      ["fat", 44, 70, "below"],
      ["carbs", 276, 250, null],
    ]);
  });

  it("ціль округлюється до цілого", () => {
    const rows = buildMacroSummary(
      { totalProtein_g: 140, totalFat_g: 70, totalCarbs_g: 250 },
      {
        dailyTargetProtein_g: 139.6,
        dailyTargetFat_g: 70.2,
        dailyTargetCarbs_g: 250.4,
      },
    )!;
    expect(rows.map((r) => r.target)).toEqual([140, 70, 250]);
  });

  it("без однієї з цілей чи суми підсумку немає", () => {
    expect(
      buildMacroSummary({ totalProtein_g: 1, totalFat_g: 1 }, targets),
    ).toBeNull();
    expect(
      buildMacroSummary(
        { totalProtein_g: 1, totalFat_g: 1, totalCarbs_g: 1 },
        { dailyTargetProtein_g: 1 },
      ),
    ).toBeNull();
  });
});
