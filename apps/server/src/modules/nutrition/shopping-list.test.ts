import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type { Request, Response } from "express";
import { anthropicError } from "../../test/__mocks__/anthropic.js";

vi.mock("../../lib/llm/provider.js", () => ({
  getLLMProvider: vi.fn(() => ({ name: "stub" })),
  invokeLLM: vi.fn(),
}));

import { PANTRY_CATEGORY_LABELS } from "@sergeant/shared/data/pantryCategories";

import { invokeLLM as _invokeLLM } from "../../lib/llm/provider.js";
import { logger } from "../../obs/logger.js";
import handler, {
  SHOPPING_LIST_MAX_TOKENS,
  SYSTEM,
  SYSTEM_CLIENT_PANTRY,
  buildShoppingListPrompt,
} from "./shopping-list.js";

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
  vi.spyOn(Date, "now").mockReturnValue(1_778_000_000_000);
});

describe("shopping-list handler", () => {
  it("normalizes categories and de-duplicates items by name", async () => {
    invokeLLM.mockResolvedValueOnce({
      ok: true,
      text: JSON.stringify({
        categories: [
          {
            name: "Овочі",
            items: [
              { name: "Печериці", quantity: "400 г", note: "свіжі" },
              { name: " печериці ", quantity: "200 г", note: "дублікат" },
              { name: "", quantity: "1 шт", note: "skip" },
            ],
          },
          {
            name: "",
            items: [{ name: "Кефір", quantity: "1 л", note: "" }],
          },
        ],
      }),
    });

    const res = makeRes();
    await handler(
      makeReq({
        recipes: [
          {
            title: "Грибний омлет",
            ingredients: ["печериці", "яйця", "кефір"],
          },
        ],
        pantryItems: [{ name: "яйця", qty: 6, unit: "шт" }],
        locale: "uk-UA",
      }),
      res,
    );

    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({
      categories: [
        {
          name: "Овочі",
          items: [
            {
              id: expect.stringMatching(
                /^si_1778000000000_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
              ),
              name: "Печериці",
              quantity: "400 г",
              note: "свіжі",
              checked: false,
            },
          ],
        },
        {
          name: "Інше",
          items: [
            {
              id: expect.stringMatching(
                /^si_1778000000000_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
              ),
              name: "Кефір",
              quantity: "1 л",
              note: "",
              checked: false,
            },
          ],
        },
      ],
      rawText: null,
    });

    const categories = (
      res.body as { categories: { items: { id: string }[] }[] }
    ).categories;
    const itemIds = categories.flatMap((category) =>
      category.items.map((item) => item.id),
    );
    expect(new Set(itemIds).size).toBe(itemIds.length);

    const opts = asRecord(invokeLLM.mock.calls[0]?.[1]);
    expect(JSON.stringify(opts["messages"])).toContain(
      "• Грибний омлет: печериці, яйця, кефір",
    );
    expect(JSON.stringify(opts["messages"])).toContain("яйця");
  });

  it("не-JSON вивід: 502 AI_BAD_OUTPUT з маркером для refund-логіки", async () => {
    invokeLLM.mockResolvedValueOnce({ ok: true, text: "не json відповідь" });
    const res = makeRes();

    await expect(
      handler(
        makeReq({ recipes: [{ title: "Омлет", ingredients: ["яйця"] }] }),
        res,
      ),
    ).rejects.toMatchObject({ status: 502, code: "AI_BAD_OUTPUT" });
    expect((res as unknown as { locals: object }).locals).toMatchObject({
      aiBadOutput: true,
    });
  });

  it("builds ingredient prompt from weekPlan when recipes are absent", async () => {
    invokeLLM.mockResolvedValueOnce({
      ok: true,
      text: JSON.stringify({
        categories: [
          {
            name: "Крупи та хліб",
            items: [{ name: "Рис", quantity: "500 г", note: "" }],
          },
        ],
      }),
    });

    const res = makeRes();
    await handler(
      makeReq({
        weekPlan: {
          days: [{ label: "Пн", meals: ["сніданок — омлет", "обід — рис"] }],
        },
        locale: "uk-UA",
      }),
      res,
    );

    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({
      categories: [{ name: "Крупи та хліб" }],
    });
    const opts = asRecord(invokeLLM.mock.calls[0]?.[1]);
    expect(JSON.stringify(opts["messages"])).toContain(
      "• Пн: сніданок — омлет; обід — рис",
    );
    expect(JSON.stringify(opts["messages"])).toContain(
      "Включай лише продукти, що є в плані",
    );
  });

  it("throws ValidationError when neither recipes nor weekPlan are useful", async () => {
    await expect(
      handler(makeReq({ pantryItems: [], locale: "uk-UA" }), makeRes()),
    ).rejects.toMatchObject({
      name: "ValidationError",
      message: "Потрібно передати рецепти або тижневий план.",
    });
    expect(invokeLLM).not.toHaveBeenCalled();
  });

  it("порожній список при непорожньому плані: 502 AI_BAD_OUTPUT (D4)", async () => {
    invokeLLM.mockResolvedValueOnce({
      ok: true,
      text: JSON.stringify({ categories: [] }),
    });
    const res = makeRes();
    await expect(
      handler(
        makeReq({
          weekPlan: { days: [{ label: "Пн", meals: ["сніданок – вівсянка"] }] },
          locale: "uk-UA",
        }),
        res,
      ),
    ).rejects.toMatchObject({ status: 502, code: "AI_BAD_OUTPUT" });
    expect((res as unknown as { locals: object }).locals).toMatchObject({
      aiBadOutput: true,
    });
  });

  it("з прапорцем pantryHandledByClient порожній список при НЕпорожній коморі теж 502 (повна потреба)", async () => {
    invokeLLM.mockResolvedValueOnce({
      ok: true,
      text: JSON.stringify({ categories: [] }),
    });
    await expect(
      handler(
        makeReq({
          weekPlan: { days: [{ label: "Пн", meals: ["сніданок – вівсянка"] }] },
          pantryItems: [{ name: "вівсянка", qty: 500, unit: "г" }],
          pantryHandledByClient: true,
          locale: "uk-UA",
        }),
        makeRes(),
      ),
    ).rejects.toMatchObject({ status: 502, code: "AI_BAD_OUTPUT" });
  });

  it("без прапорця (мобільний, старий бандл): порожній список при непорожній коморі — законний 200 «усе вдома»", async () => {
    invokeLLM.mockResolvedValueOnce({
      ok: true,
      text: JSON.stringify({ categories: [] }),
    });
    const res = makeRes();
    await handler(
      makeReq({
        weekPlan: { days: [{ label: "Пн", meals: ["сніданок – вівсянка"] }] },
        pantryItems: [{ name: "вівсянка", qty: 500, unit: "г" }],
        locale: "uk-UA",
      }),
      res,
    );
    expect(res.statusCode).toBe(200);
  });

  it("без прапорця: комору в промпті віднімає модель — кількість, а не викреслення за наявністю", () => {
    const { system, user } = buildShoppingListPrompt({
      weekPlan: { days: [{ label: "Пн", meals: ["обід – плов"] }] },
      pantryItems: [{ name: "курка", qty: 1.2, unit: "кг" }],
      locale: "uk-UA",
    });
    expect(system).toBe(SYSTEM);
    expect(system).toContain("ВІДНІМАЙ кількість");
    expect(system).toContain("Якщо кількість у коморі не вказана");
    expect(system).not.toContain("викресли кожен збіг");
    expect(user).toContain("курка");
  });

  it("з прапорцем: повна потреба, комора лише назвами без кількостей (L2а), точна сума без запасу (L3)", () => {
    const { system, user } = buildShoppingListPrompt({
      weekPlan: { days: [{ label: "Пн", meals: ["обід – плов"] }] },
      pantryItems: [
        { name: "куряче філе", qty: 1.2, unit: "кг" },
        { name: "сир", qty: 500, unit: "г" },
      ],
      pantryHandledByClient: true,
      locale: "uk-UA",
    });
    expect(system).toBe(SYSTEM_CLIENT_PANTRY);
    expect(system).toContain("ПОВНУ потребу");
    expect(system).not.toContain("викресли кожен збіг");
    expect(user).toContain("куряче філе; сир");
    expect(user).toContain("назви його точно так, як у переліку");
    expect(user).toContain("не вигадуй уточнень");
    // Кількості комори моделі не показуємо.
    expect(user).not.toContain("1.2");
    expect(user).not.toContain("500 г");
    expect(user).not.toContain("відніми");
    expect(user).toContain("ТОЧНУ суму");
    expect(user).toContain("не додавай запас");
  });

  it("L3: розбіжність >1,5× з явними грамами плану лише логується (без вмісту), не 502", async () => {
    const { logger } = await import("../../obs/logger.js");
    const info = vi.spyOn(logger, "info").mockImplementation(() => logger);
    invokeLLM.mockResolvedValueOnce({
      ok: true,
      text: JSON.stringify({
        categories: [
          {
            name: "Мʼясо",
            items: [{ name: "Курка", quantity: "2760 г", note: "" }],
          },
        ],
      }),
    });
    const res = makeRes();
    await handler(
      makeReq({
        weekPlan: {
          days: [
            { label: "Пн", meals: ["обід – плов (курка 500 г, рис 100 г)"] },
            { label: "Вт", meals: ["вечеря – суп (курка 440 г)"] },
          ],
        },
        pantryHandledByClient: true,
        locale: "uk-UA",
      }),
      res,
    );
    expect(res.statusCode).toBe(200);
    const call = info.mock.calls.find(
      (c) => (c[0] as { msg?: string }).msg === "shopping_list_overestimate",
    );
    expect(call?.[0]).toEqual({
      msg: "shopping_list_overestimate",
      overestimatedItems: 1,
    });
    info.mockRestore();
  });

  it("MAJOR-C: легітимні форми кількості не відкидаються, діапазон і «~»/дужки нормалізуються; порожня відкидається", async () => {
    invokeLLM.mockResolvedValueOnce({
      ok: true,
      text: JSON.stringify({
        categories: [
          {
            name: "Інше",
            items: [
              { name: "Борошно", quantity: "пів кіло", note: "" },
              { name: "Дріжджі", quantity: "1 упаковка", note: "" },
              { name: "Масло", quantity: "1 уп", note: "" },
              { name: "Яйця", quantity: "3-4 шт", note: "" },
              { name: "Курка", quantity: "~500 г", note: "" },
              { name: "Рис", quantity: "500 г (на 7 днів)", note: "" },
              { name: "Кріп", quantity: "2 пучки", note: "" },
              { name: "Сіль", quantity: "за смаком", note: "" },
              { name: "Пусте", quantity: "", note: "" },
            ],
          },
        ],
      }),
    });
    const res = makeRes();
    await handler(
      makeReq({
        weekPlan: { days: [{ label: "Пн", meals: ["обід – плов"] }] },
        pantryHandledByClient: true,
        locale: "uk-UA",
      }),
      res,
    );
    const items = (
      res.body as {
        categories: { items: { name: string; quantity: string }[] }[];
      }
    ).categories.flatMap((c) => c.items);
    expect(items.map((i) => [i.name, i.quantity])).toEqual([
      ["Борошно", "пів кіло"],
      ["Дріжджі", "1 упаковка"],
      ["Масло", "1 уп"],
      ["Яйця", "4 шт"],
      ["Курка", "500 г"],
      ["Рис", "500 г"],
      ["Кріп", "2 пучки"],
      ["Сіль", "за смаком"],
    ]);
  });

  it("N2: після відкидання всіх позицій без кількості список порожній → 502", async () => {
    invokeLLM.mockResolvedValueOnce({
      ok: true,
      text: JSON.stringify({
        categories: [
          {
            name: "Інше",
            items: [{ name: "Макарони", quantity: "", note: "" }],
          },
        ],
      }),
    });
    await expect(
      handler(
        makeReq({
          weekPlan: { days: [{ label: "Пн", meals: ["обід – плов"] }] },
          locale: "uk-UA",
        }),
        makeRes(),
      ),
    ).rejects.toMatchObject({ status: 502, code: "AI_BAD_OUTPUT" });
  });

  it("N2: для рецептів позиція без кількості лишається (відкидання лише для плану)", async () => {
    invokeLLM.mockResolvedValueOnce({
      ok: true,
      text: JSON.stringify({
        categories: [
          { name: "Інше", items: [{ name: "Сіль", quantity: "", note: "" }] },
        ],
      }),
    });
    const res = makeRes();
    await handler(
      makeReq({
        recipes: [{ title: "Омлет", ingredients: ["яйця", "сіль"] }],
        locale: "uk-UA",
      }),
      res,
    );
    expect(res.statusCode).toBe(200);
  });

  it("джерело «тижневий план»: промпт вимагає кількості, потребу на всі дні й оцінку порцій (D4)", () => {
    const { user } = buildShoppingListPrompt({
      weekPlan: { days: [{ label: "Пн", meals: ["обід – плов"] }] },
      locale: "uk-UA",
    });
    expect(user).toContain("ТИЖНЕВИЙ ПЛАН");
    expect(user).toContain("ВСІ дні");
    expect(user).toContain("оціни ОДНУ типову порцію");
    const recipes = buildShoppingListPrompt({
      recipes: [{ title: "Омлет", ingredients: ["яйця"] }],
      locale: "uk-UA",
    });
    expect(recipes.user).not.toContain("ТИЖНЕВИЙ ПЛАН");
  });

  it("no shopping items survive normalization: 502 AI_BAD_OUTPUT, а не порожній 200", async () => {
    invokeLLM.mockResolvedValueOnce({
      ok: true,
      text: JSON.stringify({ categories: [{ items: [] }] }),
    });
    await expect(
      handler(
        makeReq({
          recipes: [{ title: "Омлет", ingredients: ["яйця"] }],
          locale: "uk-UA",
        }),
        makeRes(),
      ),
    ).rejects.toMatchObject({ status: 502, code: "AI_BAD_OUTPUT" });
  });

  it("throws ValidationError for invalid oversized recipe payload", async () => {
    await expect(
      handler(
        makeReq({
          recipes: [
            { title: "x", ingredients: Array.from({ length: 51 }, () => "x") },
          ],
          locale: "uk-UA",
        }),
        makeRes(),
      ),
    ).rejects.toMatchObject({
      name: "ValidationError",
      message: "Некоректні дані запиту",
    });
    expect(invokeLLM).not.toHaveBeenCalled();
  });

  it("throws ExternalServiceError for a non-ok provider response", async () => {
    invokeLLM.mockResolvedValueOnce({
      ok: false,
      error: "quota exceeded",
      status: 429,
    });

    await expect(
      handler(
        makeReq({
          recipes: [{ title: "Омлет", ingredients: ["яйця"] }],
          locale: "uk-UA",
        }),
        makeRes(),
      ),
    ).rejects.toMatchObject({
      name: "ExternalServiceError",
      message: "Сержант тимчасово недоступний. Спробуй пізніше.",
      status: 503,
      code: "ANTHROPIC_ERROR",
    });
  });

  it("propagates rejected provider transport errors", async () => {
    invokeLLM.mockRejectedValueOnce(
      anthropicError("network down", { status: 502 }),
    );

    await expect(
      handler(
        makeReq({
          recipes: [{ title: "Омлет", ingredients: ["яйця"] }],
          locale: "uk-UA",
        }),
        makeRes(),
      ),
    ).rejects.toMatchObject({ name: "ExternalServiceError" });
  });

  it("skips non-object categories and items during normalization", async () => {
    invokeLLM.mockResolvedValueOnce({
      ok: true,
      text: JSON.stringify({
        categories: [
          null,
          {
            name: "Молочні та яйця",
            items: [null, { name: "Яйця", quantity: "10 шт", note: "свіжі" }],
          },
          { name: "Порожня", items: [] },
        ],
      }),
    });

    const res = makeRes();
    await handler(
      makeReq({
        recipes: [{ title: "Омлет", ingredients: ["яйця"] }],
        locale: "uk-UA",
      }),
      res,
    );

    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({
      categories: [
        {
          name: "Молочні та яйця",
          items: [
            expect.objectContaining({
              name: "Яйця",
              quantity: "10 шт",
              note: "свіжі",
            }),
          ],
        },
      ],
      rawText: null,
    });
  });

  it("passes userId to the provider when session user is present", async () => {
    invokeLLM.mockResolvedValueOnce({
      ok: true,
      text: JSON.stringify({
        categories: [
          {
            name: "Молочні та яйця",
            items: [{ name: "Яйця", quantity: "6 шт", note: "" }],
          },
        ],
      }),
    });

    await handler(
      {
        anthropicKey: "test-anthropic-key",
        body: {
          recipes: [{ title: "Омлет", ingredients: ["яйця"] }],
          locale: "uk-UA",
        },
        user: { id: "u_shopping" },
      } as unknown as Request,
      makeRes(),
    );

    const opts = asRecord(invokeLLM.mock.calls[0]?.[1]);
    expect(opts["userId"]).toBe("u_shopping");
  });
});

