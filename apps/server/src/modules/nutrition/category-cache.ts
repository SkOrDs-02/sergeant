/**
 * Спільний кеш рішень моделі про категорію товару комори (фаза Б спеки
 * `docs/work/specs/pantry-categorization-ai.md`).
 *
 *  - `POST /api/nutrition/category-cache/resolve`: клієнт питає про назви, які
 *    не вирішив корпус (`basisNeedsModel` у `@sergeant/nutrition-domain`).
 *    Знайдене повертаємо одразу й зараховуємо зустріч; відсутнє ставимо в
 *    асинхронну чергу моделі й повертаємо `pending`. Моделі відповідь не
 *    чекає ніколи (§1, рівень 3 не на шляху рендера).
 *  - `GET /api/nutrition/category-cache`: сторінка дзеркала, щоб після першої
 *    синхронізації рівень 2 працював офлайн.
 *
 * Роутер ставить сесію й ліміти; AI-квоту НЕ списує (див. `pantryCategoryResolver`).
 * Кеш спільний і без посилань на користувача, тож `req.user` тут не читається.
 */
import type { Request, Response } from "express";
import { buildProductSearchKey } from "@sergeant/shared";
import { PANTRY_CATALOG_VERSION } from "@sergeant/shared/data/pantryCategories";
import {
  PantryCategoryMirrorQuerySchema,
  PantryCategoryMirrorResponseSchema,
  PantryCategoryResolveResponseSchema,
  PantryCategoryResolveSchema,
  type PantryCategoryResolveEntry,
} from "@sergeant/shared/schemas";
import { parseBody, parseQuery } from "../../http/validate.js";
import { logger } from "../../obs/logger.js";
import { lookupAndCount, readMirrorPage } from "./pantryCategoryCache.js";
import { getPantryCategoryResolver } from "./pantryCategoryResolver.js";

/** У назві без жодної літери («123», «%%») категорії нема, модель не питаємо. */
const HAS_LETTER = /\p{L}/u;

export async function resolveCategoryCacheHandler(
  req: Request,
  res: Response,
): Promise<void> {
  const { names } = parseBody(PantryCategoryResolveSchema, req);

  const keyed = names.map((name) => ({
    name,
    nameNorm: buildProductSearchKey(name),
  }));
  const askable = [
    ...new Set(
      keyed.filter((k) => HAS_LETTER.test(k.nameNorm)).map((k) => k.nameNorm),
    ),
  ];

  const hits = await lookupAndCount(askable, PANTRY_CATALOG_VERSION);

  const resolver = getPantryCategoryResolver();
  for (const nameNorm of askable) {
    if (!hits.has(nameNorm)) resolver.schedule(nameNorm);
  }

  const entries: PantryCategoryResolveEntry[] = keyed.map(
    ({ name, nameNorm }) => {
      if (!HAS_LETTER.test(nameNorm)) {
        return { status: "skipped", name, nameNorm };
      }
      const hit = hits.get(nameNorm);
      if (hit) {
        return {
          status: "resolved",
          name,
          nameNorm,
          categoryId: hit.categoryId,
          source: hit.source,
        };
      }
      return { status: "pending", name, nameNorm };
    },
  );

  // Назви в лог не пишемо (Hard Rule #21, §7 спеки): лише кількості.
  logger.info({
    msg: "pantry_category.resolve",
    asked: askable.length,
    hits: hits.size,
    pending: entries.filter((e) => e.status === "pending").length,
  });

  res.status(200).json(
    PantryCategoryResolveResponseSchema.parse({
      catalogVersion: PANTRY_CATALOG_VERSION,
      entries,
    }),
  );
}

export async function mirrorCategoryCacheHandler(
  req: Request,
  res: Response,
): Promise<void> {
  const { afterMs, afterName, limit } = parseQuery(
    PantryCategoryMirrorQuerySchema,
    req,
  );
  const page = await readMirrorPage(
    PANTRY_CATALOG_VERSION,
    { afterMs, afterName },
    limit,
  );
  res.status(200).json(
    PantryCategoryMirrorResponseSchema.parse({
      catalogVersion: PANTRY_CATALOG_VERSION,
      entries: page.entries,
      nextCursor: page.nextCursor,
    }),
  );
}
