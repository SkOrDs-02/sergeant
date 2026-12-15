/**
 * Стрес чистої логіки Їжі: TDEE і норми, парсинг чисел форми, макроси на грами,
 * побутові порції, рецепти, знімки сховища і журнал води на кривих входах.
 */
import fc from "fast-check";
import { beforeEach, describe, expect, it, vi } from "vitest";

const triggerSpy = vi.fn();

vi.mock("./sqliteWriter/index", async () => {
  const actual = await vi.importActual<typeof import("./sqliteWriter/index")>(
    "./sqliteWriter/index",
  );
  return {
    ...actual,
    triggerNutritionDualWrite: (...args: unknown[]) => triggerSpy(...args),
    getNutritionDualWriteUserId: () => "user-1",
  };
});

import type { MealFormState } from "../components/meal-sheet/mealFormUtils";
import {
  gramsOrDefault,
  validateMealMacroFields,
} from "../components/meal-sheet/mealFormUtils";
import {
  __resetInitialPullStateForTests,
  markInitialPullComplete,
} from "../../../core/syncEngine/initialPullState";
import {
  extractMealSnapshots,
  extractPantrySnapshots,
  normalizeNutritionLog,
  persistNutritionWaterLog,
  type Pantry,
} from "./nutritionStorage";
import {
  macrosForGrams,
  macrosForGramsNullable,
  makeFoodProduct,
  normalizePortions,
} from "./foodDb/foodDb";
import {
  householdServingFor,
  withHouseholdServing,
} from "./foodDb/householdPortions";
import { normalizeRecipeForSave, scaleMacros } from "./recipeBook";
import { buildRecipeLogEntry, defaultServingGrams } from "./recipeLogging";
import { __setNutritionSqliteCacheForTests } from "./sqliteReader";
import {
  computeMacrosForKcal,
  computeNutritionTargets,
  estimateGoalDate,
  explainNutritionTargetsFromBiometrics,
  NUTRITION_GOALS,
  type TdeeInput,
} from "./tdee";
import type { Biometrics } from "../../../core/profile/biometrics";

const SEED = 20261215;
const run = (numRuns = 150) => ({ seed: SEED, numRuns });
const sane = (n: number) => Number.isFinite(n) && n >= 0;

describe("tdee: крайні вхідні", () => {
  const inputArb: fc.Arbitrary<TdeeInput> = fc.record({
    weightKg: fc.double({ min: 1, max: 500, noNaN: true }),
    heightCm: fc.double({ min: 30, max: 300, noNaN: true }),
    ageYears: fc.integer({ min: 0, max: 150 }),
    sex: fc.constantFrom("male", "female"),
    activityLevel: fc.constantFrom(
      "sedentary",
      "light",
      "moderate",
      "active",
      "very_active",
    ),
    countWorkoutsInGoal: fc.boolean(),
    workoutKcal: fc.oneof(
      fc.double({ min: -100, max: 9000, noNaN: true }),
      fc.constant(Number.NaN),
    ),
  });

  it("норми в межах діапазонів завжди скінченні, невідʼємні, kcal >= 1000", () => {
    fc.assert(
      fc.property(
        inputArb,
        fc.constantFrom(...NUTRITION_GOALS, "maintain", "невідома"),
        fc.double({ min: 0, max: 1.5, noNaN: true }),
        (input, goal, rate) => {
          const t = computeNutritionTargets(input, goal, rate);
          for (const v of Object.values(t)) expect(sane(v)).toBe(true);
          expect(t.kcal).toBeGreaterThanOrEqual(1000);
        },
      ),
      run(),
    );
  });

  it("computeMacrosForKcal не віддає NaN на нескінченних і сміттєвих входах", () => {
    for (const kcal of [Number.NaN, Infinity, -Infinity, -5, 0]) {
      for (const weight of [Number.NaN, Infinity, -70, 0, 70]) {
        const t = computeMacrosForKcal(kcal, weight, "cutting");
        for (const v of Object.values(t)) expect(sane(v)).toBe(true);
        expect(t.kcal).toBeGreaterThanOrEqual(1000);
      }
    }
  });

  it("біометрія з майбутньою датою народження дає відмову, а не відʼємний вік", () => {
    const now = new Date("2026-06-15T12:00:00Z");
    const bio = {
      heightCm: 170,
      weightKg: 70,
      sex: "male",
      activityLevel: "light",
      birthDate: "2030-01-01",
    } as Biometrics;
    expect(
      explainNutritionTargetsFromBiometrics(bio, "maintenance", now),
    ).toBeNull();
  });

  it("estimateGoalDate: нульовий і відʼємний темп, NaN, однакова вага дають null", () => {
    const now = new Date("2026-01-01T00:00:00Z");
    expect(estimateGoalDate(80, 80, 0.5, now)).toBeNull();
    expect(estimateGoalDate(80, 70, 0, now)).toBeNull();
    expect(estimateGoalDate(80, 70, -1, now)).toBeNull();
    expect(estimateGoalDate(Number.NaN, 70, 0.5, now)).toBeNull();
    expect(estimateGoalDate(80, 70, 0.5, now)?.toISOString()).toBe(
      "2026-05-21T00:00:00.000Z",
    );
  });
});

