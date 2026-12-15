import { beforeEach, describe, expect, it, type Mock, vi } from "vitest";
import fc from "fast-check";
import type { Request, Response } from "express";

vi.mock("../../lib/llm/provider.js", () => ({
  getLLMProvider: vi.fn(() => ({ name: "stub" })),
  invokeLLM: vi.fn(),
}));

import { invokeLLM as _invokeLLM } from "../../lib/llm/provider.js";
import dayPlan from "./day-plan.js";
import weekPlan, { WEEK_PLAN_MAX_BYTES } from "./week-plan.js";
import recommendRecipes from "./recommend-recipes.js";
import shoppingList from "./shopping-list.js";
import parsePantry from "./parse-pantry.js";

/**
 * Нормалізатори відповідей моделі під ворожим входом: тип поля, число поза
 * межами, гігантський рядок, вкладені обʼєкти замість рядків. Модель бачить
 * чужий текст (комора, назви страв), тож її вивід недовірений так само, як
 * тіло запиту. Генератори сідовані, тож прогін детермінований.
 */
const invokeLLM = _invokeLLM as unknown as Mock;
const SEED = 20261215;

interface FakeRes {
  statusCode: number;
  body: unknown;
  locals: Record<string, unknown>;
  status(code: number): FakeRes;
  json(payload: unknown): FakeRes;
}

