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
import {
  isWeakMerchantModelDecision,
  MERCHANT_MODEL_MAX_WEAK_ATTEMPTS,
  MERCHANT_MODEL_WEAK_CONFIDENCE,
  MERCHANT_MODEL_WEAK_REASK_MS,
} from "@sergeant/finyk-domain/lib";
import { query } from "../../../db.js";

export type MerchantCategorySource = "ai" | "human";

export interface MerchantCacheEntry {
  merchantKey: string;
  categoryId: string;
  confidence: number;
  source: MerchantCategorySource;
  /** Коли рядок востаннє записано (мс). */
  resolvedAt: number;
  /** Слабкі відповіді поспіль (міграція 191). */
  weakAttempts: number;
}

interface CacheRow {
  merchant_key: string;
  category_id: string;
  confidence: number | string;
  source: MerchantCategorySource;
  resolved_at: Date | string;
  weak_attempts: number | string;
}

/** Знайти рішення за ключами; відсутні у відповідь не потрапляють. */
export async function lookupMerchantCategories(
  merchantKeys: readonly string[],
  catalogVersion: number,
): Promise<Map<string, MerchantCacheEntry>> {
  const out = new Map<string, MerchantCacheEntry>();
  if (merchantKeys.length === 0) return out;
  const { rows } = await query<CacheRow>(
    `SELECT merchant_key, category_id, confidence, source, resolved_at,
            weak_attempts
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
      resolvedAt: new Date(row.resolved_at).getTime(),
      weakAttempts: Number(row.weak_attempts),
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

function weakFlag(r: MerchantAiResolution): 0 | 1 {
  return isWeakMerchantModelDecision(r) ? 1 : 0;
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
            (merchant_key, catalog_version, category_id, confidence, source,
             model_response, weak_attempts)
     VALUES ($1, $2, $3, $4, 'ai', $5::jsonb, $6)
     ON CONFLICT (merchant_key, catalog_version) DO NOTHING
     RETURNING merchant_key`,
    [
      r.merchantKey,
      r.catalogVersion,
      r.categoryId,
      r.confidence,
      JSON.stringify(r.modelResponse),
      weakFlag(r),
    ],
    { op: "finyk_merchant_category_cache.store_ai" },
  );
  return rows.length > 0;
}

/**
 * Перезаписати застарілу слабку відповідь новою (перепитування, рішення
 * власника 2026-12-16). Умова в `WHERE` повторює перевірку застарілості:
 * правку людини (`source = 'human'`), свіжий рядок і вичерпані спроби запит
 * не чіпає, навіть якщо два процеси перепитали одночасно. Слабка відповідь
 * додає спробу, сильна скидає лічильник у 0. `true`, коли рядок оновлено.
 */
export async function refreshMerchantAiResolution(
  r: MerchantAiResolution,
): Promise<boolean> {
  const { rows } = await query<{ merchant_key: string }>(
    `UPDATE finyk_merchant_category_cache
        SET category_id = $3,
            confidence = $4,
            model_response = $5::jsonb,
            resolved_at = now(),
            weak_attempts = CASE WHEN $6 = 1 THEN weak_attempts + 1 ELSE 0 END
      WHERE merchant_key = $1
        AND catalog_version = $2
        AND source = 'ai'
        AND (category_id = 'other' OR confidence < $7)
        AND weak_attempts < $8
        AND resolved_at < now() - make_interval(secs => $9 / 1000.0)
     RETURNING merchant_key`,
    [
      r.merchantKey,
      r.catalogVersion,
      r.categoryId,
      r.confidence,
      JSON.stringify(r.modelResponse),
      weakFlag(r),
      MERCHANT_MODEL_WEAK_CONFIDENCE,
      MERCHANT_MODEL_MAX_WEAK_ATTEMPTS,
      MERCHANT_MODEL_WEAK_REASK_MS,
    ],
    { op: "finyk_merchant_category_cache.refresh_ai" },
  );
  return rows.length > 0;
}

/**
 * Чи пора перепитати рядок кешу: відповідь моделі (не людини), слабка,
 * старша за `MERCHANT_MODEL_WEAK_REASK_MS` і спроби ще не вичерпано.
 */
export function isStaleWeakEntry(e: MerchantCacheEntry, now: number): boolean {
  return (
    e.source === "ai" &&
    isWeakMerchantModelDecision(e) &&
    e.weakAttempts < MERCHANT_MODEL_MAX_WEAK_ATTEMPTS &&
    now - e.resolvedAt >= MERCHANT_MODEL_WEAK_REASK_MS
  );
}
