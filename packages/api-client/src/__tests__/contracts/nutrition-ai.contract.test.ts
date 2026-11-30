// @vitest-environment node
//
// Consumer contract: решта AI-ендпоінтів Харчування (`refine-photo`,
// `recommend-recipes`, `week-plan`, `shopping-list`), які раніше не мали
// пакту взагалі. Форми успішних відповідей зафіксовано за серверними
// нормалізаторами (`apps/server/src/lib/nutritionResponse.ts`,
// `modules/nutrition/{week-plan,shopping-list}.ts`), `parse-pantry` лежить у
// `parse-pantry.contract.test.ts`, `analyze-photo` - у `nutrition.contract.test.ts`.
//
// Що тут фіксується навмисно: `shopping-list` віддає `items[].id` і
// `checked` (колись їх не було в типі: drift, Hard Rule #3); `week-plan`
// завжди шле `shoppingList: []` і `rawText: null`. Помилка `502
// AI_BAD_OUTPUT` (не-JSON вивід моделі) - окрема від успішних форм і
// проходить через спільний конверт `errorHandler`.

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MatchersV3 } from "@pact-foundation/pact";
import type { PactV4 } from "@pact-foundation/pact";

import { createHttpClient } from "../../httpClient";
import { createNutritionEndpoints } from "../../endpoints/nutrition";
import { CONTRACT_SUITE_OPTIONS, createPact } from "./_pact";

const HEADERS_IN = {
  accept: "application/json",
  "content-type": "application/json",
};

/** Сервер генерує `si_<Date.now()>_<uuid>`: фіксуємо форму, не значення. */
const shoppingId = (example: string) =>
  MatchersV3.regex("^si_\\d+_[\\w-]+$", example);

const PHOTO = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABAAD-pact-fixture";