describe("парсинг чисел форми прийому", () => {
  const form = (kcal: string): MealFormState =>
    ({ kcal, protein_g: "", fat_g: "", carbs_g: "" }) as MealFormState;
  const parsed = (raw: string) => {
    const r = validateMealMacroFields(form(raw));
    return "error" in r ? "error" : r.macros.kcal;
  };

  it.each([
    ["1,5", 1.5],
    ["1.5", 1.5],
    [" 1 000,5 ", 1000.5],
    ["0", 0],
    ["", null],
    ["1.5.2", "error"],
    ["1,5,2", "error"],
    ["½", "error"],
    ["-3", "error"],
    ["1e3", "error"],
    ["０１２", "error"],
    ["abc", "error"],
    ["10001", "error"],
    ["99999999999999999999999", "error"],
  ])("kcal %j -> %j", (raw, expected) => {
    expect(parsed(raw)).toBe(expected);
  });

  it("довільний рядок: або помилка, або число в межах, ніколи NaN", () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 12 }), (raw) => {
        const v = parsed(raw);
        if (v !== "error" && v !== null) {
          expect(Number.isFinite(v)).toBe(true);
          expect(v).toBeGreaterThanOrEqual(0);
          expect(v).toBeLessThanOrEqual(10_000);
        }
      }),
      run(300),
    );
  });

  it("gramsOrDefault: нуль, мінус, сміття і порожнє дають 100", () => {
    for (const raw of ["0", "-5", "", "abc", "1,5,5"])
      expect(gramsOrDefault(raw)).toBe(100);
    expect(gramsOrDefault("2,5")).toBe(2.5);
  });
});

describe("макроси на грами і порції", () => {
  const per100 = { kcal: 250, protein_g: 10, fat_g: 5, carbs_g: 40 };

  it("0 грамів, NaN, мінус, Infinity: нулі без ділення на нуль", () => {
    for (const g of [0, -10, Number.NaN, Infinity, "abc", null, undefined]) {
      const m = macrosForGrams(per100, g);
      for (const v of Object.values(m)) expect(sane(v)).toBe(true);
      for (const v of Object.values(macrosForGramsNullable(per100, g))) {
        expect(v === null || sane(v)).toBe(true);
      }
    }
  });

  it("макроси на грами адитивні в межах округлення, а сміттєвий per100 дає нулі", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 5000 }),
        fc.integer({ min: 0, max: 5000 }),
        (a, b) => {
          const sum = macrosForGrams(per100, a + b).kcal;
          expect(
            Math.abs(
              sum -
                (macrosForGrams(per100, a).kcal +
                  macrosForGrams(per100, b).kcal),
            ),
          ).toBeLessThanOrEqual(0.15);
        },
      ),
      run(),
    );
    expect(macrosForGrams("x", 100)).toEqual({
      kcal: 0,
      protein_g: 0,
      fat_g: 0,
      carbs_g: 0,
    });
  });

  it("normalizePortions відсіює сміття, не кидає, і лишає унікальні id", () => {
    const out = normalizePortions([
      null,
      5,
      "x",
      { name: "", grams: 10 },
      { name: "a", grams: 0 },
      { name: "a", grams: -1 },
      { name: "a", grams: Number.NaN },
      { name: "a", grams: 10_001 },
      { name: "х".repeat(25), grams: 10 },
      { name: "скибка", grams: "30" },
      { name: "скибка", grams: 30 },
    ]);
    expect(out.map((p) => p.grams)).toEqual([30, 30]);
    expect(new Set(out.map((p) => p.id)).size).toBe(2);
    expect(normalizePortions({ length: 3 })).toEqual([]);
  });

  it("makeFoodProduct: нуль, мінус і NaN у defaultGrams дають 100", () => {
    for (const d of [0, -5, Number.NaN, "x", null]) {
      expect(makeFoodProduct({ name: "x", defaultGrams: d }).defaultGrams).toBe(
        100,
      );
    }
  });

  it("побутова порція не плутає прототипні імена з продуктами", () => {
    for (const id of [
      "gen_constructor",
      "gen_toString",
      "gen___proto__",
      "gen_hasOwnProperty",
      {},
      null,
    ]) {
      expect(() => householdServingFor(id)).not.toThrow();
      expect(householdServingFor(id)).toBeNull();
      expect(() => withHouseholdServing({ id: id as string })).not.toThrow();
    }
  });
});

