// Status: Active.
import {
  check,
  index,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { user } from "./auth.js";

/**
 * Postgres schema for `product_contributions` and
 * `product_contribution_reports`. Mirrors migration
 * `188_product_contributions.sql`.
 *
 * AI-DANGER: `user_id` тут лише для голосування версій, скарг і
 * відкликання (спека `nutrition-shared-products.md`, Р7-Р8). У відповідь
 * `/api/barcode` він не потрапляє ніколи: видача анонімна.
 *
 * `check-schema-drift.mjs` CHECK-обмежень не звіряє: додаєш обмеження в SQL,
 * додавай і сюди.
 */
export const productContributions = pgTable(
  "product_contributions",
  {
    barcode: text().notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: text().notNull(),
    brand: text(),
    kcal100g: real("kcal_100g"),
    protein100g: real("protein_100g"),
    fat100g: real("fat_100g"),
    carbs100g: real("carbs_100g"),
    fiber100g: real("fiber_100g"),
    sugars100g: real("sugars_100g"),
    saturatedFat100g: real("saturated_fat_100g"),
    salt100g: real("salt_100g"),
    versionKey: text("version_key").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    withdrawnAt: timestamp("withdrawn_at", { withTimezone: true }),
  },
  (table) => [
    primaryKey({
      name: "product_contributions_pkey",
      columns: [table.barcode, table.userId],
    }),
    index("product_contributions_active_idx")
      .on(table.barcode, table.versionKey)
      .where(sql`${table.withdrawnAt} IS NULL`),
    index("product_contributions_user_idx").on(table.userId),
    check(
      "product_contributions_barcode_check",
      sql`${table.barcode} ~ '^[0-9]{8,14}$'`,
    ),
    check(
      "product_contributions_name_check",
      sql`char_length(btrim(${table.name})) BETWEEN 1 AND 200`,
    ),
    check(
      "product_contributions_version_check",
      sql`char_length(${table.versionKey}) BETWEEN 1 AND 100`,
    ),
    check(
      "product_contributions_kcal_check",
      sql`${table.kcal100g} IS NULL OR (${table.kcal100g} >= 0 AND ${table.kcal100g} <= 1000)`,
    ),
    check(
      "product_contributions_macros_check",
      sql.join(
        [
          table.protein100g,
          table.fat100g,
          table.carbs100g,
          table.fiber100g,
          table.sugars100g,
          table.saturatedFat100g,
          table.salt100g,
        ].map(
          (column) => sql`(${column} IS NULL OR ${column} BETWEEN 0 AND 100)`,
        ),
        sql` AND `,
      ),
    ),
  ],
);

export const productContributionReports = pgTable(
  "product_contribution_reports",
  {
    barcode: text().notNull(),
    versionKey: text("version_key").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    primaryKey({
      name: "product_contribution_reports_pkey",
      columns: [table.barcode, table.versionKey, table.userId],
    }),
    index("product_contribution_reports_user_idx").on(table.userId),
    check(
      "product_contribution_reports_barcode_check",
      sql`${table.barcode} ~ '^[0-9]{8,14}$'`,
    ),
  ],
);
