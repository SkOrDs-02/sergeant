/**
 * `POST /api/finyk/nbu-rates`: курс НБУ на дату для внесків і повернень
 * валютних активів (спека `docs/work/specs/finyk-saved-fx-at-contribution.md`).
 *
 * Клієнт кладе курс у запис події й далі його не перепитує. Пара без курсу
 * (НБУ недоступний, сьогоднішнього курсу ще немає) у відповіді відсутня:
 * клієнт спробує наступного разу. Курс публічний і однаковий для всіх, тож
 * `req.user` тут не читається; сесію й ліміти ставить роутер.
 */
import type { Request, Response } from "express";
import { toKyivISODate } from "@sergeant/shared";
import {
  NbuRatesRequestSchema,
  NbuRatesResponseSchema,
} from "@sergeant/shared/schemas";
import { parseBody } from "../../http/validate.js";
import { ValidationError } from "../../obs/errors.js";
import { getNbuRates, nbuRateKey } from "./nbuRate.js";

export async function nbuRatesHandler(
  req: Request,
  res: Response,
): Promise<void> {
  const { pairs } = parseBody(NbuRatesRequestSchema, req);
  const today = toKyivISODate(Date.now());
  if (pairs.some((p) => p.date > today)) {
    throw new ValidationError("Некоректні дані запиту", {
      cause: {
        details: [
          { path: "pairs", message: "Дата не може бути пізнішою за сьогодні" },
        ],
      },
    });
  }
  const found = await getNbuRates(pairs, { today });
  const seen = new Set<string>();
  const rates = [];
  for (const pair of pairs) {
    const key = nbuRateKey(pair.currencyCode, pair.date);
    const rate = found.get(key);
    if (!rate || seen.has(key)) continue;
    seen.add(key);
    rates.push({
      currencyCode: pair.currencyCode,
      date: pair.date,
      // `NUMERIC` з кешу вже зведено до number у `getNbuRates` (Hard Rule #1).
      uahPerUnit: Number(rate.uahPerUnit),
      sourceDate: rate.sourceDate,
    });
  }
  res.status(200).json(NbuRatesResponseSchema.parse({ rates }));
}