describe(
  "contract @ nutrition AI endpoints (refine-photo, recommend-recipes, week-plan, shopping-list)",
  CONTRACT_SUITE_OPTIONS,
  () => {
    let pact: PactV4;
    beforeAll(() => {
      pact = createPact();
    });
    afterAll(() => {});

    it("POST /nutrition/refine-photo -> NutritionPhotoResponse з result і rawText: null", async () => {
      await pact
        .addInteraction()
        .given(
          "authenticated user-pact-001 within nutrition quota; Anthropic stub returns the deterministic refined borscht fixture",
        )
        .uponReceiving("a POST /api/v1/nutrition/refine-photo request")
        .withRequest("POST", "/api/v1/nutrition/refine-photo", (req) => {
          req.headers(HEADERS_IN);
          req.jsonBody({
            image_base64: PHOTO,
            mime_type: "image/png",
            portion_grams: 350,
            locale: "uk-UA",
          });
        })
        .willRespondWith(200, (res) => {
          res.headers({ "content-type": "application/json" });
          res.jsonBody({
            result: {
              isFood: true,
              notFoodKind: null,
              dishName: "Борщ із сметаною",
              confidence: 0.9,
              portion: { label: "350 г", gramsApprox: 350 },
              ingredients: [{ name: "буряк", notes: null }],
              items: [
                {
                  name: "Борщ",
                  macros: {
                    kcal: 260,
                    protein_g: 16,
                    fat_g: 10,
                    carbs_g: 24,
                  },
                  gramsApprox: 350,
                  confidence: 0.9,
                },
              ],
              macros: { kcal: 260, protein_g: 16, fat_g: 10, carbs_g: 24 },
              questions: [],
            },
            // Сирий текст моделі refine не віддає (sec-14): завжди null.
            rawText: null,
          });
        })
        .executeTest(async (mockServer) => {
          const http = createHttpClient({ baseUrl: mockServer.url });
          const nutrition = createNutritionEndpoints(http);
          const out = await nutrition.refinePhoto({
            image_base64: PHOTO,
            mime_type: "image/png",
            portion_grams: 350,
            locale: "uk-UA",
          });
          expect(out.result.isFood).toBe(true);
          expect(out.result.macros.kcal).toBe(260);
          expect(out.result.portion?.gramsApprox).toBe(350);
          expect(out.rawText).toBeNull();
        });
    });

    it("POST /nutrition/recommend-recipes -> NutritionRecipesResponse (макроси на одну порцію)", async () => {
      await pact
        .addInteraction()
        .given(
          "authenticated user-pact-001 within AI quota; Anthropic stub returns one deterministic recipe",
        )
        .uponReceiving("a POST /api/v1/nutrition/recommend-recipes request")
        .withRequest("POST", "/api/v1/nutrition/recommend-recipes", (req) => {
          req.headers(HEADERS_IN);
          req.jsonBody({
            pantry: [{ name: "яйця", qty: 6, unit: "шт" }],
            preferences: { goal: "balanced", servings: 2 },
            locale: "uk-UA",
          });
        })
        .willRespondWith(200, (res) => {
          res.headers({ "content-type": "application/json" });
          res.jsonBody({
            recipes: [
              {
                title: "Омлет",
                timeMinutes: 10,
                servings: 2,
                ingredients: ["яйця 4 шт", "молоко 100 мл"],
                steps: ["Збити", "Посмажити"],
                tips: ["Не пересушуй"],
                macros: { kcal: 310, protein_g: 21, fat_g: 23, carbs_g: 3 },
              },
            ],
            rawText: null,
          });
        })
        .executeTest(async (mockServer) => {
          const http = createHttpClient({ baseUrl: mockServer.url });
          const nutrition = createNutritionEndpoints(http);
          const out = await nutrition.recommendRecipes({
            pantry: [{ name: "яйця", qty: 6, unit: "шт" }],
            preferences: { goal: "balanced", servings: 2 },
            locale: "uk-UA",
          });
          expect(out.recipes).toHaveLength(1);
          const recipe = out.recipes[0]!;
          expect(recipe.servings).toBe(2);
          expect(typeof recipe.timeMinutes).toBe("number");
          expect(recipe.macros.kcal).toBe(310);
          expect(out.rawText).toBeNull();
        });
    });

    it("POST /nutrition/week-plan -> NutritionWeekPlanResponse (shoppingList завжди порожній)", async () => {
      await pact
        .addInteraction()
        .given(
          "authenticated user-pact-001 within AI quota; Anthropic stub returns a deterministic two-day week plan",
        )
        .uponReceiving("a POST /api/v1/nutrition/week-plan request")
        .withRequest("POST", "/api/v1/nutrition/week-plan", (req) => {
          req.headers(HEADERS_IN);
          req.jsonBody({
            pantry: ["гречка"],
            preferences: { goal: "balanced" },
            locale: "uk-UA",
          });
        })
        .willRespondWith(200, (res) => {
          res.headers({ "content-type": "application/json" });
          res.jsonBody({
            plan: {
              days: [
                {
                  label: "Пн",
                  note: "Легкий день",
                  meals: ["сніданок - вівсянка", "обід - гречка з куркою"],
                },
                { label: "Вт", note: "", meals: ["сніданок - омлет"] },
              ],
              shoppingList: [],
            },
            rawText: null,
          });
        })
        .executeTest(async (mockServer) => {
          const http = createHttpClient({ baseUrl: mockServer.url });
          const nutrition = createNutritionEndpoints(http);
          const out = await nutrition.weekPlan({
            pantry: ["гречка"],
            preferences: { goal: "balanced" },
            locale: "uk-UA",
          });
          expect(out.plan.days).toHaveLength(2);
          expect(out.plan.days[0]!.meals).toHaveLength(2);
          expect(out.plan.shoppingList).toEqual([]);
          expect(out.rawText).toBeNull();
        });
    });

    it("POST /nutrition/shopping-list -> категорії з items[].id і checked", async () => {
      await pact
        .addInteraction()
        .given(
          "authenticated user-pact-001 within AI quota; Anthropic stub returns a deterministic shopping list",
        )
        .uponReceiving("a POST /api/v1/nutrition/shopping-list request")
        .withRequest("POST", "/api/v1/nutrition/shopping-list", (req) => {
          req.headers(HEADERS_IN);
          req.jsonBody({
            recipes: [
              {
                title: "Омлет",
                ingredients: ["яйця 4 шт", "молоко 100 мл"],
              },
            ],
            pantry: [],
            locale: "uk-UA",
          });
        })
        .willRespondWith(200, (res) => {
          res.headers({ "content-type": "application/json" });
          res.jsonBody({
            categories: [
              {
                name: "Молочні та яйця",
                items: [
                  {
                    id: shoppingId("si_1767225600000_pact-0001"),
                    name: "Яйця",
                    quantity: "4 шт",
                    note: "",
                    checked: false,
                  },
                  {
                    id: shoppingId("si_1767225600000_pact-0002"),
                    name: "Молоко",
                    quantity: "100 мл",
                    note: "будь-яке",
                    checked: false,
                  },
                ],
              },
            ],
            rawText: null,
          });
        })
        .executeTest(async (mockServer) => {
          const http = createHttpClient({ baseUrl: mockServer.url });
          const nutrition = createNutritionEndpoints(http);
          const out = await nutrition.shoppingList({
            recipes: [
              {
                title: "Омлет",
                ingredients: ["яйця 4 шт", "молоко 100 мл"],
              },
            ],
            pantry: [],
            locale: "uk-UA",
          });
          expect(out.categories).toHaveLength(1);
          const items = out.categories[0]!.items;
          expect(items).toHaveLength(2);
          for (const item of items) {
            expect(typeof item.id).toBe("string");
            expect(item.id.length).toBeGreaterThan(0);
            expect(item.checked).toBe(false);
          }
          expect(out.rawText).toBeNull();
        });
    });
  },
);
