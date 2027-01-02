// Status: Active.
import { getTableConfig, PgDialect } from "drizzle-orm/pg-core";
import { SQL } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { genericFoods } from "../pg/genericFoods.js";

describe("Postgres: базовий каталог їжі (міграція 124)", () => {
  const config = getTableConfig(genericFoods);

  it("індексує нормалізовані назви й синоніми для пошуку", () => {
    const name = config.indexes.find(
      (entry) => entry.config.name === "generic_foods_name_trgm_idx",
    );
    const aliases = config.indexes.find(
      (entry) => entry.config.name === "generic_foods_aliases_idx",
    );
    expect(name?.config.method).toBe("gin");
    expect(aliases?.config.method).toBe("gin");
    const expression = name?.config.columns[0];
    expect(
      expression instanceof SQL && new PgDialect().sqlToQuery(expression).sql,
    ).toMatch(/"name_norm" gin_trgm_ops$/);
    expect(aliases?.config.columns).toMatchObject([{ name: "aliases" }]);
    expect(genericFoods.aliases).toMatchObject({
      notNull: true,
      hasDefault: true,
    });
  });

  it("рахує відхилення калорійності з необовʼязковим внеском алкоголю", () => {
    expect(genericFoods.slug.primary).toBe(true);
    expect(genericFoods.protein100g.notNull).toBe(true);
    expect(genericFoods.alcoholG.notNull).toBe(false);
    expect(genericFoods.defaultGrams.default).toBe(100);
    const generated = genericFoods.atwaterDeltaKcal.generated;
    expect(generated).toMatchObject({ type: "always", mode: "stored" });
    const expression = generated?.as;
    expect(
      expression instanceof SQL &&
        new PgDialect().sqlToQuery(expression).sql.replace(/\s+/g, " "),
    ).toBe(
      "kcal_100g::double precision - (4 * protein_100g::double precision + 9 * fat_100g::double precision + 4 * carbs_100g::double precision + 7 * COALESCE(alcohol_g, 0)::double precision)",
    );
  });
});
