/**
 * Спільний кеш рішень моделі про категорію товару комори (фаза Б спеки
 * `docs/work/specs/pantry-categorization-ai.md`).
 *
 *  - `POST /api/nutrition/category-cache/resolve`: клієнт питає про назви, де
 *    `basisNeedsModel(basis)` істинне (`@sergeant/nutrition-domain`): усе,
 *    крім меж власника (правило форми, поштучна межа корпусу) і порожньої
 *    назви. Рішення власника 2026-12-13: модель над корпусом.
 *    Знайдене повертаємо одразу й зараховуємо зустріч (крім опитів із
 *    `poll: true`); відсутнє ставимо в
 *    асинхронну чергу моделі й повертаємо `pending`. Моделі відповідь не
 *    чекає ніколи (§1, рівень 3 не на шляху рендера).
 *
 * Дзеркала кешу для офлайну НЕМАЄ свідомо: вільні назви несуть персональні
 * дані («Тест на вагітність»), і віддавати кожному користувачу назви всіх
 * інших не можна. Клієнт отримує лише відповідь на власні назви; офлайн
 * забезпечує локальний стор результатів його ж `resolve` (етап 2).
 *
 * Клієнт застосовує рішення кешу лише для тих самих назв: межі власника
 * (правило форми, поштучна межа корпусу) кеш не перекриває ніколи.
 *
 * Роутер ставить сесію й ліміти; AI-квоту НЕ списує (див. `pantryCategoryResolver`).
 * Кеш спільний і без посилань на користувача, тож `req.user` тут не читається.
 */
import type { Request, Response } from "express";
import { buildProductSearchKey } from "@sergeant/shared";
import { PANTRY_CATALOG_VERSION } from "@sergeant/shared/data/pantryCategories";
import {
  PantryCategoryResolveResponseSchema,
  PantryCategoryResolveSchema,
  type PantryCategoryResolveEntry,
} from "@sergeant/shared/schemas";
import { parseBody } from "../../http/validate.js";
import { logger } from "../../obs/logger.js";
import { lookupAndCount } from "./pantryCategoryCache.js";
import { getPantryCategoryResolver } from "./pantryCategoryResolver.js";

/** У назві без жодної літери («123», «%%») категорії нема, модель не питаємо. */
const HAS_LETTER = /\p{L}/u;

/**
 * Ціна запиту для добового бакета назв. Рахує лише тіло, що пройшло схему:
 * невалідний запит (31 назва, порожній рядок) коштує 1 і далі отримує 400 від
 * обробника, а не з'їдає з квоти стільки, скільки рядків у сирому тілі.
 */
export function resolveNamesCost(req: Request): number {
  const parsed = PantryCategoryResolveSchema.safeParse(req.body ?? {});
  return parsed.success ? parsed.data.names.length : 1;
}

export async function resolveCategoryCacheHandler(
  req: Request,
  res: Response,
): Promise<void> {
  const { names, poll } = parseBody(PantryCategoryResolveSchema, req);

  const keyed = names.map((name) => ({
    name,
    nameNorm: buildProductSearchKey(name),
  }));
  const askable = [
    ...new Set(
      keyed.filter((k) => HAS_LETTER.test(k.nameNorm)).map((k) => k.nameNorm),
    ),
  ];

  // `poll: true` (повторний опит після `pending`) лічильник зустрічей не
  // збільшує: це та сама зустріч, а не нова.
  const hits = await lookupAndCount(askable, PANTRY_CATALOG_VERSION, {
    countEncounter: poll !== true,
  });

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
