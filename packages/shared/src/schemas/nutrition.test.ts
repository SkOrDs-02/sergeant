import { describe, expect, it } from "vitest";
import {
  BarcodeProductSchema,
  BarcodeLookupSuccessSchema,
  BarcodeLookupErrorSchema,
  FoodSearchProductSchema,
  FoodSearchSuccessSchema,
  FoodSearchErrorSchema,
  PantryCategoryMirrorResponseSchema,
  PantryCategoryResolveEntrySchema,
  PantryCategoryResolveResponseSchema,
} from "./nutrition";
import {
  PANTRY_CATEGORY_NAME_MAX_LEN,
  PANTRY_CATEGORY_RESOLVE_MAX_NAMES,
  PantryCategoryMirrorQuerySchema,
  PantryCategoryResolveSchema,
} from "./api";

describe("BarcodeProductSchema", () => {
  it("accepts a fully-populated OFF product", () => {
    const parsed = BarcodeProductSchema.parse({
      name: "Milk 2%",
      brand: "Yagotynske",
      kcal_100g: 52,
      protein_100g: 3.4,
      fat_100g: 2,
      carbs_100g: 4.8,
      servingSize: "250 ml",
      servingGrams: 250,
      source: "off",
    });
    expect(parsed.brand).toBe("Yagotynske");
    expect(parsed.partial).toBeUndefined();
  });

  it("accepts null for every nullable field except enum", () => {
    const parsed = BarcodeProductSchema.parse({
      name: "Unknown",
      brand: null,
      kcal_100g: null,
      protein_100g: null,
      fat_100g: null,
      carbs_100g: null,
      servingSize: null,
      servingGrams: null,
      source: "upcitemdb",
      partial: true,
    });
    expect(parsed.brand).toBeNull();
    expect(parsed.partial).toBe(true);
  });

  it("accepts a Silpo-sourced product (fourth cascade source, connected-user-only)", () => {
    const parsed = BarcodeProductSchema.parse({
      name: "Молоко Сільпо 2.5%",
      brand: "Сільпо",
      kcal_100g: 60,
      protein_100g: 3.2,
      fat_100g: 2.5,
      carbs_100g: 4.8,
      servingSize: "900 мл",
      // "мл" is not a mass unit — the server emits null grams alongside the
      // raw display string (see apps/server/src/modules/silpo/foodSource.ts).
      servingGrams: null,
      source: "silpo",
    });
    expect(parsed.source).toBe("silpo");
    expect(parsed.partial).toBeUndefined();
  });

  it("accepts a partial Silpo product (name-only, `partial: true` like UPCitemdb)", () => {
    const parsed = BarcodeProductSchema.parse({
      name: "Товар без КБЖВ",
      brand: null,
      kcal_100g: null,
      protein_100g: null,
      fat_100g: null,
      carbs_100g: null,
      servingSize: null,
      servingGrams: null,
      source: "silpo",
      partial: true,
    });
    expect(parsed.source).toBe("silpo");
    expect(parsed.partial).toBe(true);
  });

  it("rejects an empty name", () => {
    expect(() =>
      BarcodeProductSchema.parse({
        name: "",
        brand: null,
        kcal_100g: null,
        protein_100g: null,
        fat_100g: null,
        carbs_100g: null,
        servingSize: null,
        servingGrams: null,
        source: "off",
      }),
    ).toThrow();
  });

  it("rejects an unknown source value", () => {
    expect(() =>
      BarcodeProductSchema.parse({
        name: "Milk",
        brand: null,
        kcal_100g: null,
        protein_100g: null,
        fat_100g: null,
        carbs_100g: null,
        servingSize: null,
        servingGrams: null,
        source: "barcoo",
      }),
    ).toThrow();
  });

  it("rejects undefined for a nullable field (guards against implicit absent)", () => {
    expect(() =>
      BarcodeProductSchema.parse({
        name: "Milk",
        // brand intentionally omitted
        kcal_100g: null,
        protein_100g: null,
        fat_100g: null,
        carbs_100g: null,
        servingSize: null,
        servingGrams: null,
        source: "off",
      }),
    ).toThrow();
  });
});

