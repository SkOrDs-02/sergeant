// @vitest-environment node
//
// Consumer contract: курс НБУ на дату для внесків і повернень валютних
// активів Фініка (спека `docs/work/specs/finyk-saved-fx-at-contribution.md`).
//
//   POST /api/finyk/nbu-rates  { pairs } -> { rates }
//
// Why this contract: клієнт кладе курс у запис внеску назавжди, і за ним
// рахується «Відкладено за місяць». Курс рядком (`"41.5"` з NUMERIC) чи
// дрейф назви поля тихо лишив би внески без курсу.

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PactV4 } from "@pact-foundation/pact";

import { createHttpClient } from "../../httpClient";
import { createFinykEndpoints } from "../../endpoints/finyk";
import { CONTRACT_SUITE_OPTIONS, createPact } from "./_pact";

describe("contract @ finyk nbu rates", CONTRACT_SUITE_OPTIONS, () => {
  let pact: PactV4;
  beforeAll(() => {
    pact = createPact();
  });
  afterAll(() => {});

  it("nbu-rates: курс числом і дата джерела, пара без курсу відсутня (finyk persona)", async () => {
    const pairs = [
      { currencyCode: 840 as const, date: "2026-03-08" },
      { currencyCode: 978 as const, date: "2026-03-10" },
    ];
    await pact
      .addInteraction()
      .given(
        "authenticated user-pact-001; nbu_fx_rate has 840 on 2026-03-08 from 2026-03-06 and lacks 978 on 2026-03-10",
      )
      .uponReceiving("a POST /api/finyk/nbu-rates request with two pairs")
      .withRequest("POST", "/api/v1/finyk/nbu-rates", (req) => {
        req.headers({
          accept: "application/json",
          "content-type": "application/json",
        });
        req.jsonBody({ pairs });
      })
      .willRespondWith(200, (res) => {
        res.headers({ "content-type": "application/json" });
        res.jsonBody({
          rates: [
            {
              currencyCode: 840,
              date: "2026-03-08",
              uahPerUnit: 41.5,
              sourceDate: "2026-03-06",
            },
          ],
        });
      })
      .executeTest(async (mockServer) => {
        const http = createHttpClient({ baseUrl: mockServer.url });
        const finyk = createFinykEndpoints(http);
        const out = await finyk.getNbuRates({ pairs });

        expect(out.rates).toHaveLength(1);
        const rate = out.rates[0]!;
        expect(rate.uahPerUnit).toBe(41.5);
        expect(typeof rate.uahPerUnit).toBe("number");
        expect(Object.keys(rate).sort()).toEqual([
          "currencyCode",
          "date",
          "sourceDate",
          "uahPerUnit",
        ]);
      });
  });
});
