// Status: Active.
import { describe, expect, it } from "vitest";

import {
  calcGoalRangeIssues,
  calcMacroKcalMismatch,
  GOAL_BOUNDS,
  kcalFromMacros,
} from "./dailyPlanValidation.js";
import { defaultNutritionPrefs } from "./nutritionPrefs.js";
import type { NutritionPrefs } from "./nutritionTypes.js";

function prefs(overrides: Partial<NutritionPrefs>): NutritionPrefs {
  return { ...defaultNutritionPrefs(), ...overrides };
}

describe("calcMacroKcalMismatch", () => {
  it("returns null коли немає цілі ккал", () => {
    expect(calcMacroKcalMismatch(prefs({ dailyTargetKcal: null }))).toBeNull();
  });

  it("returns null коли макроси не задані", () => {
    expect(
      calcMacroKcalMismatch(
        prefs({
          dailyTargetKcal: 2000,
          dailyTargetProtein_g: null,
          dailyTargetFat_g: null,
          dailyTargetCarbs_g: null,
        }),
      ),
    ).toBeNull();
  });

  it("returns null коли сума макро в межах ±5%", () => {
    // 150*4 + 70*9 + 200*4 = 2030 — в межах 5% від 2000.
    expect(
      calcMacroKcalMismatch(
        prefs({
          dailyTargetKcal: 2000,
          dailyTargetProtein_g: 150,
          dailyTargetFat_g: 70,
          dailyTargetCarbs_g: 200,
        }),
      ),
    ).toBeNull();
  });

  it("повертає 'over' коли макро перевищують ккал", () => {
    // 200*4 + 100*9 + 300*4 = 2900 vs 2000 target.
    const r = calcMacroKcalMismatch(
      prefs({
        dailyTargetKcal: 2000,
        dailyTargetProtein_g: 200,
        dailyTargetFat_g: 100,
        dailyTargetCarbs_g: 300,
      }),
    );
    expect(r).toEqual({ kind: "over", target: 2000, calc: 2900, diff: 900 });
  });

  it("повертає 'under' коли макро недотягують до ккал", () => {
    // 50*4 + 20*9 + 50*4 = 580 vs 2000 target.
    const r = calcMacroKcalMismatch(
      prefs({
        dailyTargetKcal: 2000,
        dailyTargetProtein_g: 50,
        dailyTargetFat_g: 20,
        dailyTargetCarbs_g: 50,
      }),
    );
    expect(r).toEqual({ kind: "under", target: 2000, calc: 580, diff: -1420 });
  });

  it.each([
    {
      grams: 237.25,
      expected: { kind: "under", target: 1000, calc: 949, diff: -51 },
    },
    { grams: 237.5, expected: null },
    { grams: 262.5, expected: null },
    {
      grams: 262.75,
      expected: { kind: "over", target: 1000, calc: 1051, diff: 51 },
    },
  ])(
    "зіставляє $grams г вуглеводів із ціллю 1000 ккал на межі допуску",
    ({ grams, expected }) => {
      expect(
        calcMacroKcalMismatch(
          prefs({
            dailyTargetKcal: 1000,
            dailyTargetProtein_g: null,
            dailyTargetFat_g: null,
            dailyTargetCarbs_g: grams,
          }),
        ),
      ).toEqual(expected);
    },
  );
});

describe("calcGoalRangeIssues", () => {
  it("повертає пустий масив для дефолтних prefs", () => {
    expect(calcGoalRangeIssues(defaultNutritionPrefs())).toEqual([]);
  });

  it("ловить занадто низький ккал", () => {
    expect(calcGoalRangeIssues(prefs({ dailyTargetKcal: 500 }))).toEqual([
      { field: "kcal", kind: "low" },
    ]);
  });

  it("ловить занадто високий ккал", () => {
    expect(calcGoalRangeIssues(prefs({ dailyTargetKcal: 7000 }))).toEqual([
      { field: "kcal", kind: "high" },
    ]);
  });

  it("ловить занадто низький протеїн", () => {
    expect(
      calcGoalRangeIssues(prefs({ dailyTargetProtein_g: 20 })),
    ).toContainEqual({ field: "protein_g", kind: "low" });
  });

  it("ловить занадто високий жир", () => {
    expect(
      calcGoalRangeIssues(prefs({ dailyTargetFat_g: 300 })),
    ).toContainEqual({ field: "fat_g", kind: "high" });
  });

  it("ловить занадто високі вуглеводи (нижньої межі немає)", () => {
    expect(
      calcGoalRangeIssues(prefs({ dailyTargetCarbs_g: 800 })),
    ).toContainEqual({ field: "carbs_g", kind: "high" });
  });

  it("0 г вуглеводів не вважається порушенням (кето)", () => {
    expect(calcGoalRangeIssues(prefs({ dailyTargetCarbs_g: 0 }))).toEqual([]);
  });

  it.each([
    {
      dailyTargetKcal: 800,
      dailyTargetProtein_g: 30,
      dailyTargetFat_g: 20,
      dailyTargetCarbs_g: 0,
    },
    {
      dailyTargetKcal: 6000,
      dailyTargetProtein_g: 300,
      dailyTargetFat_g: 250,
      dailyTargetCarbs_g: 700,
    },
  ])(
    "приймає значення рівно на межах денного плану: $dailyTargetKcal ккал",
    (targets) => {
      expect(calcGoalRangeIssues(prefs(targets))).toEqual([]);
    },
  );

  it("розрізняє перевищення білка і недобір жиру в одному плані", () => {
    expect(
      calcGoalRangeIssues(
        prefs({
          dailyTargetKcal: 0,
          dailyTargetProtein_g: 301,
          dailyTargetFat_g: 19,
          dailyTargetCarbs_g: null,
        }),
      ),
    ).toEqual([
      { field: "protein_g", kind: "high" },
      { field: "fat_g", kind: "low" },
    ]);
  });

  it("не показує попереджень для незаданих макроцілей зі старих даних", () => {
    expect(
      calcGoalRangeIssues(
        prefs({
          dailyTargetKcal: null,
          dailyTargetProtein_g: 0,
          dailyTargetFat_g: 0,
          dailyTargetCarbs_g: null,
        }),
      ),
    ).toEqual([]);
  });

  it("збирає кілька порушень одночасно", () => {
    const issues = calcGoalRangeIssues(
      prefs({
        dailyTargetKcal: 500,
        dailyTargetProtein_g: 10,
        dailyTargetFat_g: 400,
      }),
    );
    expect(issues).toEqual([
      { field: "kcal", kind: "low" },
      { field: "protein_g", kind: "low" },
      { field: "fat_g", kind: "high" },
    ]);
  });
});

describe("kcalFromMacros", () => {
  it("враховує дробові грами та трактує відсутні макроси як нуль", () => {
    expect(kcalFromMacros({ fat_g: 2.5 })).toBe(22.5);
    expect(kcalFromMacros({ protein_g: 2.5, fat_g: null, carbs_g: 0 })).toBe(
      10,
    );
  });
});

describe("GOAL_BOUNDS", () => {
  it("закривається на фіксовані значення (запобігає випадковій регресії)", () => {
    expect(GOAL_BOUNDS.kcal).toEqual({ min: 800, max: 6000 });
    expect(GOAL_BOUNDS.protein_g).toEqual({ min: 30, max: 300 });
    expect(GOAL_BOUNDS.fat_g).toEqual({ min: 20, max: 250 });
    expect(GOAL_BOUNDS.carbs_g).toEqual({ min: 0, max: 700 });
  });
});
