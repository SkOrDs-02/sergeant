import { describe, expect, it } from "vitest";
import {
  normalizeZakazBarcode,
  parseZakazEnergyKcal,
  parseZakazGrams,
} from "./zakaz.js";

// Форма картки з живого відповіді stores-api 2026-12-14 (лише потрібні поля).
const MILK = {
  product: {
    ean: "04820222760249",
    sku: "354304",
    title: "Молоко Галичина ультрапастеризоване 2,5% 950г",
    weight: 950,
    nutrition_facts: {
      ingredient_energy: "53.00ккал",
      ingredient_protein: "2.80г",
      ingredient_fat: "2.50г",
      ingredient_fats_saturated: "1.60г",
      ingredient_carbohydrates: "4.70г",
      ingredient_sugars: "4.70г",
      ingredient_salt: "0.10г",
    },
    producer: { trademark: "Галичина" },
  },
};

describe("normalizeZakazBarcode", () => {
  it("бере назву, марку і КБЖВ на 100 г", () => {
    expect(normalizeZakazBarcode(MILK)).toEqual({
      name: "Молоко Галичина ультрапастеризоване 2,5% 950г",
      brand: "Галичина",
      kcal_100g: 53,
      protein_100g: 2.8,
      fat_100g: 2.5,
      carbs_100g: 4.7,
      servingSize: null,
      servingGrams: null,
      source: "zakaz",
      imageUrl: null,
      nutrients: {
        fiber_100g: null,
        sugars_100g: 4.7,
        saturatedFat_100g: 1.6,
        salt_100g: 0.1,
        alcohol_100g: null,
      },
    });
  });

  it("заглушку невідомого коду (200, sku null, назва = код) читає як miss", () => {
    expect(
      normalizeZakazBarcode({
        product: {
          ean: "04820000000001",
          sku: null,
          title: "04820000000001",
          nutrition_facts: {},
        },
      }),
    ).toBeNull();
  });

  it("картку без жодного макроса не віддає", () => {
    expect(
      normalizeZakazBarcode({
        product: { ...MILK.product, nutrition_facts: {} },
      }),
    ).toBeNull();
  });

  it("порожня відповідь дає null", () => {
    expect(normalizeZakazBarcode(null)).toBeNull();
    expect(normalizeZakazBarcode({})).toBeNull();
  });
});

describe("parseZakazEnergyKcal", () => {
  it("ккал має перевагу над кДж", () => {
    expect(parseZakazEnergyKcal("222кДж/53ккал")).toBe(53);
  });
  it("лише кДж переводить у ккал", () => {
    expect(parseZakazEnergyKcal("418.4 кДж")).toBe(100);
  });
  it("кома як десятковий роздільник", () => {
    expect(parseZakazEnergyKcal("53,5 ккал")).toBe(53.5);
  });
  it("коми в обох числах і пробіл між тисячами", () => {
    expect(parseZakazEnergyKcal("1046,00кДж/250,00ккал")).toBe(250);
    expect(parseZakazEnergyKcal("1 046 кДж")).toBe(250);
  });
  it("сміття дає null", () => {
    expect(parseZakazEnergyKcal("н/д")).toBeNull();
    expect(parseZakazEnergyKcal(undefined)).toBeNull();
  });
});

describe("parseZakazGrams", () => {
  it("рядок із г і число", () => {
    expect(parseZakazGrams("2.80г")).toBe(2.8);
    expect(parseZakazGrams(3)).toBe(3);
  });
  it("відʼємне дає null", () => {
    expect(parseZakazGrams(-1)).toBeNull();
  });
});