// Одна таксономія Харчування (рішення власника 2026-10-01, n3): промпт просить
// у моделі категорії комори, а не власні 11 назв. Перелік береться з реєстру
// `@sergeant/shared` (його ж бере каталог комори), копії в промпті немає.
describe("shopping-list prompt - категорії комори", () => {
  const labels = Object.values(PANTRY_CATEGORY_LABELS);

  it("перелік у промпті - рівно мітки реєстру категорій комори, у порядку реєстру", () => {
    const listLine = `${labels.map((label) => `"${label}"`).join(", ")}`;
    expect(SYSTEM).toContain(listLine);
    expect(SYSTEM).toContain('"Спреди та намазки"');
    expect(SYSTEM).toContain('"Інше"');
  });

  it.each([
    "Мʼясо та риба",
    "Хлібобулочні вироби",
    "Приправи та соуси",
    "Овочі та гриби",
    "Олії та жири",
    "Крупи та злаки",
    "Молочні продукти",
  ])("старої назви «%s» у промпті немає", (legacy) => {
    expect(SYSTEM).not.toContain(`"${legacy}"`);
  });

  it("кожне правило класифікації називає лише мітки з переліку", () => {
    const ruled = [...SYSTEM.matchAll(/→ "([^"]+)"/g)].map((m) => m[1]);
    expect(ruled.length).toBeGreaterThan(0);
    for (const label of ruled) expect(labels).toContain(label);
  });

  it("user-частина промпту не несе перелік категорій удруге", () => {
    const { system, user } = buildShoppingListPrompt({
      recipes: [{ title: "Омлет", ingredients: ["яйця"] }],
      locale: "uk-UA",
    } as never);
    expect(system).toBe(SYSTEM);
    expect(user).not.toContain("Спреди та намазки");
  });

  it("форма відповіді не змінилась: назву категорії віддаємо як є", async () => {
    invokeLLM.mockResolvedValueOnce({
      ok: true,
      text: JSON.stringify({
        categories: [
          {
            // Стара модель чи старий кеш можуть віддати стару назву: клієнт
            // зводить її до категорії комори за назвою позиції.
            name: "Мʼясо та риба",
            items: [{ name: "Лосось", quantity: "300 г", note: "" }],
          },
          {
            name: "Спреди та намазки",
            items: [{ name: "Арахісова паста", quantity: "1 шт", note: "" }],
          },
        ],
      }),
    });

    const res = makeRes();
    await handler(
      makeReq({
        recipes: [{ title: "Сендвіч", ingredients: ["лосось", "паста"] }],
        locale: "uk-UA",
      }),
      res,
    );

    const body = res.body as { categories: Array<{ name: string }> };
    expect(body.categories.map((c) => c.name)).toEqual([
      "Мʼясо та риба",
      "Спреди та намазки",
    ]);
  });
});

