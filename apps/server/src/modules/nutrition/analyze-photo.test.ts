import { beforeEach, describe, expect, it, type Mock, vi } from "vitest";
import type { Request, Response } from "express";
import {
  anthropicResponses,
  createAnthropicMockHandle,
} from "../../test/__mocks__/anthropic.js";

vi.mock("../../lib/anthropic.js", () => createAnthropicMockHandle());

import { anthropicMessages as _anthropicMessages } from "../../lib/anthropic.js";
import handler, { buildAnalyzePhotoPrompt } from "./analyze-photo.js";

const anthropicMessages = _anthropicMessages as unknown as Mock;

interface TestRes {
  statusCode: number;
  body: unknown;
  status(code: number): TestRes;
  json(payload: unknown): TestRes;
}

// Валідний PNG-заголовок (89 50 4E 47 …) — magic-byte detector визначить
// image/png. Padding до 200 байт, щоб пройти `min` decoded-cap у валідаторі.
const PNG_HEADER = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);
const PNG_BASE64 = Buffer.concat([
  PNG_HEADER,
  Buffer.alloc(Math.max(0, 200 - PNG_HEADER.length)),
]).toString("base64");

function makeReq(body: unknown): Request {
  return { anthropicKey: "sk-test", body } as unknown as Request;
}

