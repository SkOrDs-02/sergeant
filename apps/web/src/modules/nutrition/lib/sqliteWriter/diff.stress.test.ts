/**
 * Стрес-властивості диф-записувача: ідемпотентність, застосовність (diff(a,b)
 * на a дає b), стійкість до порядку, append-only комора, великі стани.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  diffNutritionDualWriteOps,
  EMPTY_NUTRITION_DUAL_WRITE_STATE,
  type NutritionDualWriteOp,
  type NutritionDualWriteState,
  type NutritionMealSnapshot,
  type NutritionPantryEventSnapshot,
  type NutritionPantrySnapshot,
} from "./diff";

const SEED = 20261215;
const RUNS = 120;
const run = (numRuns = RUNS) => ({ seed: SEED, numRuns });

// Пул id навмисно тісний (колізії між prev і next) і містить небезпечні форми.
const ID_POOL = [
  "a",
  "b",
  "c",
  "p::1::яйця",
  "id з пробілом",
  "🍎-юнікод",
  "__proto__",
  "constructor",
  "toString",
  "",
];
const idArb = fc.constantFrom(...ID_POOL);
const numArb = fc.oneof(
  fc.constant(null),
  fc.integer({ min: 0, max: 5000 }),
  fc.double({ min: 0, max: 1e6, noNaN: true, noDefaultInfinity: true }),
);
const textArb = fc.constantFrom("", "x", "яйця", "  ", "a::b", "🍎");

const mealArb: fc.Arbitrary<NutritionMealSnapshot> = fc.record({
  id: idArb,
  dateKey: fc.constantFrom("2026-01-01", "2026-12-31", "2024-02-29"),
  time: fc.constantFrom("08:00", "23:59", ""),
  mealType: fc.constantFrom("breakfast", "snack"),
  name: textArb,
  label: textArb,
  macros: fc.oneof(
    fc.constant(null),
    fc.record({
      kcal: numArb,
      protein_g: numArb,
      fat_g: numArb,
      carbs_g: numArb,
    }),
  ),
  source: fc.constantFrom("manual", "photo"),
  macroSource: fc.constantFrom("manual", "productDb"),
  amountG: numArb,
  foodId: fc.oneof(fc.constant(null), idArb),
  isDemo: fc.boolean(),
});

const pantryArb: fc.Arbitrary<NutritionPantrySnapshot> = fc.record({
  id: idArb,
  name: textArb,
  text: textArb,
  items: fc.uniqueArray(
    fc.record({
      id: idArb,
      name: textArb,
      qty: numArb,
      unit: fc.oneof(fc.constant(null), fc.constantFrom("г", "шт")),
      notes: fc.oneof(fc.constant(null), textArb),
      sources: fc.oneof(fc.constant(null), fc.constant('[{"qty":1}]')),
    }),
    { selector: (i) => i.id, maxLength: 6 },
  ),
});

const recipeArb = fc.record({
  id: idArb,
  title: textArb,
  dataJson: fc.constantFrom('{"a":1}', '{"a":2}', "{}"),
});

const uniq = <T extends { id: string }>(arb: fc.Arbitrary<T>) =>
  fc.uniqueArray(arb, { selector: (x) => x.id, maxLength: 8 });

const dateKeyArb = fc.constantFrom("2026-01-01", "2026-06-15", "2026-12-31");
const waterArb = fc.dictionary(dateKeyArb, fc.integer({ min: 0, max: 8000 }));

// Різні порядки ключів: і сам prefs, і вкладений обʼєкт.
const prefsJsonArb = fc
  .record({
    dailyTargetKcal: fc.oneof(
      fc.constant(null),
      fc.integer({ min: 800, max: 4000 }),
    ),
    exclude: textArb,
    nested: fc.record({ x: fc.integer({ min: 0, max: 2 }), y: textArb }),
  })
  .map((o) => JSON.stringify(o));

const stateArb: fc.Arbitrary<NutritionDualWriteState> = fc.record({
  meals: uniq(mealArb),
  pantries: uniq(pantryArb),
  prefs: fc.record({
    prefsJson: prefsJsonArb,
    activePantryId: fc.oneof(fc.constant(null), idArb),
  }),
  recipes: uniq(recipeArb),
  waterLog: waterArb,
  shoppingList: fc.oneof(
    fc.constant(null),
    fc.constantFrom("a", "b", "c").map((n) => ({
      dataJson: JSON.stringify({ categories: [{ name: n, items: [] }] }),
    })),
  ),
});

/** Мінімальний «SQLite»: застосовує оп-и до знімка стану. */
function applyOps(
  base: NutritionDualWriteState,
  ops: readonly NutritionDualWriteOp[],
): NutritionDualWriteState {
  const meals = new Map(base.meals.map((m) => [m.id, m]));
  const pantries = new Map(base.pantries.map((p) => [p.id, p]));
  const recipes = new Map(base.recipes.map((r) => [r.id, r]));
  const water: Record<string, number> = { ...base.waterLog };
  let prefs = base.prefs;
  let shoppingList = base.shoppingList;
  for (const op of ops) {
    switch (op.kind) {
      case "meal-upsert":
        meals.set(op.meal.id, op.meal);
        break;
      case "meal-delete":
        meals.delete(op.mealId);
        break;
      case "pantry-upsert":
        pantries.set(op.pantry.id, op.pantry);
        break;
      case "pantry-delete":
        pantries.delete(op.pantryId);
        break;
      case "prefs-upsert":
        prefs = op.prefs;
        break;
      case "recipe-upsert":
        recipes.set(op.recipe.id, op.recipe);
        break;
      case "recipe-delete":
        recipes.delete(op.recipeId);
        break;
      case "water-log-set":
        water[op.dateKey] = op.volumeMl;
        break;
      case "shopping-list-set":
        shoppingList = op.shoppingList;
        break;
      default:
        break;
    }
  }
  return {
    ...base,
    meals: [...meals.values()],
    pantries: [...pantries.values()],
    recipes: [...recipes.values()],
    waterLog: water,
    prefs,
    shoppingList,
  };
}