describe("BarcodeLookupSuccessSchema", () => {
  it("wraps a valid product in `product`", () => {
    const parsed = BarcodeLookupSuccessSchema.parse({
      product: {
        name: "Milk",
        brand: null,
        kcal_100g: 50,
        protein_100g: 3,
        fat_100g: 2,
        carbs_100g: 5,
        servingSize: null,
        servingGrams: null,
        source: "usda",
      },
    });
    expect(parsed.product.name).toBe("Milk");
  });

  it("rejects a missing product envelope (server must never send just a bare product)", () => {
    expect(() =>
      BarcodeLookupSuccessSchema.parse({
        name: "Milk",
      }),
    ).toThrow();
  });
});

describe("BarcodeLookupErrorSchema", () => {
  it("requires a non-empty error string", () => {
    expect(
      BarcodeLookupErrorSchema.parse({ error: "Продукт не знайдено" }).error,
    ).toBe("Продукт не знайдено");
    expect(() => BarcodeLookupErrorSchema.parse({ error: "" })).toThrow();
  });
});

describe("FoodSearchProductSchema", () => {
  const VALID = {
    id: "off_482",
    name: "Banana",
    brand: null,
    source: "off" as const,
    per100: { kcal: 89, protein_g: 1.1, fat_g: 0.3, carbs_g: 22.8 },
    defaultGrams: 100,
  };

  it("accepts a fully-populated OFF row", () => {
    const parsed = FoodSearchProductSchema.parse({
      ...VALID,
      brand: "Chiquita",
    });
    expect(parsed.brand).toBe("Chiquita");
    expect(parsed.per100.kcal).toBe(89);
  });

  it("accepts null brand (USDA entries never carry one)", () => {
    const parsed = FoodSearchProductSchema.parse({
      ...VALID,
      source: "usda",
      id: "usda_173944",
    });
    expect(parsed.brand).toBeNull();
  });

  it("accepts a Silpo-sourced row (fourth cascade source, connected-user-only)", () => {
    const parsed = FoodSearchProductSchema.parse({
      id: "silpo_4820000000017",
      name: "Молоко Сільпо 2.5%",
      brand: "Сільпо",
      source: "silpo",
      per100: { kcal: 60, protein_g: 3.2, fat_g: 2.5, carbs_g: 4.8 },
      defaultGrams: 100,
    });
    expect(parsed.source).toBe("silpo");
  });

  it("rejects an empty name", () => {
    expect(() =>
      FoodSearchProductSchema.parse({ ...VALID, name: "" }),
    ).toThrow();
  });

  it("rejects unknown source (`off` / `usda` / `silpo` only)", () => {
    expect(() =>
      FoodSearchProductSchema.parse({ ...VALID, source: "upcitemdb" }),
    ).toThrow();
  });

  it("rejects null macros — server always fills with zero", () => {
    expect(() =>
      FoodSearchProductSchema.parse({
        ...VALID,
        per100: { kcal: null, protein_g: 0, fat_g: 0, carbs_g: 0 },
      }),
    ).toThrow();
  });

  it("rejects undefined brand (guards against implicit absent)", () => {
    const { brand: _brand, ...rest } = VALID;
    void _brand;
    expect(() => FoodSearchProductSchema.parse(rest)).toThrow();
  });
});

describe("FoodSearchSuccessSchema", () => {
  it("wraps an array of valid rows in `products`", () => {
    const parsed = FoodSearchSuccessSchema.parse({
      products: [
        {
          id: "off_1",
          name: "Apple",
          brand: null,
          source: "off",
          per100: { kcal: 52, protein_g: 0.3, fat_g: 0.2, carbs_g: 13.8 },
          defaultGrams: 100,
        },
      ],
    });
    expect(parsed.products).toHaveLength(1);
  });

  it("accepts an empty products array (`{}` vs `{ products: [] }` distinction matters)", () => {
    expect(FoodSearchSuccessSchema.parse({ products: [] }).products).toEqual(
      [],
    );
    expect(() => FoodSearchSuccessSchema.parse({})).toThrow();
  });
});

