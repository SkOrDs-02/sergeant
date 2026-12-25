// Читання курсів НБУ за датою: шар кешу й НБУ підмінено.
import type { Request, Response } from "express";
import { toKyivISODate } from "@sergeant/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { getNbuRates } = vi.hoisted(() => ({ getNbuRates: vi.fn() }));

vi.mock("./nbuRate.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./nbuRate.js")>()),
  getNbuRates,
}));

import { ValidationError } from "../../obs/errors.js";
import { nbuRateKey } from "./nbuRate.js";
import { nbuRatesHandler } from "./ratesHandler.js";

function makeRes() {
  const res = {
    statusCode: 0,
    body: undefined as unknown,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      this.body = payload;
      return this;
    },
  };
  return res as typeof res & Response;
}

const req = (body: unknown) => ({ body }) as unknown as Request;
const run = (body: unknown) => nbuRatesHandler(req(body), makeRes());

/** `days` днів від сьогодні за Києвом. */
function kyivDay(days: number): string {
  return toKyivISODate(Date.now() + days * 86_400_000);
}

beforeEach(() => {
  getNbuRates.mockReset();
  getNbuRates.mockResolvedValue(new Map());
});

describe("POST /api/finyk/nbu-rates", () => {
  it("віддає курс як number разом з датою джерела", async () => {
    getNbuRates.mockResolvedValue(
      new Map([
        [
          nbuRateKey(840, "2026-03-08"),
          { uahPerUnit: 41.5, sourceDate: "2026-03-06" },
        ],
      ]),
    );
    const res = makeRes();
    await nbuRatesHandler(
      req({ pairs: [{ currencyCode: 840, date: "2026-03-08" }] }),
      res,
    );
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({
      rates: [
        {
          currencyCode: 840,
          date: "2026-03-08",
          uahPerUnit: 41.5,
          sourceDate: "2026-03-06",
        },
      ],
    });
    expect(getNbuRates).toHaveBeenCalledWith(
      [{ currencyCode: 840, date: "2026-03-08" }],
      { today: kyivDay(0) },
    );
  });

  it("пара без курсу (збій НБУ) у відповіді відсутня, запит не падає", async () => {
    getNbuRates.mockResolvedValue(
      new Map([
        [
          nbuRateKey(978, "2026-03-10"),
          { uahPerUnit: 44.1, sourceDate: "2026-03-10" },
        ],
      ]),
    );
    const res = makeRes();
    await nbuRatesHandler(
      req({
        pairs: [
          { currencyCode: 840, date: "2026-03-10" },
          { currencyCode: 978, date: "2026-03-10" },
          { currencyCode: 978, date: "2026-03-10" },
        ],
      }),
      res,
    );
    expect(res.body).toEqual({
      rates: [
        {
          currencyCode: 978,
          date: "2026-03-10",
          uahPerUnit: 44.1,
          sourceDate: "2026-03-10",
        },
      ],
    });
  });

  it.each([985, 826, 756, 203])(
    "валюта ручного запису %i дозволена",
    async (code) => {
      getNbuRates.mockResolvedValue(
        new Map([
          [
            nbuRateKey(code, "2026-03-10"),
            { uahPerUnit: 11.2, sourceDate: "2026-03-10" },
          ],
        ]),
      );
      const res = makeRes();
      await nbuRatesHandler(
        req({ pairs: [{ currencyCode: code, date: "2026-03-10" }] }),
        res,
      );
      expect(res.body).toMatchObject({
        rates: [{ currencyCode: code, uahPerUnit: 11.2 }],
      });
    },
  );

  it("сьогоднішня дата за Києвом дозволена", async () => {
    const res = makeRes();
    await nbuRatesHandler(
      req({ pairs: [{ currencyCode: 840, date: kyivDay(0) }] }),
      res,
    );
    expect(res.body).toEqual({ rates: [] });
  });

  it.each([
    [
      "валюту поза переліком",
      { pairs: [{ currencyCode: 392, date: "2026-03-10" }] },
    ],
    ["гривню", { pairs: [{ currencyCode: 980, date: "2026-03-10" }] }],
    ["майбутню дату", { pairs: [{ currencyCode: 840, date: kyivDay(2) }] }],
    ["неіснуючу дату", { pairs: [{ currencyCode: 840, date: "2026-02-30" }] }],
    ["порожній список", { pairs: [] }],
    [
      "понад 14 різних дат",
      {
        pairs: Array.from({ length: 15 }, (_, i) => ({
          currencyCode: 840,
          date: `2026-03-${String(i + 1).padStart(2, "0")}`,
        })),
      },
    ],
  ])("відмовляє на %s і не ходить по курс", async (_name, body) => {
    await expect(run(body)).rejects.toBeInstanceOf(ValidationError);
    expect(getNbuRates).not.toHaveBeenCalled();
  });

  it("14 дат по дві валюти проходять", async () => {
    const pairs = Array.from({ length: 14 }, (_, i) => {
      const date = `2026-03-${String(i + 1).padStart(2, "0")}`;
      return [
        { currencyCode: 840, date },
        { currencyCode: 978, date },
      ];
    }).flat();
    await expect(run({ pairs })).resolves.toBeUndefined();
    expect(getNbuRates).toHaveBeenCalledTimes(1);
  });
});
