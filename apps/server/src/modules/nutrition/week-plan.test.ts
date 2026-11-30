import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type { Request, Response } from "express";
import { PANTRY_ONLY_EMPTY_MESSAGE } from "@sergeant/shared";
import { anthropicError } from "../../test/__mocks__/anthropic.js";

vi.mock("../../lib/llm/provider.js", () => ({
  getLLMProvider: vi.fn(() => ({ name: "stub" })),
  invokeLLM: vi.fn(),
}));

import { invokeLLM as _invokeLLM } from "../../lib/llm/provider.js";
import handler, {
  fitWeekPlanToBytes,
  WEEK_PLAN_MAX_BYTES,
} from "./week-plan.js";

const invokeLLM = _invokeLLM as unknown as Mock;

interface TestRes {
  statusCode: number;
  body: unknown;
  status(code: number): TestRes;
  json(payload: unknown): TestRes;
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

function makeReq(body: unknown): Request & { anthropicKey: string } {
  return {
    body,
    anthropicKey: "test-anthropic-key",
  } as Request & { anthropicKey: string };
}

function asRecord(value: unknown): Record<string, unknown> {
  expect(value).toBeTruthy();
  expect(typeof value).toBe("object");
  expect(Array.isArray(value)).toBe(false);
  return value as Record<string, unknown>;
}

beforeEach(() => {
  invokeLLM.mockReset();
});

describe("week-plan handler", () => {
  it("returns a normalized 7-day plan without generating shopping items", async () => {
    invokeLLM.mockResolvedValueOnce({
      ok: true,
      text: JSON.stringify({
        days: Array.from({ length: 8 }, (_, i) => ({
          label: i === 0 ? "Понеділок".repeat(10) : `День ${i + 1}`,
          note: i === 0 ? "коротко".repeat(100) : `нотатка ${i + 1}`,
          meals: ["омлет", "", " обід — рис ", "вечеря — риба"],
        })),
        shoppingList: [
          "рис",
          "",
          "риба",
          ...Array.from({ length: 60 }, () => "x"),
        ],
      }),
    });

    const res = makeRes();
    await handler(
      makeReq({
        pantry: [{ name: "яйця", qty: 6, unit: "шт" }, "гречка"],
        preferences: { goal: "protein" },
        locale: "uk-UA",
      }),
      res,
    );

    expect(res.statusCode).toBe(200);
    const body = asRecord(res.body);
    const plan = asRecord(body["plan"]);
    expect(plan["days"]).toHaveLength(7);
    expect(plan["shoppingList"]).toEqual([]);
    expect(plan["rawText"]).toBeUndefined();
    expect(body["rawText"]).toBeNull();
    expect(plan["days"]).toContainEqual(
      expect.objectContaining({
        label: "ПонеділокПонеділокПонеділокПонеділокПоне",
        note: expect.stringMatching(/^коротко/),
        meals: ["омлет", "обід — рис", "вечеря — риба"],
      }),
    );

    const opts = asRecord(invokeLLM.mock.calls[0]?.[1]);
    expect(opts["maxTokens"]).toBe(4000);
    expect(JSON.stringify(opts["messages"])).toContain("Ціль: protein");
    expect(JSON.stringify(opts["messages"])).toContain("яйця");
    expect(JSON.stringify(opts["messages"])).toContain("гречка");
  });

  it("MINOR-3: верхня межа — не більше 6 прийомів на день, серіалізований план влазить у ліміт синку", async () => {
    invokeLLM.mockResolvedValueOnce({
      ok: true,
      text: JSON.stringify({
        days: Array.from({ length: 7 }, (_, i) => ({
          label: `День ${i + 1}`,
          note: "н".repeat(900),
          meals: Array.from({ length: 8 }, () => "ж".repeat(900)),
        })),
      }),
    });
    const res = makeRes();
    await handler(makeReq({ locale: "uk-UA" }), res);
    const plan = asRecord(asRecord(res.body)["plan"]);
    const days = plan["days"] as Array<{ meals: string[] }>;
    expect(days.every((d) => d.meals.length <= 6)).toBe(true);
    expect(Buffer.byteLength(JSON.stringify(plan), "utf8")).toBeLessThanOrEqual(
      WEEK_PLAN_MAX_BYTES,
    );
    expect(Buffer.byteLength(JSON.stringify(plan), "utf8")).toBeLessThan(
      48_000,
    );
  });

  it("MINOR-3: fitWeekPlanToBytes обрізає за байтами навіть для 4-байтових символів", () => {
    const plan = {
      days: Array.from({ length: 7 }, (_, i) => ({
        label: `Д${i}`,
        note: "😀".repeat(250),
        meals: Array.from({ length: 6 }, () => "😀".repeat(250)),
      })),
      shoppingList: [],
    };
    const before = Buffer.byteLength(JSON.stringify(plan), "utf8");
    expect(before).toBeGreaterThan(WEEK_PLAN_MAX_BYTES);
    const fitted = fitWeekPlanToBytes(plan);
    expect(
      Buffer.byteLength(JSON.stringify(fitted), "utf8"),
    ).toBeLessThanOrEqual(WEEK_PLAN_MAX_BYTES);
    expect(fitted.days.length).toBe(7);
  });

  it("D4: цілі КБЖВ доходять до промпту, а промпт просить кількості інгредієнтів", async () => {
    invokeLLM.mockResolvedValueOnce({
      ok: true,
      text: JSON.stringify({
        days: [{ label: "Пн", note: "", meals: ["сніданок"] }],
      }),
    });
    await handler(
      makeReq({
        targets: { kcal: 2200, protein_g: 140, fat_g: 70, carbs_g: 250 },
        locale: "uk-UA",
      }),
      makeRes(),
    );
    const opts = asRecord(invokeLLM.mock.calls[0]?.[1]);
    const messages = JSON.stringify(opts["messages"]);
    expect(messages).toContain("2200 ккал");
    expect(messages).toContain("білки 140 г");
    expect(String(opts["system"])).toContain("З КІЛЬКОСТЯМИ");
  });

  it("pantryMode=ignore прибирає і список комори, і заборону «поза списком»", async () => {
    // System-промпт week-plan історично казав «Не вигадуй екзотичні
    // інгредієнти поза списком» — тобто фактично тримав план у межах комори
    // НЕЗАЛЕЖНО від наміру користувача. У режимі ignore обмеження мусить
    // зникнути разом зі списком.
    invokeLLM.mockResolvedValueOnce({
      ok: true,
      text: JSON.stringify({
        days: [{ label: "Пн", note: "", meals: ["сніданок"] }],
      }),
    });

    await handler(
      makeReq({
        pantry: [{ name: "яйця", qty: 6, unit: "шт" }, "гречка"],
        pantryMode: "ignore",
        locale: "uk-UA",
      }),
      makeRes(),
    );

    const opts = asRecord(invokeLLM.mock.calls[0]?.[1]);
    const messages = JSON.stringify(opts["messages"]);
    expect(messages).not.toContain("яйця");
    expect(messages).not.toContain("гречка");
    expect(String(opts["system"])).not.toContain(
      "Не вигадуй екзотичні інгредієнти поза списком",
    );
    expect(String(opts["system"])).toContain("Комору не враховуй");
  });

  it("без pantryMode тижневий план лишається привʼязаним до комори", async () => {
    invokeLLM.mockResolvedValueOnce({
      ok: true,
      text: JSON.stringify({
        days: [{ label: "Пн", note: "", meals: ["сніданок"] }],
      }),
    });

    await handler(
      makeReq({ pantry: [{ name: "яйця" }], locale: "uk-UA" }),
      makeRes(),
    );

    const opts = asRecord(invokeLLM.mock.calls[0]?.[1]);
    expect(JSON.stringify(opts["messages"])).toContain("яйця");
    expect(String(opts["system"])).toContain("Віддавай перевагу продуктам");
    expect(String(opts["system"])).toContain("можна додавати");
    expect(String(opts["system"])).not.toContain("ТІЛЬКИ продукти зі списку");
  });

  it("falls back to default labels for malformed day entries", async () => {
    invokeLLM.mockResolvedValueOnce({
      ok: true,
      text: JSON.stringify({
        days: [null, { meals: ["сніданок"] }],
        shoppingList: ["молоко"],
      }),
    });

    const res = makeRes();
    await handler(makeReq({ pantry: [], locale: "uk-UA" }), res);

    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({
      plan: {
        days: [
          { label: "День 1", note: "", meals: [] },
          { label: "День 2", note: "", meals: ["сніданок"] },
        ],
        shoppingList: [],
      },
      rawText: null,
    });
  });

  it("не-JSON і порожній план: 502 AI_BAD_OUTPUT (квота повертається)", async () => {
    for (const text of [
      "не json відповідь",
      '{"days":[]}',
      '{"days":[{"label":"Пн","meals":["сніда',
    ]) {
      invokeLLM.mockResolvedValueOnce({ ok: true, text });
      await expect(
        handler(makeReq({ pantry: ["рис"], locale: "uk-UA" }), makeRes()),
      ).rejects.toMatchObject({ status: 502, code: "AI_BAD_OUTPUT" });
    }
  });

  it("throws ValidationError for invalid pantry item without calling the provider", async () => {
    await expect(
      handler(
        makeReq({ pantry: [{ name: "x", qty: {} }], locale: "uk-UA" }),
        makeRes(),
      ),
    ).rejects.toMatchObject({
      name: "ValidationError",
      message: "Некоректні дані запиту",
    });
    expect(invokeLLM).not.toHaveBeenCalled();
  });

  it("throws ExternalServiceError when the provider returns a non-ok response", async () => {
    invokeLLM.mockResolvedValueOnce({
      ok: false,
      error: "model failed",
      status: 500,
    });

    await expect(
      handler(makeReq({ pantry: ["гречка"], locale: "uk-UA" }), makeRes()),
    ).rejects.toMatchObject({
      name: "ExternalServiceError",
      message: "Сержант тимчасово недоступний. Спробуй пізніше.",
      status: 502,
      code: "ANTHROPIC_ERROR",
    });
  });

  it("propagates rejected provider transport errors", async () => {
    invokeLLM.mockRejectedValueOnce(
      anthropicError("network down", { status: 502 }),
    );

    await expect(
      handler(makeReq({ pantry: ["гречка"], locale: "uk-UA" }), makeRes()),
    ).rejects.toMatchObject({
      name: "ExternalServiceError",
      message: "network down",
    });
  });

  it("збій розбору JSON теж дає 502 AI_BAD_OUTPUT", async () => {
    const jsonSafe = await import("../../http/jsonSafe.js");
    vi.spyOn(jsonSafe, "extractJsonFromText").mockImplementationOnce(() => {
      throw new Error("parse exploded");
    });
    invokeLLM.mockResolvedValueOnce({
      ok: true,
      text: "не json відповідь",
    });

    await expect(
      handler(makeReq({ pantry: [], locale: "uk-UA" }), makeRes()),
    ).rejects.toMatchObject({ status: 502, code: "AI_BAD_OUTPUT" });
  });

  it("pantryMode=only обмежує план наявним", async () => {
    invokeLLM.mockResolvedValueOnce({
      ok: true,
      text: JSON.stringify({
        days: [{ label: "Пн", note: "", meals: ["сніданок"] }],
      }),
    });

    await handler(
      makeReq({
        pantry: [{ name: "кабачок" }],
        pantryMode: "only",
        locale: "uk-UA",
      }),
      makeRes(),
    );

    const opts = asRecord(invokeLLM.mock.calls[0]?.[1]);
    const messages = opts["messages"] as Array<{ content: string }>;
    expect(messages[0]?.content).toContain("кабачок");
    expect(String(opts["system"])).toContain("ТІЛЬКИ продукти зі списку");
    expect(String(opts["system"])).toContain("відсутніх продуктів не додавай");
  });

  it.each([
    ["порожній масив", [] as unknown[]],
    ["поле відсутнє", undefined],
    ["позиції без назви", [{}, { name: "" }] as unknown[]],
  ])(
    "pantryMode=only з порожньою коморою (%s) не запускає LLM",
    async (_label, pantry) => {
      await expect(
        handler(
          makeReq({ pantry, pantryMode: "only", locale: "uk-UA" }),
          makeRes(),
        ),
      ).rejects.toMatchObject({
        status: 400,
        code: "VALIDATION",
        message: PANTRY_ONLY_EMPTY_MESSAGE,
      });
      expect(invokeLLM).not.toHaveBeenCalled();
    },
  );

  it("passes userId to the provider when session user is present", async () => {
    invokeLLM.mockResolvedValueOnce({
      ok: true,
      text: JSON.stringify({
        days: [{ label: "Пн", note: "", meals: ["сніданок"] }],
      }),
    });

    await handler(
      {
        anthropicKey: "test-anthropic-key",
        body: { pantry: [], locale: "uk-UA" },
        user: { id: "u_week_plan" },
      } as unknown as Request,
      makeRes(),
    );

    const opts = asRecord(invokeLLM.mock.calls[0]?.[1]);
    expect(opts["userId"]).toBe("u_week_plan");
  });
});