function makeRes(): TestRes & Response {
  const res: TestRes = {
    statusCode: 200,
    body: undefined,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
  return res as TestRes & Response;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value as Record<string, unknown>;
}

beforeEach(() => {
  anthropicMessages.mockReset();
});

describe("nutrition analyze-photo handler — Anthropic invocation", () => {
  it("happy path: normalizes the model JSON and does not echo raw text (rawText: null)", async () => {
    const rawText = JSON.stringify({
      dishName: "Борщ",
      confidence: 0.82,
      portion: { label: "тарілка", gramsApprox: 350 },
      ingredients: [
        { name: "Буряк", notes: "варений" },
        { name: "Капуста", notes: null },
      ],
      macros: { kcal: 180, protein_g: 6, fat_g: 7, carbs_g: 22 },
      questions: ["Зі сметаною?"],
    });
    anthropicMessages.mockResolvedValueOnce(anthropicResponses.text(rawText));

    const res = makeRes();
    await handler(
      makeReq({
        image_base64: PNG_BASE64,
        mime_type: "image/png",
        locale: "uk-UA",
      }),
      res,
    );

    expect(res.statusCode).toBe(200);
    const body = asRecord(res.body);
    expect(body["rawText"]).toBeNull();
    expect(body["result"]).toEqual({
      isFood: true,
      notFoodKind: null,
      dishName: "Борщ",
      confidence: 0.82,
      portion: { label: "тарілка", gramsApprox: 350 },
      ingredients: [
        { name: "Буряк", notes: "варений" },
        { name: "Капуста", notes: null },
      ],
      // Модель відповіла без `items` (стара форма) — нормалізатор синтезує
      // одну позицію з `dishName`, щоб екран мав що показати рядком, і сума
      // лишається тим самим числом. Ініціатива 0023, PR-1.
      items: [
        {
          name: "Борщ",
          macros: { kcal: 180, protein_g: 6, fat_g: 7, carbs_g: 22 },
          gramsApprox: 350,
          confidence: 0.82,
        },
      ],
      macros: { kcal: 180, protein_g: 6, fat_g: 7, carbs_g: 22 },
      questions: ["Зі сметаною?"],
    });
  });

  it("sends the canonical Anthropic payload (model, vision block, endpoint)", async () => {
    anthropicMessages.mockResolvedValueOnce(
      anthropicResponses.text('{"dishName":"Плов"}'),
    );

    await handler(
      makeReq({
        image_base64: PNG_BASE64,
        mime_type: "image/png",
        locale: "uk-UA",
      }),
      makeRes(),
    );

    expect(anthropicMessages).toHaveBeenCalledTimes(1);
    expect(anthropicMessages.mock.calls[0]?.[0]).toBe("sk-test");
    const payload = asRecord(anthropicMessages.mock.calls[0]?.[1]);
    expect(payload["model"]).toBe("claude-sonnet-4-6");
    expect(payload["temperature"]).toBe(0.2);
    const messages = payload["messages"] as Array<{
      role: string;
      content: Array<{ type: string; source?: { media_type: string } }>;
    }>;
    const imageBlock = messages[0]?.content.find((b) => b.type === "image");
    // Канонічний MIME визначає magic-byte detector, не клієнтський mime_type.
    expect(imageBlock?.source?.media_type).toBe("image/png");
    const options = asRecord(anthropicMessages.mock.calls[0]?.[2]);
    expect(options).toMatchObject({
      timeoutMs: 20000,
      endpoint: "analyze-photo",
    });
    // Обрив зʼєднання клієнтом має скасувати vision-виклик.
    expect(options["signal"]).toBeInstanceOf(AbortSignal);
  });

  it("extracts JSON embedded in surrounding model prose", async () => {
    anthropicMessages.mockResolvedValueOnce(
      anthropicResponses.text(
        'Ось результат:\n{"dishName":"Омлет","macros":{"kcal":210}}\nГотово.',
      ),
    );

    const res = makeRes();
    await handler(
      makeReq({ image_base64: PNG_BASE64, mime_type: "image/png" }),
      res,
    );

    const result = asRecord(asRecord(res.body)["result"]);
    expect(result["dishName"]).toBe("Омлет");
    expect(asRecord(result["macros"])["kcal"]).toBe(210);
  });

  it("defaults to uk-UA locale in the prompt when locale is omitted", async () => {
    anthropicMessages.mockResolvedValueOnce(
      anthropicResponses.text('{"dishName":"Плов"}'),
    );

    await handler(
      makeReq({ image_base64: PNG_BASE64, mime_type: "image/png" }),
      makeRes(),
    );

    const payload = asRecord(anthropicMessages.mock.calls[0]?.[1]);
    const messages = payload["messages"] as Array<{
      content: Array<{ type: string; text?: string }>;
    }>;
    const textBlock = messages[0]?.content.find((b) => b.type === "text");
    expect(textBlock?.text).toContain("Мова: uk-UA.");
  });

  it("не-JSON і порожній вивід моделі: 502 AI_BAD_OUTPUT, грант не пишеться", async () => {
    for (const text of [
      "Вибач, не можу розпізнати.",
      "{}",
      '{"dishName":"Бор',
    ]) {
      anthropicMessages.mockResolvedValueOnce(anthropicResponses.text(text));
      await expect(
        handler(
          makeReq({ image_base64: PNG_BASE64, mime_type: "image/png" }),
          makeRes(),
        ),
      ).rejects.toMatchObject({ status: 502, code: "AI_BAD_OUTPUT" });
    }
  });

  it("rejects invalid input via schema and never calls Anthropic", async () => {
    await expect(
      handler(makeReq({ image_base64: "", mime_type: "image/png" }), makeRes()),
    ).rejects.toMatchObject({ name: "ValidationError" });
    expect(anthropicMessages).not.toHaveBeenCalled();
  });

  it("throws ExternalServiceError when Anthropic returns a non-ok response", async () => {
    anthropicMessages.mockResolvedValueOnce({
      response: { ok: false, status: 502 },
      data: { error: { message: "bad gateway" } },
    });

    await expect(
      handler(
        makeReq({ image_base64: PNG_BASE64, mime_type: "image/png" }),
        makeRes(),
      ),
    ).rejects.toMatchObject({
      name: "ExternalServiceError",
      message: "Сержант тимчасово недоступний. Спробуй пізніше.",
      status: 502,
      code: "ANTHROPIC_ERROR",
    });
  });
});

/**
 * Правила з репорту тестера 2026-08-11 (фото цінника Сільпо: назва + вага,
 * таблиці харчової цінності немає — модель віддавала нулі).
 *
 * Пін саме на промпті, а не на відповіді моделі: сам фікс тут — текст
 * інструкції, і без цих перевірок його можна тихо викинути при наступному
 * редагуванні, а тести все одно лишились би зеленими.
 */
describe("nutrition analyze-photo — правила промпта", () => {
  const { system } = buildAnalyzePhotoPrompt({ locale: "uk-UA" });

  it("забороняє нуль замість «не знаю»", () => {
    expect(system).toMatch(/Нуль і «не знаю» – різні речі/);
    expect(system).toMatch(/"null" лишай ТІЛЬКИ/);
  });

  it("вчить читати етикетку: назва, вага в грамах, таблиця на 100 г", () => {
    expect(system).toMatch(/Етикетка, цінник чи упаковка продукту – це ЇЖА/);
    expect(system).toMatch(/portion\.gramsApprox/);
    expect(system).toMatch(/вага порції \/ 100/);
  });

  it("вимагає оцінку за назвою, коли таблиці харчової цінності немає", () => {
    expect(system).toMatch(
      /таблиці немає – назва страви вже достатня підстава/,
    );
  });

  // Прод-регресія 2026-08-11 (друга хвиля): реальний прогін на фото
  // цінника без таблиці харчової цінності отримав ПОПЕРЕДНЮ версію цього
  // промпту («усе одно ОЦІНИ КБЖВ...») і все одно повернув самі нулі +
  // питання про фото таблиці — модель прочитала «постав питання» як
  // альтернативу оцінці, не доповнення. Ці два тести пінять саме те
  // формулювання, що мало закрити цю прогалину.
  it("явно каже: оцінка обовʼязкова, питання її не замінюють", () => {
    expect(system).toMatch(/Оцінка КБЖВ ОБОВʼЯЗКОВА для будь-якої/);
    expect(system).toMatch(/питання ДОПОВНЮЮТЬ оцінку, а не замінюють її/);
  });

  it("звужує null до нерозпізнаної страви, не до відсутності таблиці", () => {
    expect(system).toMatch(
      /а не тому, що\s+бракує точних даних або таблиці харчової цінності/,
    );
  });
});

describe("analyze-photo: чек — не їжа (D5)", () => {
  it("промпт відносить касовий чек, рахунок і меню до не-їжі, а етикетку з харчовою цінністю лишає їжею", async () => {
    const { SYSTEM } = await import("./analyze-photo.js");
    expect(SYSTEM).toContain("Касовий чек, рахунок, меню закладу чи прайс");
    expect(SYSTEM).toContain('"notFoodHint": "receipt"');
    expect(SYSTEM).not.toContain('"person"|"receipt"');
    expect(SYSTEM).toContain("а не про касовий чек");
  });

  it("isFood=false з notFoodKind «чек»: результат receipt, квоту повертає middleware (res.locals)", async () => {
    anthropicMessages.mockResolvedValueOnce(
      anthropicResponses.text(
        JSON.stringify({
          isFood: false,
          notFoodKind: "other",
          notFoodHint: "receipt",
          dishName: "Касовий чек",
          confidence: 0.9,
          macros: { kcal: null, protein_g: null, fat_g: null, carbs_g: null },
          ingredients: [],
          questions: [],
        }),
      ),
    );
    const res = makeRes();
    await handler(
      makeReq({
        image_base64: PNG_BASE64,
        mime_type: "image/png",
        locale: "uk-UA",
      }),
      res,
    );
    const result = asRecord(asRecord(res.body)["result"]);
    expect(result["isFood"]).toBe(false);
    // Енум не розширено (старі клієнти): чек їде в окремому опційному полі.
    expect(result["notFoodKind"]).toBe("other");
    expect(result["notFoodHint"]).toBe("receipt");
    expect((res as unknown as { locals: object }).locals).toMatchObject({
      aiNotFoodRefund: true,
    });
  });
});