describe("shopping-list: стеля відповіді", () => {
  const weekPlanReq = () =>
    makeReq({
      weekPlan: {
        days: [
          {
            label: "Пн",
            meals: [
              "сніданок – вівсянка (вівсянка 60 г, молоко 200 мл, банан 1 шт), ~420 ккал",
            ],
          },
        ],
      },
      pantryItems: [],
      pantryHandledByClient: true,
      locale: "uk-UA",
    });

  it("стеля вміщує повну потребу тижневого плану (замір 2124-2846 токенів)", async () => {
    invokeLLM.mockResolvedValueOnce({
      ok: true,
      text: JSON.stringify({
        categories: [
          {
            name: "Крупи та хліб",
            items: [{ name: "Вівсянка", quantity: "60 г", note: "" }],
          },
        ],
      }),
    });

    await handler(weekPlanReq(), makeRes());

    const opts = asRecord(invokeLLM.mock.calls[0]?.[1]);
    expect(opts["maxTokens"]).toBe(SHOPPING_LIST_MAX_TOKENS);
    // 1200 обрізало JSON у 4 з 4 прогонів на тижневому плані (2026-12-14).
    expect(SHOPPING_LIST_MAX_TOKENS).toBeGreaterThanOrEqual(3500);
  });

  it("обрізаний лімітом вивід: 502 AI_BAD_OUTPUT і лог без тексту моделі", async () => {
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => undefined);
    const cut =
      '{"categories":[{"name":"Крупи та хліб","items":[{"name":"Вівся';
    invokeLLM.mockResolvedValueOnce({
      ok: true,
      text: cut,
      usage: { outputTokens: SHOPPING_LIST_MAX_TOKENS },
      raw: { choices: [{ finish_reason: "length" }] },
    });

    await expect(handler(weekPlanReq(), makeRes())).rejects.toMatchObject({
      status: 502,
      code: "AI_BAD_OUTPUT",
    });
    expect(warn).toHaveBeenCalledWith({
      msg: "ai_output_truncated",
      endpoint: "shopping-list",
      maxTokens: SHOPPING_LIST_MAX_TOKENS,
      outputTokens: SHOPPING_LIST_MAX_TOKENS,
    });
    expect(JSON.stringify(warn.mock.calls)).not.toContain("Вівся");
    warn.mockRestore();
  });
});
