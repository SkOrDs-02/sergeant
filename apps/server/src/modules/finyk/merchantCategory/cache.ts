/**
 * Шар БД спільного кешу рішень моделі про категорію мерчанта (етап 2 спеки
 * `docs/work/specs/finyk-smart-categorization.md`, таблиця
 * `finyk_merchant_category_cache`, міграція 186).
 *
 * AI-DANGER: у таблиці немає посилання на користувача, суми чи операції, і
 * цей модуль їх не приймає: жодна функція тут не бере `userId`. Ключ це
 * нормалізоване імʼя мерчанта (`normalizeMerchantKey`), не опис операції.
 * Дзеркала таблиці (читання всіх рядків) немає свідомо.
 */
import { query } from "../../../db.js";

export type MerchantCategorySource = "ai" | "human";

export interface MerchantCacheEntry {
  merchantKey: string;
  categoryId: string;
  confidence: number;
  source: MerchantCategorySource;
}

interface CacheRow {
  merchant_key: string;
  category_id: string;
  confidence: number | string;
  source: MerchantCategorySource;
}

/** Знайти рішення за ключами; відсутні у відповідь не потрапляють. */
export async function lookupMerchantCategories(
  merchantKeys: readonly string[],
  catalogVersion: number,
): Promise<Map<string, MerchantCacheEntry>> {
  const out = new Map<string, MerchantCacheEntry>();
  if (merchantKeys.length === 0) return out;
  const { rows } = await query<CacheRow>(
    `SELECT merchant_key, category_id, confidence, source
       FROM finyk_merchant_category_cache
      WHERE catalog_version = $1
        AND merchant_key = ANY($2::text[])`,
    [catalogVersion, [...merchantKeys]],
    { op: "finyk_merchant_category_cache.lookup" },
  );
  for (const row of rows) {
    out.set(row.merchant_key, {
      merchantKey: row.merchant_key,
      categoryId: row.category_id,
      confidence: Number(row.confidence),
      source: row.source,
    });
  }
  return out;
}

/** Чи є рядок за ключем (між запитами: не питати модель удруге). */
export async function merchantCategoryExists(
  merchantKey: string,
  catalogVersion: number,
): Promise<boolean> {
  const { rows } = await query<{ one: number }>(
    `SELECT 1 AS one FROM finyk_merchant_category_cache
      WHERE merchant_key = $1 AND catalog_version = $2`,
    [merchantKey, catalogVersion],
    { op: "finyk_merchant_category_cache.exists" },
  );
  return rows.length > 0;
}

export interface MerchantAiResolution {
  merchantKey: string;
  catalogVersion: number;
  categoryId: string;
  confidence: number;
  /** Сира відповідь моделі для ревʼю людиною. */
  modelResponse: Record<string, unknown>;
}

/**
 * Записати відповідь моделі. `ON CONFLICT DO NOTHING`: наявне рішення
 * (паралельний запис чи правка людини) машинне не перезаписує. `true`, коли
 * рядок справді вставлено.
 */
export async function storeMerchantAiResolution(
  r: MerchantAiResolution,
): Promise<boolean> {
  const { rows } = await query<{ merchant_key: string }>(
    `INSERT INTO finyk_merchant_category_cache
            (merchant_key, catalog_version, category_id, confidence, source, model_response)
     VALUES ($1, $2, $3, $4, 'ai', $5::jsonb)
     ON CONFLICT (merchant_key, catalog_version) DO NOTHING
     RETURNING merchant_key`,
    [
      r.merchantKey,
      r.catalogVersion,
      r.categoryId,
      r.confidence,
      JSON.stringify(r.modelResponse),
    ],
    { op: "finyk_merchant_category_cache.store_ai" },
  );
  return rows.length > 0;
}