const byId = <T extends { id: string }>(xs: readonly T[]) =>
  new Map(xs.map((x) => [x.id, x]));
const nonZero = (w: Readonly<Record<string, number>>) =>
  Object.fromEntries(Object.entries(w).filter(([, v]) => v !== 0));
const prefsObj = (p: NutritionDualWriteState["prefs"]) =>
  p ? { ...JSON.parse(p.prefsJson), active: p.activePantryId } : null;

const clone = <T>(x: T): T => structuredClone(x);

describe("diff: стрес-властивості", () => {
  it("diff(a, a) порожній, навіть для глибокої копії", () => {
    fc.assert(
      fc.property(stateArb, (a) => {
        expect(diffNutritionDualWriteOps(a, a)).toEqual([]);
        // Рецепти навмисно upsert-яться на зміну референсу (JSON-blob, див. diff.ts).
        expect(
          diffNutritionDualWriteOps(a, { ...clone(a), recipes: a.recipes }),
        ).toEqual([]);
      }),
      run(),
    );
  });

  it("застосування diff(a, b) до a дає b", () => {
    fc.assert(
      fc.property(stateArb, stateArb, (a, b) => {
        const got = applyOps(a, diffNutritionDualWriteOps(a, b));
        expect(byId(got.meals)).toEqual(byId(b.meals));
        expect(byId(got.pantries)).toEqual(byId(b.pantries));
        expect(byId(got.recipes)).toEqual(byId(b.recipes));
        expect(nonZero(got.waterLog)).toEqual(nonZero(b.waterLog));
        expect(prefsObj(got.prefs)).toEqual(prefsObj(b.prefs));
        if (b.shoppingList)
          expect(JSON.parse(got.shoppingList?.dataJson ?? "null")).toEqual(
            JSON.parse(b.shoppingList.dataJson),
          );
      }),
      run(200),
    );
  });

  it("порядок прийомів і комор у next не змінює набір оп-ів", () => {
    fc.assert(
      fc.property(stateArb, stateArb, fc.nat(), (a, b, rot) => {
        const rotate = <T>(xs: readonly T[]) =>
          xs.length
            ? [...xs.slice(rot % xs.length), ...xs.slice(0, rot % xs.length)]
            : [];
        const shuffled = {
          ...b,
          meals: rotate(b.meals).reverse(),
          pantries: rotate(b.pantries).reverse(),
          recipes: rotate(b.recipes).reverse(),
        };
        expect(diffNutritionDualWriteOps(a, shuffled)).toEqual(
          diffNutritionDualWriteOps(a, b),
        );
      }),
      run(),
    );
  });

  it("prefs з іншим порядком ключів семантично рівні: оп-ів немає", () => {
    const prev = {
      prefsJson: '{"a":1,"nested":{"x":1,"y":"z"},"b":[1,2]}',
      activePantryId: "home",
    };
    const next = {
      prefsJson: '{"b":[1,2],"nested":{"y":"z","x":1},"a":1}',
      activePantryId: "home",
    };
    const ops = diffNutritionDualWriteOps(
      { ...EMPTY_NUTRITION_DUAL_WRITE_STATE, prefs: prev },
      { ...EMPTY_NUTRITION_DUAL_WRITE_STATE, prefs: next },
    );
    expect(ops.filter((o) => o.kind === "prefs-upsert")).toEqual([]);
  });

  it("id з `::`, пробілами, юнікодом і прототипними іменами не колізять", () => {
    const meal = (id: string): NutritionMealSnapshot => ({
      id,
      dateKey: "2026-01-01",
      time: "",
      mealType: "snack",
      name: id,
      label: "",
      macros: null,
      source: "manual",
      macroSource: "manual",
      amountG: null,
      foodId: null,
      isDemo: false,
    });
    const ids = ["__proto__", "constructor", "toString", "a::b", " ", "🍎"];
    const next = { ...EMPTY_NUTRITION_DUAL_WRITE_STATE, meals: ids.map(meal) };
    const ops = diffNutritionDualWriteOps(
      EMPTY_NUTRITION_DUAL_WRITE_STATE,
      next,
    );
    expect(
      ops.map((o) => (o.kind === "meal-upsert" ? o.meal.id : "?")).sort(),
    ).toEqual([...ids].sort());
    const back = diffNutritionDualWriteOps(
      next,
      EMPTY_NUTRITION_DUAL_WRITE_STATE,
    );
    expect(back.filter((o) => o.kind === "meal-delete")).toHaveLength(
      ids.length,
    );
  });

  it("дублікати id в next дають один upsert останнього запису, а не два", () => {
    const m = (name: string): NutritionMealSnapshot => ({
      id: "dup",
      dateKey: "2026-01-01",
      time: "",
      mealType: "snack",
      name,
      label: "",
      macros: null,
      source: "manual",
      macroSource: "manual",
      amountG: null,
      foodId: null,
      isDemo: false,
    });
    const ops = diffNutritionDualWriteOps(EMPTY_NUTRITION_DUAL_WRITE_STATE, {
      ...EMPTY_NUTRITION_DUAL_WRITE_STATE,
      meals: [m("перший"), m("останній")],
    });
    expect(ops).toHaveLength(1);
    expect(ops[0]).toMatchObject({ meal: { name: "останній" } });
  });
});