describe("FoodSearchErrorSchema", () => {
  it("requires a non-empty error string", () => {
    expect(
      FoodSearchErrorSchema.parse({
        error: "Сервіс недоступний (таймаут)",
      }).error,
    ).toMatch(/таймаут/);
    expect(() => FoodSearchErrorSchema.parse({ error: "" })).toThrow();
  });
});

describe("спільний кеш категорій комори (фаза Б)", () => {
  it("resolve: приймає 1..30 назв і обрізає пробіли", () => {
    expect(
      PantryCategoryResolveSchema.parse({ names: ["  Нут  ", "Горох"] }).names,
    ).toEqual(["Нут", "Горох"]);
    expect(
      PantryCategoryResolveSchema.safeParse({
        names: Array.from(
          { length: PANTRY_CATEGORY_RESOLVE_MAX_NAMES },
          (_, i) => `т${i}`,
        ),
      }).success,
    ).toBe(true);
  });

  it.each([
    ["порожній масив", { names: [] }],
    ["31 назва", { names: Array.from({ length: 31 }, (_, i) => `т${i}`) }],
    ["порожня назва", { names: ["  "] }],
    [
      "задовга назва",
      { names: ["я".repeat(PANTRY_CATEGORY_NAME_MAX_LEN + 1)] },
    ],
  ])("resolve відхиляє: %s", (_label, body) => {
    expect(PantryCategoryResolveSchema.safeParse(body).success).toBe(false);
  });

  it("resolve не приймає зайвих полів користувача: вони відкидаються мовчки", () => {
    const parsed = PantryCategoryResolveSchema.parse({
      names: ["Нут"],
      userId: "u1",
    });
    expect(parsed).toEqual({ names: ["Нут"] });
  });

  it("mirror query: дефолти й coerce з рядків", () => {
    expect(PantryCategoryMirrorQuerySchema.parse({})).toEqual({
      afterMs: 0,
      afterName: "",
      limit: 200,
    });
    expect(
      PantryCategoryMirrorQuerySchema.parse({
        afterMs: "1764583260456",
        limit: "50",
      }),
    ).toMatchObject({ afterMs: 1764583260456, limit: 50 });
    expect(
      PantryCategoryMirrorQuerySchema.safeParse({ limit: "0" }).success,
    ).toBe(false);
    expect(
      PantryCategoryMirrorQuerySchema.safeParse({ afterMs: "-5" }).success,
    ).toBe(false);
  });

  it("відповідь резолву розрізняє три статуси за дискримінантом", () => {
    for (const entry of [
      {
        status: "resolved",
        name: "Нут",
        nameNorm: "нут",
        categoryId: "legumes",
        source: "ai",
      },
      { status: "pending", name: "Нут", nameNorm: "нут" },
      { status: "skipped", name: "1", nameNorm: "1" },
    ]) {
      expect(PantryCategoryResolveEntrySchema.safeParse(entry).success).toBe(
        true,
      );
    }
    // resolved без категорії це не resolved.
    expect(
      PantryCategoryResolveEntrySchema.safeParse({
        status: "resolved",
        name: "Нут",
        nameNorm: "нут",
      }).success,
    ).toBe(false);
    expect(
      PantryCategoryResolveResponseSchema.safeParse({
        catalogVersion: 1,
        entries: [],
      }).success,
    ).toBe(true);
  });

  it("дзеркало: resolvedAtMs це число, nextCursor може бути null", () => {
    const ok = PantryCategoryMirrorResponseSchema.safeParse({
      catalogVersion: 1,
      entries: [
        {
          nameNorm: "нут",
          categoryId: "legumes",
          source: "human",
          resolvedAtMs: 1764583260456,
        },
      ],
      nextCursor: null,
    });
    expect(ok.success).toBe(true);
    const bad = PantryCategoryMirrorResponseSchema.safeParse({
      catalogVersion: 1,
      entries: [
        {
          nameNorm: "нут",
          categoryId: "legumes",
          source: "human",
          resolvedAtMs: "1764583260456",
        },
      ],
      nextCursor: null,
    });
    expect(bad.success).toBe(false);
  });
});
