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
          carbs_100g: 12.044,
          sugars_100g: 11,
          salt_100g: "0,06",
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
        carbs_100g: 12.04,
        fiber_100g: null,
        sugars_100g: 11,
        saturatedFat_100g: null,
        salt_100g: 0.06,
      },
    });
  });

  it("кДж, прочитані як ккал, перераховуються, коли макроси це підтверджують", () => {
    // Сир кисломолочний 5%: «485 кДж (116 ккал)», Б 16, Ж 5, В 1,8.
    const out = normalizeLabelResult({
      isLabel: true,
      label: { kcal_100g: 485, protein_100g: 16, fat_100g: 5, carbs_100g: 1.8 },
    });
    expect(out.label?.kcal_100g).toBe(116);
  });

  it("кДж понад 1000 у полі ккал теж перераховуються", () => {
    // Хліб: «1046 кДж / 250 ккал», Б 8, Ж 3, В 47.
    const out = normalizeLabelResult({
      isLabel: true,
      label: { kcal_100g: 1046, protein_100g: 8, fat_100g: 3, carbs_100g: 47 },
    });
    expect(out.label?.kcal_100g).toBe(250);
  });

  it("ккал, що сходяться з макросами, не чіпаються", () => {
    const out = normalizeLabelResult({
      isLabel: true,
      label: {
        kcal_100g: 544,
        protein_100g: 6.4,
        fat_100g: 34.3,
        carbs_100g: 52.5,
      },
    });
    expect(out.label?.kcal_100g).toBe(544);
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
