import { beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import type { Meal } from "@sergeant/nutrition-domain";

const { photoFeedback } = vi.hoisted(() => ({
  photoFeedback: vi.fn(async () => ({ stored: true })),
}));
vi.mock("@shared/api", () => ({ nutritionApi: { photoFeedback } }));

import {
  photoFeedbackItems,
  reportPhotoFeedback,
  sha256Hex,
} from "./photoFeedback";

function meal(over: Partial<Meal>): Meal {
  return {
    id: "m1",
    name: "Сирники",
    time: "09:00",
    mealType: "breakfast",
    label: "Сніданок",
    macros: { kcal: 420, protein_g: 28, fat_g: 18, carbs_g: 36 },
    source: "photo",
    macroSource: "photoAI",
    amount_g: 200,
    foodId: null,
    ...over,
  };
}

describe("photoFeedback", () => {
  beforeEach(() => photoFeedback.mockClear());

  it("хеш збігається з серверним sha256(image_base64.trim())", async () => {
    const b64 = "  /9j/4AAQSkZJRgABAQ  ";
    const expected = createHash("sha256").update(b64.trim()).digest("hex");
    expect(await sha256Hex(b64.trim())).toBe(expected);
  });

  it("позиції несуть назву, вагу й КБЖВ як збережено; порожні назви відкидає", () => {
    expect(
      photoFeedbackItems([
        meal({}),
        meal({ name: "  ", amount_g: null }),
        meal({
          name: " Сметана ",
          amount_g: null,
          macros: { kcal: null, protein_g: null, fat_g: null, carbs_g: null },
        }),
      ]),
    ).toEqual([
      {
        name: "Сирники",
        grams: 200,
        kcal: 420,
        protein_g: 28,
        fat_g: 18,
        carbs_g: 36,
      },
      {
        name: "Сметана",
        grams: null,
        kcal: null,
        protein_g: null,
        fat_g: null,
        carbs_g: null,
      },
    ]);
  });

  it("шле хеш кадру й позиції; без кадру не шле нічого", async () => {
    reportPhotoFeedback(null, [meal({})]);
    reportPhotoFeedback("abc", [meal({})]);
    await vi.waitFor(() => expect(photoFeedback).toHaveBeenCalledTimes(1));
    expect(photoFeedback).toHaveBeenCalledWith({
      image_sha256: createHash("sha256").update("abc").digest("hex"),
      items: [expect.objectContaining({ name: "Сирники", grams: 200 })],
    });
  });

  it("збій мережі не вилітає назовні", async () => {
    photoFeedback.mockRejectedValueOnce(new Error("offline"));
    expect(() => reportPhotoFeedback("abc", [meal({})])).not.toThrow();
    await vi.waitFor(() => expect(photoFeedback).toHaveBeenCalled());
  });
});
