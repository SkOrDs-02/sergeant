import type { Request, Response } from "express";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { anthropicMessages } from "../../lib/anthropic.js";
import handler, { normalizeLabelResult } from "./analyze-label.js";

vi.mock("../../lib/anthropic.js", async () => {
  const { createAnthropicMockHandle } =
    await import("../../test/__mocks__/anthropic.js");
  return createAnthropicMockHandle();
});

describe("normalizeLabelResult", () => {
  it("переносить поля на 100 г і кому як роздільник", () => {
    expect(
      normalizeLabelResult({
        isLabel: true,
        label: {
          name: " Йогурт ",
          brand: "  ",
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

  it.each([1200, 5000])(
    "не приймає %s ккал без підтвердження макросами",
    (kcal) => {
      const r = normalizeLabelResult({
        isLabel: true,
        label: { kcal_100g: kcal, protein_100g: -1, fat_100g: 2 },
      });
      expect(r.label?.kcal_100g).toBeNull();
      expect(r.label?.protein_100g).toBeNull();
      expect(r.label?.fat_100g).toBe(2);
    },
  );

  it("зберігає надрукований нуль і лишає порожні поля невідомими", () => {
    const result = normalizeLabelResult({
      isLabel: true,
      label: {
        kcal_100g: "0",
        protein_100g: "",
        fat_100g: "  ",
        salt_100g: "",
      },
    });
    expect(result).toMatchObject({
      isLabel: true,
      label: {
        kcal_100g: 0,
        protein_100g: null,
        fat_100g: null,
        salt_100g: null,
      },
    });
  });

  it("відхиляє етикетку, коли модель повертає тільки порожні макроси", () => {
    expect(
      normalizeLabelResult({
        isLabel: true,
        label: {
          kcal_100g: "",
          protein_100g: " ",
          fat_100g: "",
          carbs_100g: " ",
        },
      }),
    ).toEqual({ isLabel: false, label: null });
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

describe("analyze-label", () => {
  const vision = vi.mocked(anthropicMessages);
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.alloc(192),
  ]).toString("base64");

  function request(mimeType = "image/png", user?: { id: string }) {
    return {
      anthropicKey: "test-key",
      user,
      body: { image_base64: png, mime_type: mimeType },
    } as unknown as Request;
  }

  function response() {
    return {
      locals: {},
      status: vi.fn().mockReturnThis(),
      json: vi.fn(),
    };
  }

  beforeEach(() => {
    vision.mockReset();
  });

  function mockVisionText(text: string) {
    vision.mockResolvedValueOnce({
      response: new globalThis.Response(),
      data: { content: [{ type: "text", text }] },
    });
  }

  it("повертає спробу, якщо модель не прочитала жодного числа КБЖВ", async () => {
    mockVisionText('{"isLabel":true,"label":{"kcal_100g":" "}}');
    const res = response();

    await handler(
      request("image/png", { id: "label-test-user" }),
      res as unknown as Response,
    );

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith({ isLabel: false, label: null });
    expect(res.locals).toEqual({ aiNotFoodRefund: true });
    expect(vision).toHaveBeenCalledWith(
      "test-key",
      expect.any(Object),
      expect.objectContaining({ userId: "label-test-user" }),
    );
  });

  it("передає нуль з етикетки у відповідь і залишає спробу використаною", async () => {
    mockVisionText('{"isLabel":true,"label":{"kcal_100g":"0"}}');
    const res = response();

    await handler(request(), res as unknown as Response);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith({
      isLabel: true,
      label: expect.objectContaining({ kcal_100g: 0, protein_100g: null }),
    });
    expect(res.locals).toEqual({});
    expect(vision.mock.calls[0]?.[2]).not.toHaveProperty("userId");
  });

  it("позначає некоректний JSON моделі як збій розпізнавання", async () => {
    mockVisionText("не JSON");
    const res = response();

    await expect(
      handler(request(), res as unknown as Response),
    ).rejects.toMatchObject({ status: 502, code: "AI_BAD_OUTPUT" });
    expect(res.locals).toEqual({ aiBadOutput: true });
    expect(res.json).not.toHaveBeenCalled();
  });

  it("повідомляє про перевантаження провайдера", async () => {
    vision.mockResolvedValueOnce({
      response: new globalThis.Response(null, { status: 429 }),
      data: { error: { message: "rate limited" } },
    });
    const res = response();

    await expect(
      handler(request(), res as unknown as Response),
    ).rejects.toMatchObject({ status: 503, code: "ANTHROPIC_ERROR" });
    expect(res.json).not.toHaveBeenCalled();
  });

  it("відхиляє невідповідний MIME до виклику моделі", async () => {
    const res = response();

    await handler(request("image/jpeg"), res as unknown as Response);

    expect(res.status).toHaveBeenCalledWith(415);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ code: "MAGIC_MISMATCH" }),
    );
    expect(vision).not.toHaveBeenCalled();
  });
});
