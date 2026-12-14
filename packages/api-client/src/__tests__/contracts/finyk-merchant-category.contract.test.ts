// @vitest-environment node
//
// Consumer contract: крок 5 каскаду категорій Фініка, спільний кеш рішень
// моделі про мерчанта (етап 2 спеки
// `docs/work/specs/finyk-smart-categorization.md`).
//
//   POST /api/finyk/merchant-categories/resolve  { merchants } -> { catalogVersion, entries }
//
// Why this contract: клієнт застосовує відповідь мовчки (категорія з
// позначкою «авто» або підказка), тож дрейф форми не дає видимого збою, а
// лише тихо лишає операції в «Іншому». Три статуси розрізняє `status`.

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PactV4 } from "@pact-foundation/pact";

import { createHttpClient } from "../../httpClient";
import { createFinykEndpoints } from "../../endpoints/finyk";
import { CONTRACT_SUITE_OPTIONS, createPact } from "./_pact";

describe("contract @ finyk merchant category", CONTRACT_SUITE_OPTIONS, () => {
  let pact: PactV4;
  beforeAll(() => {
    pact = createPact();
  });
  afterAll(() => {});

  it("resolve: resolved, pending і skipped в порядку запиту (finyk persona)", async () => {
    const merchants = [
      { description: "ФОП Ковальчук Ірина", mcc: 7299 },
      { description: "ТОВ Лотос Плюс", mcc: null },
      { description: "12345" },
    ];
    await pact
      .addInteraction()
      .given(
        "authenticated user-pact-001; shared merchant category cache has 'фоп ковальчук ірина' and lacks 'тов лотос плюс'",
      )
      .uponReceiving(
        "a POST /api/finyk/merchant-categories/resolve request with three merchants",
      )
      .withRequest(
        "POST",
        "/api/v1/finyk/merchant-categories/resolve",
        (req) => {
          req.headers({
            accept: "application/json",
            "content-type": "application/json",
          });
          req.jsonBody({ merchants });
        },
      )
      .willRespondWith(200, (res) => {
        res.headers({ "content-type": "application/json" });
        res.jsonBody({
          catalogVersion: 1,
          entries: [
            {
              status: "resolved",
              merchantKey: "фоп ковальчук ірина",
              categoryId: "beauty",
              confidence: 0.86,
            },
            { status: "pending", merchantKey: "тов лотос плюс" },
            { status: "skipped", merchantKey: "" },
          ],
        });
      })
      .executeTest(async (mockServer) => {
        const http = createHttpClient({ baseUrl: mockServer.url });
        const finyk = createFinykEndpoints(http);
        const out = await finyk.resolveMerchantCategories({ merchants });

        expect(out.catalogVersion).toBe(1);
        expect(out.entries.map((e) => e.status)).toEqual([
          "resolved",
          "pending",
          "skipped",
        ]);
        const first = out.entries[0]!;
        if (first.status !== "resolved") throw new Error("expected resolved");
        expect(first.categoryId).toBe("beauty");
        expect(first.confidence).toBe(0.86);
        // Відповідь не несе нічого про користувача, суму чи операцію.
        expect(Object.keys(first).sort()).toEqual([
          "categoryId",
          "confidence",
          "merchantKey",
          "status",
        ]);
      });
  });
});