describe("diff: поля undefined / null / відсутні та нечислові значення", () => {
  const base: NutritionPantrySnapshot = {
    id: "home",
    name: "Дім",
    text: "",
    items: [{ id: "i1", name: "яйця", qty: 2, unit: null, notes: null }],
  };
  const withItems = (items: NutritionPantrySnapshot["items"]) => ({
    ...EMPTY_NUTRITION_DUAL_WRITE_STATE,
    pantries: [{ ...base, items }],
  });

  it("sources: undefined, відсутнє й null однакові (змін немає)", () => {
    const a = withItems([{ ...base.items[0]!, sources: null }]);
    // Явний `undefined` тип забороняє (exactOptionalPropertyTypes), але зі
    // старого стану він приходить саме таким.
    const explicitUndefined = { ...base.items[0]! };
    Object.defineProperty(explicitUndefined, "sources", {
      value: undefined,
      enumerable: true,
    });
    const b = withItems([explicitUndefined]);
    const c = withItems([{ ...base.items[0]! }]);
    expect(diffNutritionDualWriteOps(a, b)).toEqual([]);
    expect(diffNutritionDualWriteOps(b, c)).toEqual([]);
  });

  it("Infinity і -0 рівні самі собі й нулю", () => {
    const a = {
      ...EMPTY_NUTRITION_DUAL_WRITE_STATE,
      waterLog: { d: Infinity, z: -0 },
    };
    const b = {
      ...EMPTY_NUTRITION_DUAL_WRITE_STATE,
      waterLog: { d: Infinity, z: 0 },
    };
    expect(diffNutritionDualWriteOps(a, b)).toEqual([]);
  });
});