describe("рецепти", () => {
  it("нуль, відʼємні й нескінченні порції не дають NaN у записі журналу", () => {
    const macros = { kcal: 600, protein_g: 30, fat_g: 20, carbs_g: 60 };
    for (const servings of [0, -2, Number.NaN, Infinity, null, undefined]) {
      for (const factor of [1, 0.5, 0, -1, Number.NaN]) {
        const e = buildRecipeLogEntry(
          {
            macros,
            servings,
            components: [
              { name: "x", grams: 100, foodId: null, per100: macros },
            ],
            cookedWeightG: 400,
          },
          "portions",
          factor,
          null,
        );
        expect(e.amount_g === null || sane(e.amount_g)).toBe(true);
        for (const v of Object.values(e.macros))
          expect(v === null || sane(v)).toBe(true);
      }
      expect(sane(defaultServingGrams({ servings, cookedWeightG: 400 }))).toBe(
        true,
      );
    }
  });

  it("scaleMacros: сміттєвий множник дорівнює 1, сміттєві макроси дають null/0", () => {
    const m = { kcal: 100, protein_g: null, fat_g: "x", carbs_g: -5 };
    for (const f of [0, -1, Number.NaN, Infinity, "abc"]) {
      const s = scaleMacros(m, f);
      expect(s.kcal).toBe(100);
      expect(s.protein_g).toBeNull();
    }
  });

  it("normalizeRecipeForSave на сміті не кидає й не віддає NaN чи відʼємне", () => {
    fc.assert(
      fc.property(fc.anything(), (raw) => {
        const r = normalizeRecipeForSave(raw);
        expect(typeof r.id).toBe("string");
        expect(r.id.length).toBeGreaterThan(0);
        for (const v of [r.timeMinutes, r.servings, r.createdAt, r.updatedAt]) {
          expect(v === null || sane(v as number)).toBe(true);
        }
      }),
      run(200),
    );
  });

  it("самопосилання в компонентах не розкручується: компонент лишається листом", () => {
    const r = normalizeRecipeForSave({
      id: "r1",
      title: "Борщ",
      components: [
        { name: "Борщ", grams: 100, foodId: "r1", per100: { kcal: 50 } },
      ],
      cookedWeightG: 100,
    });
    expect(r.components).toHaveLength(1);
    expect(r.components?.[0]?.foodId).toBe("r1");
  });
});

describe("знімки сховища і журнал води", () => {
  beforeEach(() => {
    triggerSpy.mockReset();
    __resetInitialPullStateForTests();
    markInitialPullComplete("user-1", {});
    __setNutritionSqliteCacheForTests({});
  });

  it("extractMealSnapshots: сміттєві вага й макроси не стають NaN", () => {
    const meals = [
      { id: "a", amount_g: Number.NaN },
      { id: "b", amount_g: Infinity },
      { id: "c", amount_g: -5 },
      {
        id: "d",
        amount_g: "12,5",
        macros: { kcal: "1,5", protein_g: -1, fat_g: Number.NaN },
      },
      { id: "", name: "без id" },
      null,
    ];
    const snaps = extractMealSnapshots(
      normalizeNutritionLog({ "2026-01-01": { meals } }),
    );
    for (const s of snaps) {
      expect(
        s.amountG === null || (Number.isFinite(s.amountG) && s.amountG > 0),
      ).toBe(true);
    }
  });

  it("extractPantrySnapshots: NaN і Infinity у кількості не лягають у знімок, id унікальні", () => {
    const pantries = [
      {
        id: "home",
        name: "Дім",
        text: "",
        items: [
          { name: "а", qty: Number.NaN, unit: null, notes: null },
          { name: "б", qty: Infinity, unit: null, notes: null },
          { name: "в", qty: 2, unit: null, notes: null },
        ],
      },
    ] as unknown as Pantry[];
    const snap = extractPantrySnapshots(pantries);
    expect(snap[0]?.items.map((i) => i.qty)).toEqual([null, null, 2]);
  });

  it("extractPantrySnapshots: тисячі однойменних позицій і id з `::` не колізять між коморами", () => {
    const items = Array.from({ length: 2000 }, () => ({
      name: "a::b",
      qty: 1,
      unit: "г",
      notes: null,
    }));
    const pantries = ["p", "p::0::a::b", "q"].map((id) => ({
      id,
      name: id,
      text: "",
      items,
    })) as unknown as Pantry[];
    const ids = extractPantrySnapshots(pantries).flatMap((p) =>
      p.items.map((i) => i.id),
    );
    expect(new Set(ids).size).toBe(ids.length);
    expect(
      extractPantrySnapshots(pantries).flatMap((p) => p.items.map((i) => i.id)),
    ).toEqual(ids);
  });

  it("persistNutritionWaterLog: сміття відсікається, решта цілі й невідʼємні", () => {
    const ok = persistNutritionWaterLog({
      "2026-01-01": 250.6,
      "2026-01-02": Number.NaN,
      "2026-01-03": Infinity,
      "2026-01-04": -100,
      "2026-01-05": "300",
      "2026-01-06": "abc",
      "2026-01-07": 0,
    } as never);
    expect(ok).toBe(true);
    const next = (
      triggerSpy.mock.calls[0] as [
        unknown,
        { waterLog: Record<string, number> },
      ]
    )[1];
    expect(next.waterLog).toEqual({
      "2026-01-01": 251,
      "2026-01-05": 300,
      "2026-01-07": 0,
    });
  });
});
