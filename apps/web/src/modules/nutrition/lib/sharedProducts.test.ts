/**
 * Status: Active
 * Last validated: 2026-12-14
 */
import { afterEach, describe, expect, it, vi } from "vitest";

const saveContribution = vi.fn();
const reportContribution = vi.fn();
vi.mock("@shared/api", async () => {
  const actual =
    await vi.importActual<typeof import("@shared/api")>("@shared/api");
  return {
    ...actual,
    nutritionApi: {
      saveContribution: (...a: unknown[]) => saveContribution(...a),
      reportContribution: (...a: unknown[]) => reportContribution(...a),
    },
  };
});

import { ApiError } from "@shared/api";
import {
  barcodeOfScannedFood,
  contributionFromFood,
  isShareableBarcode,
  reportSharedFood,
  shareFood,
} from "./sharedProducts";

const food = {
  name: " Йогурт ",
  brand: "",
  per100: { kcal: 60, protein_g: 5, fat_g: 1.5, carbs_g: 6 },
};

afterEach(() => vi.clearAllMocks());

describe("sharedProducts", () => {
  it("будує внесок на 100 г без порожньої марки", () => {
    expect(contributionFromFood(food)).toEqual({
      name: "Йогурт",
      brand: null,
      kcal_100g: 60,
      protein_100g: 5,
      fat_100g: 1.5,
      carbs_100g: 6,
    });
  });

  it("422 повертає текст сервера", async () => {
    saveContribution.mockRejectedValue(
      new ApiError({
        kind: "http",
        status: 422,
        message: "x",
        body: { error: "Калорії не сходяться" },
        url: "/api",
      }),
    );
    const res = await shareFood("4820000000001", food);
    expect(res).toEqual({
      ok: false,
      rejected: true,
      message: "Калорії не сходяться",
    });
  });

  it("збій мережі не вважається відхиленими даними", async () => {
    saveContribution.mockRejectedValue(new Error("offline"));
    const res = await shareFood("4820000000001", food);
    expect(res).toMatchObject({ ok: false, rejected: false });
  });

  it("ваговий код «2…» і сміття не діляться", () => {
    expect(isShareableBarcode("4820000000001")).toBe(true);
    expect(isShareableBarcode("2000000000017")).toBe(false);
    expect(isShareableBarcode("abc")).toBe(false);
    expect(isShareableBarcode(null)).toBe(false);
  });

  it("успішна скарга каже, чи версію сховано", async () => {
    reportContribution.mockResolvedValue({ ok: true, hidden: true });
    expect(await reportSharedFood("4820000000001")).toEqual({
      ok: true,
      hidden: true,
    });
  });

  it("штрихкод картки зі скану читається з id", () => {
    expect(barcodeOfScannedFood("barcode_4820000000001")).toBe("4820000000001");
    expect(barcodeOfScannedFood("food_1")).toBeNull();
  });
});