describe("diff: комора append-only (ADR-0077)", () => {
  const ev = (n: number): NutritionPantryEventSnapshot => ({
    id: `e${n}`,
    pantryId: "home",
    itemId: "i1",
    itemKey: "яйця",
    kind: "consume",
    deltaQty: -n,
    absQty: null,
    unit: "шт",
    source: "test",
    mealId: null,
  });

  it("лише append: жодних update/delete подій, наявні події не емітяться повторно", () => {
    fc.assert(
      fc.property(
        stateArb,
        stateArb,
        fc.nat({ max: 6 }),
        fc.nat({ max: 6 }),
        (a, b, nPrev, nNext) => {
          const prevEvents = Array.from({ length: nPrev }, (_, i) => ev(i));
          const nextEvents = Array.from({ length: nNext }, (_, i) => ev(i));
          const ops = diffNutritionDualWriteOps(
            { ...a, pantryEvents: prevEvents },
            { ...b, pantryEvents: nextEvents },
          );
          const eventOps = ops.filter((o) => o.kind.startsWith("pantry-event"));
          expect(eventOps.every((o) => o.kind === "pantry-event-append")).toBe(
            true,
          );
          expect(eventOps).toHaveLength(Math.max(0, nNext - nPrev));
          for (const o of eventOps) {
            if (o.kind === "pantry-event-append")
              expect(prevEvents.map((e) => e.id)).not.toContain(o.event.id);
          }
        },
      ),
      run(),
    );
  });

  it("видалення позиції комори не пише подію сама: залишок виводиться, а не мутується", () => {
    const pantry: NutritionPantrySnapshot = {
      id: "home",
      name: "Дім",
      text: "",
      items: [{ id: "i1", name: "яйця", qty: 2, unit: null, notes: null }],
    };
    const ops = diffNutritionDualWriteOps(
      { ...EMPTY_NUTRITION_DUAL_WRITE_STATE, pantries: [pantry] },
      {
        ...EMPTY_NUTRITION_DUAL_WRITE_STATE,
        pantries: [{ ...pantry, items: [] }],
      },
    );
    expect(ops.map((o) => o.kind)).toEqual(["pantry-upsert"]);
  });
});

describe("diff: великі стани", () => {
  it("тисячі прийомів і сотні позицій комори: оп-ів рівно стільки, скільки змін, і швидко", () => {
    const meals: NutritionMealSnapshot[] = Array.from(
      { length: 5000 },
      (_, i) => ({
        id: `m${i}`,
        dateKey: `2026-01-${String((i % 28) + 1).padStart(2, "0")}`,
        time: "12:00",
        mealType: "snack",
        name: `страва ${i}`,
        label: "",
        macros: { kcal: i, protein_g: 1, fat_g: 1, carbs_g: 1 },
        source: "manual",
        macroSource: "manual",
        amountG: 100,
        foodId: null,
        isDemo: false,
      }),
    );
    const pantries: NutritionPantrySnapshot[] = Array.from(
      { length: 10 },
      (_, p) => ({
        id: `p${p}`,
        name: `Комора ${p}`,
        text: "",
        items: Array.from({ length: 300 }, (_, i) => ({
          id: `p${p}::${i}::x`,
          name: `x${i}`,
          qty: i,
          unit: "г",
          notes: null,
        })),
      }),
    );
    const prev = { ...EMPTY_NUTRITION_DUAL_WRITE_STATE, meals, pantries };
    const next = {
      ...prev,
      meals: meals.map((m, i) =>
        i % 500 === 0 ? { ...m, name: "змінено" } : clone(m),
      ),
      pantries: pantries.map((p, pi) =>
        pi === 3
          ? {
              ...p,
              items: p.items.map((it, i) =>
                i === 7 ? { ...it, qty: 999 } : it,
              ),
            }
          : clone(p),
      ),
    };
    const t0 = performance.now();
    const ops = diffNutritionDualWriteOps(prev, next);
    const ms = performance.now() - t0;
    expect(ops.filter((o) => o.kind === "meal-upsert")).toHaveLength(10);
    const pantryOps = ops.filter((o) => o.kind === "pantry-upsert");
    expect(pantryOps).toHaveLength(1);
    expect(pantryOps[0]).toMatchObject({ changedItemIds: ["p3::7::x"] });
    expect(ops).toHaveLength(11);
    expect(ms).toBeLessThan(2000);
  });
});
