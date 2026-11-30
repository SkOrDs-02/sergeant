// @vitest-environment node
//
// Контракт (Hard Rule #3) для `notFoodHint` (D5): чек/меню приходять як
// `notFoodKind: "other"` + опційне `notFoodHint`. Енум `NutritionNotFoodKind`
// НЕ розширюється: старі клієнти індексують копію за `notFoodKind` без
// запасного варіанту. Це не pact-взаємодія (поле опційне, форма інших відповідей
// не змінилась), а пін типу й проходження поля клієнтом.
import { describe, expect, it } from "vitest";

import { createHttpClient } from "../../httpClient";
import {
  createNutritionEndpoints,
  type NutritionNotFoodHint,
  type NutritionNotFoodKind,
} from "../../endpoints/nutrition";

const body = {
  result: {
    isFood: false,
    notFoodKind: "other",
    notFoodHint: "receipt",
    dishName: "Касовий чек",
    confidence: 0.9,
    portion: null,
    ingredients: [],
    items: [],
    macros: { kcal: null, protein_g: null, fat_g: null, carbs_g: null },
    questions: [],
  },
  rawText: null,
};

describe("contract @ analyze-photo: notFoodHint", () => {
  it("клієнт віддає notFoodHint, а notFoodKind лишається «other»", async () => {
    const http = createHttpClient({
      baseUrl: "http://pact.local",
      fetchImpl: (async () =>
        new Response(JSON.stringify(body), {
          status: 200,
          headers: { "content-type": "application/json" },
        })) as typeof fetch,
    });
    const out = await createNutritionEndpoints(http).analyzePhoto({});
    expect(out.result?.notFoodKind).toBe("other");
    expect(out.result?.notFoodHint).toBe("receipt");
  });

  it("енум kind не містить receipt, hint — receipt і menu", () => {
    const kinds: NutritionNotFoodKind[] = ["animal", "person", "other"];
    const hints: NutritionNotFoodHint[] = ["receipt", "menu"];
    // @ts-expect-error `receipt` не входить до енума kind.
    const bad: NutritionNotFoodKind = "receipt";
    expect(kinds).not.toContain(bad);
    expect(hints).toHaveLength(2);
  });
});
