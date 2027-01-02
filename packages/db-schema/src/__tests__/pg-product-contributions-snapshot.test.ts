// Status: Active.
import { getTableConfig, PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import { user } from "../pg/auth.js";
import {
  productContributionReports,
  productContributions,
} from "../pg/productContributions.js";

// Контракт міграції 188_product_contributions.sql, зокрема CHECK,
// які загальна перевірка розбіжностей схем поки не порівнює.
describe("Postgres: внески до каталогу продуктів", () => {
  const contribution = getTableConfig(productContributions);
  const report = getTableConfig(productContributionReports);

  it.each([
    { config: contribution, columns: ["barcode", "user_id"] },
    { config: report, columns: ["barcode", "version_key", "user_id"] },
  ])(
    "відрізняє внесок користувача від скарги на окрему версію (%#)",
    ({ config, columns }) => {
      expect(
        config.primaryKeys.map((key) => key.columns.map((c) => c.name)),
      ).toEqual([columns]);
      expect(config.foreignKeys).toHaveLength(1);
      const relation = config.foreignKeys[0]!;
      expect(relation.onDelete).toBe("cascade");
      expect(relation.reference().foreignTable).toBe(user);
      expect(relation.reference().columns.map((c) => c.name)).toEqual([
        "user_id",
      ]);
      expect(relation.reference().foreignColumns.map((c) => c.name)).toEqual([
        "id",
      ]);
    },
  );

  it("індексує за штрихкодом і версією лише невідкликані внески", () => {
    const active = contribution.indexes.find(
      (i) => i.config.name === "product_contributions_active_idx",
    );
    expect(
      active?.config.columns.map((c) => ("name" in c ? c.name : null)),
    ).toEqual(["barcode", "version_key"]);
    const predicate = active?.config.where;
    expect(predicate && new PgDialect().sqlToQuery(predicate).sql).toMatch(
      /"withdrawn_at" IS NULL$/,
    );
  });

  it("повторює обмеження довжин і числових діапазонів міграції", () => {
    expect(
      contribution.checks.map((constraint) => constraint.name).sort(),
    ).toEqual([
      "product_contributions_barcode_check",
      "product_contributions_kcal_check",
      "product_contributions_macros_check",
      "product_contributions_name_check",
      "product_contributions_version_check",
    ]);
    expect(report.checks.map((constraint) => constraint.name)).toEqual([
      "product_contribution_reports_barcode_check",
    ]);
    const dialect = new PgDialect();
    const rendered = Object.fromEntries(
      contribution.checks.map((constraint) => [
        constraint.name,
        dialect
          .sqlToQuery(constraint.value)
          .sql.replaceAll('"product_contributions".', ""),
      ]),
    );
    expect(rendered["product_contributions_kcal_check"]).toBe(
      '"kcal_100g" IS NULL OR ("kcal_100g" >= 0 AND "kcal_100g" <= 1000)',
    );
    expect(rendered["product_contributions_version_check"]).toBe(
      'char_length("version_key") BETWEEN 1 AND 100',
    );
    const macroColumns = [
      "protein",
      "fat",
      "carbs",
      "fiber",
      "sugars",
      "saturated_fat",
      "salt",
    ];
    expect(rendered["product_contributions_macros_check"]).toBe(
      macroColumns
        .map(
          (field) =>
            `("${field}_100g" IS NULL OR "${field}_100g" BETWEEN 0 AND 100)`,
        )
        .join(" AND "),
    );
  });
});
