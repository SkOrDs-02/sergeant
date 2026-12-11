// @vitest-environment node
//
// Consumer contract: спільний кеш рішень моделі про категорію товару комори
// (фаза Б спеки `docs/work/specs/pantry-categorization-ai.md`).
//
//   POST /api/nutrition/category-cache/resolve  { names } -> { catalogVersion, entries }
//   GET  /api/nutrition/category-cache?afterMs&afterName&limit -> { catalogVersion, entries, nextCursor }
//
// Why this contract: клієнт застосовує відповідь мовчки (§8 спеки), тож дрейф
// форми не дає видимого збою, а лише тихо ламає групування комори. Три
// статуси `resolved | pending | skipped` розрізняє дискримінант `status`;
// `resolvedAtMs` це число (epoch мс), а не рядок і не bigint, бо за ним
// клієнт тримає курсор дельта-читання.
//
// Response types: `NutritionCategoryResolveResponse` і
// `NutritionCategoryMirrorResponse` виведені зі схем `@sergeant/shared`.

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

  it("mirror: сторінка з курсором, resolvedAtMs це число (nutrition persona)", async () => {
    await pact
      .addInteraction()
      .given(
        "authenticated user-pact-001; shared category cache has more rows after the cursor",
      )
      .uponReceiving("a GET /api/nutrition/category-cache first page request")
      .withRequest("GET", "/api/v1/nutrition/category-cache", (req) => {
        req.headers({ accept: "application/json" });
        req.query({ afterMs: "0", afterName: "", limit: "2" });
      })
      .willRespondWith(200, (res) => {
        res.headers({ "content-type": "application/json" });
        res.jsonBody({
          catalogVersion: 1,
          entries: [
            {
              nameNorm: "горох",
              categoryId: "legumes",
              source: "human",
              resolvedAtMs: 1764583200123,
            },
            {
              nameNorm: "нут",
              categoryId: "legumes",
              source: "ai",
              resolvedAtMs: 1764583260456,
            },
          ],
          nextCursor: { afterMs: 1764583260456, afterName: "нут" },
        });
      })
      .executeTest(async (mockServer) => {
        const http = createHttpClient({ baseUrl: mockServer.url });
        const nutrition = createNutritionEndpoints(http);
        const out = await nutrition.categoryCacheMirror({ limit: 2 });

        expect(out.entries).toHaveLength(2);
        expect(typeof out.entries[0]!.resolvedAtMs).toBe("number");
        expect(out.nextCursor).toEqual({
          afterMs: 1764583260456,
          afterName: "нут",
        });
      });
  });

  it("mirror: остання сторінка після курсора має nextCursor null (nutrition persona)", async () => {
    await pact
      .addInteraction()
      .given("authenticated user-pact-001; shared category cache is exhausted")
      .uponReceiving("a GET /api/nutrition/category-cache last page request")
      .withRequest("GET", "/api/v1/nutrition/category-cache", (req) => {
        req.headers({ accept: "application/json" });
        req.query({
          afterMs: "1764583260456",
          afterName: "нут",
          limit: "2",
        });
      })
      .willRespondWith(200, (res) => {
        res.headers({ "content-type": "application/json" });
        res.jsonBody({ catalogVersion: 1, entries: [], nextCursor: null });
      })
      .executeTest(async (mockServer) => {
        const http = createHttpClient({ baseUrl: mockServer.url });
        const nutrition = createNutritionEndpoints(http);
        const out = await nutrition.categoryCacheMirror({
          afterMs: 1764583260456,
          afterName: "нут",
          limit: 2,
        });

        expect(out.entries).toEqual([]);
        expect(out.nextCursor).toBeNull();
      });
  });
});
