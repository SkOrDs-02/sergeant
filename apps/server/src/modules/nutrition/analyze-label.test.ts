import { describe, expect, it } from "vitest";
import { normalizeLabelResult } from "./analyze-label.js";

describe("normalizeLabelResult", () => {
  it("переносить поля на 100 г і кому як роздільник", () => {
    expect(
      normalizeLabelResult({
        isLabel: true,
        label: {
          name: " Йогурт ",
          brand: null,
          kcal_100g: 77,
          protein_100g: "3,2",
          fat_100g: 1.5,
          carbs_100g: 12.04,
          sugars_100g: 11,
        },
      }),
    ).toEqual({
      isLabel: true,
      label: {
        name: "Йогурт",
        brand: null,
        kcal_100g: 77,
        protein_100g: 3.2,
        fat_100g: 1.5,
        carbs_100g: 12,
        fiber_100g: null,
        sugars_100g: 11,
        saturatedFat_100g: null,
        salt_100g: null,
      },
    });
  });

  it("неможливе число стає null, а не валить відповідь", () => {
    const r = normalizeLabelResult({
      isLabel: true,
      label: { kcal_100g: 5000, protein_100g: -1, fat_100g: 2 },
    });
    expect(r.label?.kcal_100g).toBeNull();
    expect(r.label?.protein_100g).toBeNull();
    expect(r.label?.fat_100g).toBe(2);
  });

  it("не етикетка чи етикетка без жодного макроса: isLabel false", () => {
    expect(normalizeLabelResult({ isLabel: false })).toEqual({
      isLabel: false,
      label: null,
    });
    expect(
      normalizeLabelResult({ isLabel: true, label: { name: "Хліб" } }),
    ).toEqual({ isLabel: false, label: null });
  });
});
