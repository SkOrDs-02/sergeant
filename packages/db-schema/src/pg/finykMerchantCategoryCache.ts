import {
  check,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  real,
  smallint,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

/**
 * Postgres schema for `finyk_merchant_category_cache`.
 * Mirrors migrations `186_finyk_merchant_category_cache.sql` and
 * `191_finyk_merchant_cache_weak_attempts.sql`.
 *
 * AI-DANGER: таблиця СПІЛЬНА для всіх користувачів і не має (і не повинна
 * мати) жодного посилання на користувача: ані `user_id`, ані суми, дати чи id
 * операції (спека `finyk-smart-categorization`, етап 2). Знання про мерчанта
 * не має ставати знанням про людину.
 *
 * Ключ `(merchant_key, catalog_version)`: `merchant_key` рахує застосунок
 * (`normalizeMerchantKey`), `catalog_version` це
 * `MERCHANT_MODEL_CATALOG_VERSION` з `@sergeant/finyk-domain`. bigint-колонок
 * немає, коерсія Hard Rule #1 не потрібна.
 *
 * `check-schema-drift.mjs` CHECK-обмежень не звіряє: додаєш обмеження в SQL,
 * додавай і сюди.
 */
export const finykMerchantCategoryCache = pgTable(
  "finyk_merchant_category_cache",
  {
    merchantKey: text("merchant_key").notNull(),
    catalogVersion: integer("catalog_version").notNull(),

    /** Id категорії витрат або `other` (модель не знає, і це теж відповідь). */
    categoryId: text("category_id").notNull(),
    /** 0..1; клієнт ставить категорію сам від 0,8. */
    confidence: real().notNull(),
    /** `ai` (відповідь моделі) або `human`. */
    source: text().notNull(),
    /** Сира відповідь моделі для аудиту; клієнту не віддається. */
    modelResponse: jsonb("model_response"),
    resolvedAt: timestamp("resolved_at", {
      withTimezone: true,
      precision: 3,
    })
      .notNull()
      .defaultNow(),
    /**
     * Слабкі відповіді поспіль («Інше» або впевненість < 0,5; міграція 191).
     * Сильна відповідь скидає в 0; від 3 мерчанта більше не перепитуємо.
     */
    weakAttempts: smallint("weak_attempts").notNull().default(1),
  },
  (table) => [
    primaryKey({ columns: [table.merchantKey, table.catalogVersion] }),
    check(
      "finyk_merchant_category_cache_key_check",
      sql`char_length(btrim(${table.merchantKey})) BETWEEN 1 AND 200`,
    ),
    check(
      "finyk_merchant_category_cache_version_check",
      sql`${table.catalogVersion} >= 1`,
    ),
    check(
      "finyk_merchant_category_cache_category_check",
      sql`${table.categoryId} ~ '^[a-z][a-z_0-9]{1,31}$'`,
    ),
    check(
      "finyk_merchant_category_cache_confidence_check",
      sql`${table.confidence} >= 0 AND ${table.confidence} <= 1`,
    ),
    check(
      "finyk_merchant_category_cache_source_check",
      sql`${table.source} IN ('ai', 'human')`,
    ),
    check(
      "finyk_merchant_category_cache_weak_attempts_check",
      sql`${table.weakAttempts} >= 0`,
    ),
  ],
);
