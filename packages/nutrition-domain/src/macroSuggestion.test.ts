/**
 * Last validated: 2026-11-29
 * Status: Active
 */
import { describe, expect, it } from "vitest";
import {
  MACRO_SUGGEST_FAT_KCAL_SHARE,
  MACRO_SUGGEST_PROTEIN_G_PER_KG,
  MACRO_SUGGEST_ROUND_G,
  suggestRemainingMacros,
} from "./macroSuggestion.js";

describe("suggestRemainingMacros", () => {
  it("exports named constants", () => {
    expect(MACRO_SUGGEST_ROUND_G).toBe(5);
    expect(MACRO_SUGGEST_FAT_KCAL_SHARE).toBe(0.3);
    expect(MACRO_SUGGEST_PROTEIN_G_PER_KG).toBe(1.6);
  });

  it("returns none without kcal or when all three macros are set", () => {
    expect(
      suggestRemainingMacros({
        kcal: null,
        protein_g: 100,
        fat_g: null,
        carbs_g: null,
      }),
    ).toEqual({ status: "none" });
    expect(
      suggestRemainingMacros({
        kcal: 0,
        protein_g: 100,
        fat_g: null,
        carbs_g: null,
      }),
    ).toEqual({ status: "none" });
    expect(
      suggestRemainingMacros({
        kcal: 2000,
        protein_g: 100,
        fat_g: 70,
        carbs_g: 200,
      }),
    ).toEqual({ status: "none" });
  });

  it("reports exceeds when entered macros outweigh the kcal", () => {
    expect(
      suggestRemainingMacros({
        kcal: 1000,
        protein_g: 300,
        fat_g: null,
        carbs_g: null,
      }),
    ).toEqual({ status: "exceeds", kcal: 1000, macroKcal: 1200 });
  });

  it("gives a single empty field the whole remainder, floored to 5 g", () => {
    expect(
      suggestRemainingMacros({
        kcal: 2300,
        protein_g: 150,
        fat_g: 70,
        carbs_g: null,
      }),
    ).toEqual({ status: "ready", kcal: 2300, macros: { carbs_g: 265 } });
  });

  it("fat 30% of kcal and carbs the rest when fat and carbs are empty", () => {
    expect(
      suggestRemainingMacros({
        kcal: 2300,
        protein_g: 150,
        fat_g: null,
        carbs_g: null,
        weightKg: 80,
      }),
    ).toEqual({
      status: "ready",
      kcal: 2300,
      macros: { fat_g: 75, carbs_g: 255 },
    });
  });

  it("fat is not below 0.6 g/kg when weight is known", () => {
    expect(
      suggestRemainingMacros({
        kcal: 2000,
        protein_g: 100,
        fat_g: null,
        carbs_g: null,
        weightKg: 150,
      }),
    ).toEqual({
      status: "ready",
      kcal: 2000,
      macros: { fat_g: 90, carbs_g: 195 },
    });
  });

  it("empty protein: 1.6 g/kg, fat takes the remainder when carbs are set", () => {
    expect(
      suggestRemainingMacros({
        kcal: 2300,
        protein_g: null,
        fat_g: null,
        carbs_g: 250,
        weightKg: 80,
      }),
    ).toEqual({
      status: "ready",
      kcal: 2300,
      macros: { protein_g: 130, fat_g: 85 },
    });
  });

  it("empty protein without weight: 20% of kcal", () => {
    expect(
      suggestRemainingMacros({
        kcal: 2000,
        protein_g: null,
        fat_g: 60,
        carbs_g: null,
      }),
    ).toEqual({
      status: "ready",
      kcal: 2000,
      macros: { protein_g: 100, carbs_g: 265 },
    });
  });

  it("all empty: protein, fat share, carbs remainder", () => {
    expect(
      suggestRemainingMacros({
        kcal: 2000,
        protein_g: null,
        fat_g: null,
        carbs_g: null,
        weightKg: 80,
      }),
    ).toEqual({
      status: "ready",
      kcal: 2000,
      macros: { protein_g: 130, fat_g: 65, carbs_g: 220 },
    });
  });

  it("clamps a weight-based protein to the kcal that are left, never negative", () => {
    expect(
      suggestRemainingMacros({
        kcal: 1000,
        protein_g: null,
        fat_g: 100,
        carbs_g: null,
        weightKg: 200,
      }),
    ).toEqual({
      status: "ready",
      kcal: 1000,
      macros: { protein_g: 25 },
    });
  });

  it("treats 0 as empty and returns none when nothing is left", () => {
    expect(
      suggestRemainingMacros({
        kcal: 800,
        protein_g: 100,
        fat_g: 0,
        carbs_g: 100,
      }),
    ).toEqual({ status: "none" });
    expect(
      suggestRemainingMacros({
        kcal: 1000,
        protein_g: 100,
        fat_g: null,
        carbs_g: 100,
      }),
    ).toEqual({ status: "ready", kcal: 1000, macros: { fat_g: 20 } });
  });

  it("the remainder never pushes the total above the kcal target", () => {
    // 2200 ккал, білок 140, жири 70: остача 1010 ккал = 252,5 г вуглеводів.
    // Округлення до найближчих 5 г дало б 255 г і суму 2210 ккал.
    const res = suggestRemainingMacros({
      kcal: 2200,
      protein_g: 140,
      fat_g: 70,
      carbs_g: null,
      weightKg: 80,
    });
    expect(res).toEqual({
      status: "ready",
      kcal: 2200,
      macros: { carbs_g: 250 },
    });
  });

  it("never offers a 0 g field", () => {
    // 1500 ккал, вуглеводи 200, вага 150: білок забирає всю остачу.
    const res = suggestRemainingMacros({
      kcal: 1500,
      protein_g: null,
      fat_g: null,
      carbs_g: 200,
      weightKg: 150,
    });
    expect(res.status).toBe("ready");
    if (res.status === "ready") {
      expect(res.macros.fat_g).toBeUndefined();
      expect(res.macros.protein_g).toBeGreaterThan(0);
    }
  });
});
