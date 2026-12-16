/**
 * `POST /api/finyk/merchant-categories/resolve`: крок 5 каскаду категорій
 * (спека `docs/work/specs/finyk-smart-categorization.md`, етап 2).
 *
 * Клієнт питає про мерчантів, яких його каскад лишив «Іншим». Знайдене в
 * спільному кеші повертаємо одразу; відсутнє ставимо в фонову чергу моделі й
 * повертаємо `pending`. Моделі відповідь не чекає ніколи.
 *
 * Застаріла слабка відповідь (`isStaleWeakEntry`: «Інше» або < 0,5, старша
 * за 14 днів, менше трьох спроб) теж дає `pending` і йде на перепитування:
 * клієнт тримає своє попереднє рішення, доки не прийде нове (рішення
 * власника 2026-12-16).
 *
 * Ключ рахує сервер (`normalizeMerchantKey`) тим самим кодом, що клієнт, тож
 * обидва бачать один ключ. Сервер ще раз проганяє детермінований каскад
 * (`getCategory` за описом і MCC): мерчант, якого ловлять слова чи MCC,
 * отримує `skipped` і моделі не коштує. Так старий клієнт із вужчим
 * каталогом не палить виклики на те, що вже вирішено.
 *
 * Опис переказу з імʼям людини отримує `skipped` так само: спільний кеш
 * чужих імен не зберігає.
 *
 * Надходження (`kind: "income"`) питаються лише про платника-компанію чи ФОП
 * («Від: ТОВ …»), під ключем `in:…` (`incomePayerModelKey`), рішення
 * власника 2026-12-16.
 *
 * Кеш спільний і без посилань на користувача: `req.user` тут не читається.
 * AI-квоту не списує; ліміти ставить роутер.
 */
import type { Request, Response } from "express";
import {
  getCategory,
  getIncomeCategory,
  incomePayerModelKey,
  MERCHANT_MODEL_CATALOG_VERSION,
  normalizeMerchantKey,
} from "@sergeant/finyk-domain/lib";
import {
  MerchantCategoryResolveResponseSchema,
  MerchantCategoryResolveSchema,
  type MerchantCategoryResolveEntry,
} from "@sergeant/shared/schemas";
import { parseBody } from "../../../http/validate.js";
import { hasTransferParty } from "../../../lib/llmRedaction.js";
import { logger } from "../../../obs/logger.js";
import { isStaleWeakEntry, lookupMerchantCategories } from "./cache.js";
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
    if (m.kind === "income") {
      // Надходження: лише платник-компанія чи ФОП (ключ `in:…`), і лише коли
      // слова надходжень нічого не дали.
      const merchantKey = incomePayerModelKey(m.description);
      const askable =
        merchantKey !== "" &&
        !hasTransferParty(m.description) &&
        getIncomeCategory(m.description).id === "other-income";
      return { merchantKey, askable };
    }
    const merchantKey = normalizeMerchantKey(m.description);
    const mcc = m.mcc ?? null;
    // Переказ від людини чи людині («Від: Олена Ш.») не мерчант: ключ з
    // іменем не має осідати у спільному кеші й іти моделі (аудит M12).
    const askable =
      merchantKey !== "" &&
      !hasTransferParty(m.description) &&
      getCategory(m.description, mcc ?? 0).id === "other";
    return { merchantKey, askable };
  });

  const askableKeys = [
    ...new Set(keyed.filter((k) => k.askable).map((k) => k.merchantKey)),
  ];
  const hits = await lookupMerchantCategories(
    askableKeys,
    MERCHANT_MODEL_CATALOG_VERSION,
  );

  const now = Date.now();
  const stale = new Set<string>();
  for (const [key, hit] of hits) {
    if (isStaleWeakEntry(hit, now)) stale.add(key);
  }

  const resolver = getMerchantCategoryResolver();
  const scheduled = new Set<string>();
  for (const k of keyed) {
    if (!k.askable || scheduled.has(k.merchantKey)) continue;
    const refresh = stale.has(k.merchantKey);
    if (hits.has(k.merchantKey) && !refresh) continue;
    scheduled.add(k.merchantKey);
    // Модель бачить лише ключ, не опис (AI-DANGER у `model.ts`).
    if (refresh) resolver.schedule(k.merchantKey, { refresh: true });
    else resolver.schedule(k.merchantKey);
  }

  const entries: MerchantCategoryResolveEntry[] = keyed.map((k) => {
    if (!k.askable) return { status: "skipped", merchantKey: k.merchantKey };
    const hit = hits.get(k.merchantKey);
    if (hit && !stale.has(k.merchantKey)) {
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
    stale: stale.size,
    scheduled: scheduled.size,
  });

  res.status(200).json(
    MerchantCategoryResolveResponseSchema.parse({
      catalogVersion: MERCHANT_MODEL_CATALOG_VERSION,
      entries,
    }),
  );
}
