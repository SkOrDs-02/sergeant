// @vitest-environment node
//
// Контракт (Hard Rule #3) для `POST /api/nutrition/photo-feedback`: тіло
// клієнта проходить серверну `PhotoFeedbackSchema` з `@sergeant/shared`, а
// відповідь `{ stored }` читається як є. Серверний хендлер
// (`apps/server/src/modules/nutrition/photo-feedback.ts`) віддає рівно цю
// форму; його тест пінить її з боку сервера.
import { describe, expect, it } from "vitest";
import { PhotoFeedbackSchema } from "@sergeant/shared";

import { createHttpClient } from "../../httpClient";
import {
  createNutritionEndpoints,
  type NutritionPhotoFeedbackBody,
} from "../../endpoints/nutrition";

const body: NutritionPhotoFeedbackBody = {
  image_sha256: "a".repeat(64),
  items: [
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
  ],
};

describe("contract @ photo-feedback", () => {
  it("тіло клієнта проходить серверну схему", () => {
    expect(PhotoFeedbackSchema.safeParse(body).success).toBe(true);
  });

  it("шле POST на свій шлях і віддає stored", async () => {
    const calls: { url: string; init: RequestInit | undefined }[] = [];
    const http = createHttpClient({
      baseUrl: "http://pact.local",
      fetchImpl: (async (url: string, init?: RequestInit) => {
        calls.push({ url: String(url), init });
        return new Response(JSON.stringify({ stored: true }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }) as typeof fetch,
    });
    const out = await createNutritionEndpoints(http).photoFeedback(body);
    expect(out).toEqual({ stored: true });
    expect(calls[0]?.url).toBe(
      "http://pact.local/api/v1/nutrition/photo-feedback",
    );
    expect(calls[0]?.init?.method).toBe("POST");
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual(body);
  });
});