function makeRes(): FakeRes & Response {
  const res: FakeRes = {
    statusCode: 200,
    body: undefined,
    locals: {},
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
  return res as FakeRes & Response;
}

type Handler = (req: Request, res: Response) => Promise<void>;

/** Повертає тіло відповіді або `null`, коли хендлер кинув контрольований 502. */
async function run(handler: Handler, body: unknown, text: string) {
  invokeLLM.mockReset();
  invokeLLM.mockResolvedValue({ ok: true, text });
  const res = makeRes();
  try {
    await handler(
      { anthropicKey: "k", user: { id: "u1" }, body } as unknown as Request,
      res,
    );
  } catch (err) {
    expect(err).toMatchObject({ status: 502, code: "AI_BAD_OUTPUT" });
    return null;
  }
  expect(res.statusCode).toBe(200);
  return res.body as Record<string, unknown>;
}

function walk(value: unknown, visit: (v: unknown) => void): void {
  visit(value);
  if (Array.isArray(value)) value.forEach((v) => walk(v, visit));
  else if (value && typeof value === "object") {
    Object.values(value).forEach((v) => walk(v, visit));
  }
}

/** Інваріанти, спільні для всіх виходів: скінченні числа, серіалізовність. */
function expectClean(out: unknown) {
  walk(out, (v) => {
    if (typeof v === "number") expect(Number.isFinite(v)).toBe(true);
  });
  expect(() => JSON.stringify(out)).not.toThrow();
}

/**
 * Обʼєкт чи масив у текстовому полі моделі не має ставати назвою: `clipText`
 * (`lib/nutritionResponse.ts`) і `String(x)` у week-plan / shopping-list
 * віддають «[object Object]», який потрапляє в план, комору й список покупок.
 * Правка: `clipText` приймає лише рядок і скінченне число, а `String(...)` у
 * week-plan.ts (label, note, meals) і shopping-list.ts (name, quantity, note)
 * замінюється на `clipText`. Зачіпає спільний `clipText` фото-нормалізаторів,
 * тож винесено власнику.
 */
function expectNoStringifiedObjects(out: unknown) {
  walk(out, (v) => {
    if (typeof v === "string") expect(v).not.toContain("[object Object]");
  });
}

const junk = fc.oneof(
  fc.jsonValue(),
  fc.string(),
  fc.constantFrom("", " ", "NaN", "-5", "1e999", "0x10", "\u0000", "\ud800"),
  fc.constantFrom(true, false, null, -1, 0, 1e308, -1e308, 2 ** 53),
  fc.string({ minLength: 3000, maxLength: 3200 }),
);
const arrOrJunk = (max: number) =>
  fc.oneof(fc.array(junk, { maxLength: max }), junk);
/** Обʼєкт, у якого кожне поле може бути відсутнім. */
const rec = (fields: Record<string, fc.Arbitrary<unknown>>) =>
  fc.record(fields, { requiredKeys: [] });
/** Масив елементів (то обʼєкт, то сміття) або сміття замість масиву. */
const list = (item: fc.Arbitrary<unknown>, max: number) =>
  fc.oneof(fc.array(fc.oneof(junk, item), { maxLength: max }), junk);
const toText = (a: fc.Arbitrary<unknown>) => a.map((v) => JSON.stringify(v));

const dayPlanText = toText(
  rec({
    meals: list(
      rec({
        type: junk,
        label: junk,
        name: junk,
        description: junk,
        ingredients: arrOrJunk(60),
        kcal: junk,
        protein_g: junk,
        fat_g: junk,
        carbs_g: junk,
      }),
      12,
    ),
    note: junk,
    totalKcal: junk,
  }),
);

const weekPlanText = toText(
  rec({
    days: list(
      rec({
        label: junk,
        note: junk,
        meals: arrOrJunk(12),
        mealEquipment: arrOrJunk(12),
      }),
      12,
    ),
  }),
);

const recipesText = toText(
  rec({
    recipes: list(
      rec({
        title: junk,
        timeMinutes: junk,
        servings: junk,
        ingredients: arrOrJunk(50),
        steps: arrOrJunk(20),
        tips: arrOrJunk(20),
        macros: fc.oneof(
          junk,
          rec({ kcal: junk, protein_g: junk, fat_g: junk, carbs_g: junk }),
        ),
      }),
      10,
    ),
  }),
);

const shoppingText = toText(
  rec({
    categories: list(
      rec({
        name: junk,
        items: list(rec({ name: junk, quantity: junk, note: junk }), 30),
      }),
      12,
    ),
  }),
);

const pantryText = fc.oneof(
  toText(
    rec({
      items: list(rec({ name: junk, qty: junk, unit: junk, notes: junk }), 120),
    }),
  ),
  junk.map((v) => (typeof v === "string" ? v : JSON.stringify(v))),
);

const num = (v: unknown) => v === null || (typeof v === "number" && v >= 0);

beforeEach(() => invokeLLM.mockReset());

describe("day-plan: сміття від моделі", () => {
  it("відповідь або 502, або обмежений і чистий план", async () => {
    await fc.assert(
      fc.asyncProperty(dayPlanText, async (text) => {
        const body = await run(dayPlan, { pantry: [], locale: "uk-UA" }, text);
        if (!body) return;
        expectClean(body);
        const plan = body["plan"] as {
          meals: Array<Record<string, unknown>>;
          totalKcal: number | null;
        };
        expect(plan.meals.length).toBeGreaterThan(0);
        expect(plan.meals.length).toBeLessThanOrEqual(6);
        for (const m of plan.meals) {
          expect(["breakfast", "lunch", "dinner", "snack"]).toContain(
            m["type"],
          );
          expect(String(m["name"]).length).toBeLessThanOrEqual(200);
          expect(String(m["description"]).length).toBeLessThanOrEqual(1000);
          expect((m["ingredients"] as string[]).length).toBeLessThanOrEqual(40);
          for (const k of ["kcal", "protein_g", "fat_g", "carbs_g"]) {
            expect(num(m[k])).toBe(true);
          }
        }
        expect(num(plan.totalKcal)).toBe(true);
        expect(body["rawText"]).toBeNull();
      }),
      { seed: SEED, numRuns: 150 },
    );
  });

  it("повтор за цілями не більше одного разу, навіть коли друга відповідь теж сміття", async () => {
    const off = JSON.stringify({
      meals: [
        {
          type: "lunch",
          name: "Суп",
          kcal: 100,
          protein_g: 1,
          fat_g: 1,
          carbs_g: 1,
        },
      ],
    });
    await fc.assert(
      fc.asyncProperty(dayPlanText, fc.boolean(), async (second, throws) => {
        invokeLLM.mockReset();
        invokeLLM.mockResolvedValueOnce({ ok: true, text: off });
        if (throws) invokeLLM.mockRejectedValueOnce(new Error("boom"));
        else invokeLLM.mockResolvedValueOnce({ ok: true, text: second });
        const res = makeRes();
        await dayPlan(
          {
            anthropicKey: "k",
            body: { pantry: [], targets: { kcal: 2000 }, locale: "uk-UA" },
          } as unknown as Request,
          res,
        );
        expect(invokeLLM).toHaveBeenCalledTimes(2);
        expect(res.statusCode).toBe(200);
        expectClean(res.body);
      }),
      { seed: SEED, numRuns: 60 },
    );
  });
});

describe("week-plan: сміття від моделі", () => {
  it("не більше 7 днів, прийоми обрізані, документ влазить у ліміт синку", async () => {
    await fc.assert(
      fc.asyncProperty(weekPlanText, async (text) => {
        const body = await run(weekPlan, { pantry: [], locale: "uk-UA" }, text);
        if (!body) return;
        expectClean(body);
        const plan = body["plan"] as {
          days: Array<{ label: string; note: string; meals: string[] }>;
          shoppingList: unknown[];
        };
        expect(plan.days.length).toBeGreaterThan(0);
        expect(plan.days.length).toBeLessThanOrEqual(7);
        expect(plan.shoppingList).toEqual([]);
        for (const d of plan.days) {
          expect(d.label.length).toBeLessThanOrEqual(40);
          expect(d.note.length).toBeLessThanOrEqual(500);
          expect(d.meals.length).toBeLessThanOrEqual(6);
          for (const meal of d.meals)
            expect(meal.length).toBeLessThanOrEqual(400);
        }
        expect(Buffer.byteLength(JSON.stringify(plan))).toBeLessThanOrEqual(
          WEEK_PLAN_MAX_BYTES,
        );
      }),
      { seed: SEED, numRuns: 150 },
    );
  });
});

describe("recommend-recipes: сміття від моделі", () => {
  it("не більше 6 рецептів, числа в межах, рядки обрізані", async () => {
    await fc.assert(
      fc.asyncProperty(recipesText, async (text) => {
        const body = await run(
          recommendRecipes,
          { pantry: [], locale: "uk-UA" },
          text,
        );
        if (!body) return;
        expectClean(body["recipes"]);
        const recipes = body["recipes"] as Array<Record<string, unknown>>;
        expect(recipes.length).toBeLessThanOrEqual(6);
        for (const r of recipes) {
          expect(String(r["title"]).length).toBeLessThanOrEqual(200);
          expect((r["ingredients"] as string[]).length).toBeLessThanOrEqual(30);
          expect((r["steps"] as string[]).length).toBeLessThanOrEqual(10);
          expect((r["tips"] as string[]).length).toBeLessThanOrEqual(8);
          const servings = r["servings"] as number | null;
          expect(servings === null || (servings >= 1 && servings <= 50)).toBe(
            true,
          );
          for (const v of Object.values(r["macros"] as object)) {
            expect(num(v)).toBe(true);
          }
        }
      }),
      { seed: SEED, numRuns: 150 },
    );
  });
});

describe("shopping-list: сміття від моделі", () => {
  it("унікальні позиції й id, жодних стрінгіфікованих обʼєктів", async () => {
    await fc.assert(
      fc.asyncProperty(shoppingText, async (text) => {
        const body = await run(
          shoppingList,
          {
            recipes: [{ title: "Омлет", ingredients: ["яйця"] }],
            pantryHandledByClient: true,
            locale: "uk-UA",
          },
          text,
        );
        if (!body) return;
        expectClean(body);
        const cats = body["categories"] as Array<{
          name: string;
          items: Array<{ id: string; name: string; quantity: string }>;
        }>;
        const names = cats.flatMap((c) =>
          c.items.map((i) => i.name.toLowerCase().replace(/\s+/g, " ").trim()),
        );
        expect(new Set(names).size).toBe(names.length);
        const ids = cats.flatMap((c) => c.items.map((i) => i.id));
        expect(new Set(ids).size).toBe(ids.length);
        expect(cats.every((c) => c.items.length > 0)).toBe(true);
      }),
      { seed: SEED, numRuns: 150 },
    );
  });
});

describe("parse-pantry: сміття від моделі", () => {
  it("не більше 80 позицій, кількість у межах, без дублів за назвою", async () => {
    await fc.assert(
      fc.asyncProperty(pantryText, async (text) => {
        const body = await run(
          parsePantry,
          { text: "яблука", locale: "uk-UA" },
          text,
        );
        if (!body) return;
        expectClean(body);
        const items = body["items"] as Array<{
          name: string;
          qty: number | null;
          unit: string | null;
        }>;
        expect(items.length).toBeLessThanOrEqual(80);
        for (const i of items) {
          expect(i.name.length).toBeGreaterThan(0);
          expect(i.name.length).toBeLessThanOrEqual(200);
          expect(i.qty === null || (i.qty >= 0 && i.qty <= 100_000)).toBe(true);
          expect(i.unit === null || i.unit.length <= 32).toBe(true);
        }
      }),
      { seed: SEED, numRuns: 150 },
    );
  });

  it("гігантська відповідь моделі обробляється без зависання", async () => {
    const items = Array.from({ length: 20_000 }, (_, i) => ({
      name: `продукт ${i}`,
      qty: i,
      unit: "г",
    }));
    const body = await run(
      parsePantry,
      { text: "x", locale: "uk-UA" },
      JSON.stringify({ items }),
    );
    expect((body?.["items"] as unknown[]).length).toBe(80);
  });
});

describe("обʼєкт замість тексту у відповіді моделі", () => {
  const cases: Array<[string, Handler, unknown, string]> = [
    [
      "day-plan",
      dayPlan,
      { pantry: [], locale: "uk-UA" },
      '{"meals":[{"name":[{}],"kcal":1}]}',
    ],
    [
      "week-plan",
      weekPlan,
      { pantry: [], locale: "uk-UA" },
      '{"days":[{"label":{},"meals":["вівсянка"]}]}',
    ],
    [
      "recommend-recipes",
      recommendRecipes,
      { pantry: [], locale: "uk-UA" },
      '{"recipes":[{"title":{}}]}',
    ],
    [
      "shopping-list",
      shoppingList,
      {
        recipes: [{ title: "Омлет", ingredients: ["яйця"] }],
        pantryHandledByClient: true,
        locale: "uk-UA",
      },
      '{"categories":[{"items":[{"name":"Яйця","quantity":{}}]}]}',
    ],
    [
      "parse-pantry",
      parsePantry,
      { text: "яблука", locale: "uk-UA" },
      '{"items":[{"name":[{}]}]}',
    ],
  ];

  for (const [name, handler, body, text] of cases) {
    it(`${name}: «[object Object]» не потрапляє у відповідь`, async () => {
      expectNoStringifiedObjects(await run(handler, body, text));
    });
  }
});
