// @vitest-environment node
//
// Consumer contract: спільна база продуктів і розпізнавання етикетки
// (спека `docs/work/specs/nutrition-shared-products.md`).
//
//   PUT  /api/nutrition/contributions/:barcode         -> { ok, versionKey }
//   POST /api/nutrition/contributions/:barcode/report  -> { ok, hidden }
//   POST /api/nutrition/analyze-label                  -> { isLabel, label }
//
// Сервер звіряє відповіді з тими самими схемами `@sergeant/shared`
// (`ProductContribution*Schema`, `AnalyzeLabelResponseSchema`) перед
// `res.json()`; тут клієнт тримає їх форму. Видача не несе автора внеску.

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PactV4 } from "@pact-foundation/pact";

import { createHttpClient } from "../../httpClient";
import { createNutritionEndpoints } from "../../endpoints/nutrition";
import { CONTRACT_SUITE_OPTIONS, createPact } from "./_pact";

const MILK = {
  name: "Молоко 2,5%",
  brand: "Галичина",
  kcal_100g: 53,
  protein_100g: 2.8,
  fat_100g: 2.5,
  carbs_100g: 4.7,
};

describe("contract @ product contributions", CONTRACT_SUITE_OPTIONS, () => {
  let pact: PactV4;
  beforeAll(() => {
    pact = createPact();
  });
  afterAll(() => {});

  it("PUT: внесок збережено, відповідь несе ключ версії", async () => {
    await pact
      .addInteraction()
      .given("authenticated user-pact-001")
      .uponReceiving("a PUT /api/nutrition/contributions/:barcode request")
      .withRequest(
        "PUT",
        "/api/v1/nutrition/contributions/4820222760249",
        (req) => {
          req.headers({
            accept: "application/json",
            "content-type": "application/json",
          });
          req.jsonBody(MILK);
        },
      )
      .willRespondWith(200, (res) => {
        res.headers({ "content-type": "application/json" });
        res.jsonBody({ ok: true, versionKey: "53|2.8|2.5|4.7" });
      })
      .executeTest(async (mockServer) => {
        const nutrition = createNutritionEndpoints(
          createHttpClient({ baseUrl: mockServer.url }),
        );
        const out = await nutrition.saveContribution("4820222760249", MILK);
        expect(out).toEqual({ ok: true, versionKey: "53|2.8|2.5|4.7" });
      });
  });

  it("report: скаргу записано, версія ще видима", async () => {
    await pact
      .addInteraction()
      .given(
        "authenticated user-pact-001; shared base has a version for 4820222760249",
      )
      .uponReceiving(
        "a POST /api/nutrition/contributions/:barcode/report request",
      )
      .withRequest(
        "POST",
        "/api/v1/nutrition/contributions/4820222760249/report",
        (req) => {
          req.headers({
            accept: "application/json",
            "content-type": "application/json",
          });
          req.jsonBody({});
        },
      )
      .willRespondWith(200, (res) => {
        res.headers({ "content-type": "application/json" });
        res.jsonBody({ ok: true, hidden: false });
      })
      .executeTest(async (mockServer) => {
        const nutrition = createNutritionEndpoints(
          createHttpClient({ baseUrl: mockServer.url }),
        );
        const out = await nutrition.reportContribution("4820222760249");
        expect(out).toEqual({ ok: true, hidden: false });
      });
  });

  it("analyze-label: значення на 100 г, null там, де не видно", async () => {
    const label = {
      name: "Йогурт",
      brand: null,
      kcal_100g: 77,
      protein_100g: 3.2,
      fat_100g: 1.5,
      carbs_100g: 12,
      fiber_100g: null,
      sugars_100g: 11,
      saturatedFat_100g: null,
      salt_100g: 0.1,
    };
    const image = "A".repeat(120);
    await pact
      .addInteraction()
      .given("authenticated user-pact-001; label quota available")
      .uponReceiving("a POST /api/nutrition/analyze-label request")
      .withRequest("POST", "/api/v1/nutrition/analyze-label", (req) => {
        req.headers({
          accept: "application/json",
          "content-type": "application/json",
        });
        req.jsonBody({ image_base64: image, mime_type: "image/jpeg" });
      })
      .willRespondWith(200, (res) => {
        res.headers({ "content-type": "application/json" });
        res.jsonBody({ isLabel: true, label });
      })
      .executeTest(async (mockServer) => {
        const nutrition = createNutritionEndpoints(
          createHttpClient({ baseUrl: mockServer.url }),
        );
        const out = await nutrition.analyzeLabel({
          image_base64: image,
          mime_type: "image/jpeg",
        });
        expect(out.isLabel).toBe(true);
        expect(out.label?.kcal_100g).toBe(77);
        expect(out.label?.fiber_100g).toBeNull();
      });
  });
});
