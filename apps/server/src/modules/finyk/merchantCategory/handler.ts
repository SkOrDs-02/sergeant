/**
 * `POST /api/finyk/merchant-categories/resolve`: крок 5 каскаду категорій
 * (спека `docs/work/specs/finyk-smart-categorization.md`, етап 2).
 *
 * Клієнт питає про мерчантів, яких його каскад лишив «Іншим». Знайдене в
 * спільному кеші повертаємо одразу; відсутнє ставимо в фонову чергу моделі й
 * повертаємо `pending`. Моделі відповідь не чекає ніколи.
 *
 * Ключ рахує сервер (`normalizeMerchantKey`) тим самим кодом, що клієнт, тож
 * обидва бачать один ключ. Сервер ще раз проганяє детермінований каскад
 * (`getCategory` за описом і MCC): мерчант, якого ловлять слова чи MCC,
 * отримує `skipped` і моделі не коштує. Так старий клієнт із вужчим
 * каталогом не палить виклики на те, що вже вирішено.
 *
 * Кеш спільний і без посилань на користувача: `req.user` тут не читається.
 * AI-квоту не списує; ліміти ставить роутер.
 */
import type { Request, Response } from "express";
import {
  getCategory,
  MERCHANT_MODEL_CATALOG_VERSION,
  normalizeMerchantKey,
} from "@sergeant/finyk-domain/lib";
import {
  MerchantCategoryResolveResponseSchema,
  MerchantCategoryResolveSchema,
  type MerchantCategoryResolveEntry,
} from "@sergeant/shared/schemas";
import { parseBody } from "../../../http/validate.js";
import { logger } from "../../../obs/logger.js";
import { lookupMerchantCategories } from "./cache.js";
import { getMerchantCategoryResolver } from "./resolver.js";

/**
 * Ціна запиту для добового бакета: кількість мерчантів у валідному тілі.
 * Невалідне тіло коштує 1 і далі отримує 400.
 */
export function resolveMerchantsCost(req: Request): number {
  const parsed = MerchantCategoryResolveSchema.safeParse(req.body ?? {});
  return parsed.success ? parsed.data.merchants.length : 1;
}

export async function resolveMerchantCategoriesHandler(
  req: Request,
  res: Response,
): Promise<void> {
  const { merchants } = parseBody(MerchantCategoryResolveSchema, req);

  const keyed = merchants.map((m) => {
    const merchantKey = normalizeMerchantKey(m.description);
    const mcc = m.mcc ?? null;
    const askable =
      merchantKey !== "" && getCategory(m.description, mcc ?? 0).id === "other";
    return { merchantKey, description: m.description, mcc, askable };
  });

  const askableKeys = [
    ...new Set(keyed.filter((k) => k.askable).map((k) => k.merchantKey)),
  ];
  const hits = await lookupMerchantCategories(
    askableKeys,
    MERCHANT_MODEL_CATALOG_VERSION,
  );

  const resolver = getMerchantCategoryResolver();
  const scheduled = new Set<string>();
  for (const k of keyed) {
    if (!k.askable || hits.has(k.merchantKey) || scheduled.has(k.merchantKey))
      continue;
    scheduled.add(k.merchantKey);
    resolver.schedule(k.merchantKey, {
      description: k.description,
      mcc: k.mcc,
    });
  }

  const entries: MerchantCategoryResolveEntry[] = keyed.map((k) => {
    if (!k.askable) return { status: "skipped", merchantKey: k.merchantKey };
    const hit = hits.get(k.merchantKey);
    if (hit) {
      return {
        status: "resolved",
        merchantKey: k.merchantKey,
        categoryId: hit.categoryId,
        confidence: hit.confidence,
      };
    }
    return { status: "pending", merchantKey: k.merchantKey };
  });

  // Описи в лог не пишемо (Hard Rule #21): лише кількості.
  logger.info({
    msg: "finyk_merchant_category.resolve",
    asked: askableKeys.length,
    hits: hits.size,
    scheduled: scheduled.size,
  });

  res.status(200).json(
    MerchantCategoryResolveResponseSchema.parse({
      catalogVersion: MERCHANT_MODEL_CATALOG_VERSION,
      entries,
    }),
  );
}
