import {
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

/**
 * Postgres schema for `pantry_category_cache`.
 * Mirrors migration `184_pantry_category_cache.sql`.
 *
 * AI-DANGER: таблиця СПІЛЬНА для всіх користувачів і не має (і не повинна
 * мати) жодного посилання на користувача: ані `user_id`, ані id чека, ані
 * кількості (рішення founder-а 2026-09-01, спека `pantry-categorization-ai`
 * §3). Додати колонку-привʼязку означало б перетворити знання про товар на
 * знання про людину.
 *
 * Ключ `(name_norm, catalog_version)`: `name_norm` рахує застосунок
 * (`buildProductSearchKey`), `catalog_version` це `PANTRY_CATALOG_VERSION` з
 * `@sergeant/shared`. `encounters` це int4 (не bigint), тож коерсія Hard
 * Rule #1 не потрібна.
 *
 * `check-schema-drift.mjs` CHECK-обмежень не звіряє: додаєш обмеження в SQL,
 * додавай і сюди.
 */
export const pantryCategoryCache = pgTable(
  "pantry_category_cache",
  {
    nameNorm: text("name_norm").notNull(),
    catalogVersion: integer("catalog_version").notNull(),

    categoryId: text("category_id").notNull(),
    /** `ai` (відповідь моделі) або `human` (підтверджено людиною). */
    source: text().notNull(),
    /** Скільки разів назву зустріли; без памʼяті, ким саме. */
    encounters: integer().notNull().default(1),
    /** Сира відповідь моделі для аудиту кураторства (§3). */
    modelResponse: jsonb("model_response"),
    resolvedAt: timestamp("resolved_at", {
      withTimezone: true,
      precision: 3,
    })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.nameNorm, table.catalogVersion] }),
    index("pantry_category_cache_delta_idx").on(
      table.catalogVersion,
      table.resolvedAt,
      table.nameNorm,
    ),
    index("pantry_category_cache_promotion_idx")
      .on(table.catalogVersion, sql`${table.encounters} DESC`)
      .where(sql`${table.source} = 'ai'`),
    check(
      "pantry_category_cache_name_check",
      sql`char_length(btrim(${table.nameNorm})) BETWEEN 1 AND 200`,
    ),
    check(
      "pantry_category_cache_version_check",
      sql`${table.catalogVersion} >= 1`,
    ),
    check(
      "pantry_category_cache_category_check",
      sql`${table.categoryId} ~ '^[a-z][a-z_]{1,31}$'`,
    ),
    check(
      "pantry_category_cache_source_check",
      sql`${table.source} IN ('ai', 'human')`,
    ),
    check(
      "pantry_category_cache_encounters_check",
      sql`${table.encounters} >= 1`,
    ),
  ],
);
