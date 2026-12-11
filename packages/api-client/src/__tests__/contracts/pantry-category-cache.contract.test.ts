// @vitest-environment node
//
// Consumer contract: спільний кеш рішень моделі про категорію товару комори
// (фаза Б спеки `docs/work/specs/pantry-categorization-ai.md`).
//
//   POST /api/nutrition/category-cache/resolve  { names, poll? } -> { catalogVersion, entries }
//
// Why this contract: клієнт застосовує відповідь мовчки (§8 спеки), тож дрейф
// форми не дає видимого збою, а лише тихо ламає групування комори. Три
// статуси `resolved | pending | skipped` розрізняє дискримінант `status`.
// Дзеркала кешу немає свідомо: вільні назви несуть персональні дані.
//
// Response type: `NutritionCategoryResolveResponse` виведений зі схем
// `@sergeant/shared`.

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PactV4 } from "@pact-foundation/pact";

import { createHttpClient } from "../../httpClient";
import { createNutritionEndpoints } from "../../endpoints/nutrition";
import { CONTRACT_SUITE_OPTIONS, createPact } from "./_pact";

describe("contract @ pantry category cache", CONTRACT_SUITE_OPTIONS, () => {
  let pact: PactV4;
  beforeAll(() => {
    pact = createPact();
  });
  afterAll(() => {});

  it("resolve: resolved, pending і skipped в порядку запиту (nutrition persona)", async () => {
    await pact
      .addInteraction()
      .given(
        "authenticated user-pact-001; shared category cache has 'горох' (human) and lacks 'нут'",
      )
      .uponReceiving(
        "a POST /api/nutrition/category-cache/resolve request with three names",
      )
      .withRequest(
        "POST",
        "/api/v1/nutrition/category-cache/resolve",
        (req) => {
          req.headers({
            accept: "application/json",
            "content-type": "application/json",
          });
          req.jsonBody({ names: ["Горох", "Нут", "12345"] });
        },
      )
      .willRespondWith(200, (res) => {
        res.headers({ "content-type": "application/json" });
        res.jsonBody({
          catalogVersion: 1,
          entries: [
            {
              status: "resolved",
              name: "Горох",
              nameNorm: "горох",
              categoryId: "legumes",
              source: "human",
            },
            { status: "pending", name: "Нут", nameNorm: "нут" },
            { status: "skipped", name: "12345", nameNorm: "12345" },
          ],
        });
      })
      .executeTest(async (mockServer) => {
        const http = createHttpClient({ baseUrl: mockServer.url });
        const nutrition = createNutritionEndpoints(http);
        const out = await nutrition.resolveCategoryCache({
          names: ["Горох", "Нут", "12345"],
        });

        expect(out.catalogVersion).toBe(1);
        expect(out.entries.map((e) => e.status)).toEqual([
          "resolved",
          "pending",
          "skipped",
        ]);
        const first = out.entries[0]!;
        if (first.status !== "resolved") throw new Error("expected resolved");
        expect(first.categoryId).toBe("legumes");
        expect(first.source).toBe("human");
        // Відповідь не несе нічого про користувача чи кількість.
        expect(Object.keys(first).sort()).toEqual([
          "categoryId",
          "name",
          "nameNorm",
          "source",
          "status",
        ]);
      });
  });
});
