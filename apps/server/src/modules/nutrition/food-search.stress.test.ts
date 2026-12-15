/**
 * Стрес-тести `/api/food-search`: ворожий запит, збої й сміття від апстрімів,
 * стабільність видачі. Мережі немає, `fetch` і власні джерела мокаються.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import fc from "fast-check";
import request from "supertest";
import type { Request, Response } from "express";
import {
  FoodSearchSuccessSchema,
  type FoodSearchProduct,
} from "@sergeant/shared/schemas";

const mocks = vi.hoisted(() => ({
  searchCatalog: vi.fn<(q: string, n: number) => Promise<unknown[]>>(
    async () => [],
  ),
  searchGenericFoods: vi.fn<(q: string, n: number) => Promise<unknown[]>>(
    async () => [],
  ),
}));

vi.mock("../../auth.js", () => ({ getSessionUser: vi.fn(async () => null) }));
vi.mock("../../env.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../env.js")>();
  return {
    ...actual,
    env: new Proxy(actual.env, {
      get: (target, prop) =>
        prop === "SILPO_ENABLED" ? false : Reflect.get(target, prop),
    }),
  };
});
vi.mock("../silpo/foodSource.js", () => ({
  isSilpoConnectedUser: vi.fn(async () => false),
  searchSilpoProducts: vi.fn(async () => []),
}));
vi.mock("./productCatalog.js", () => ({
  searchCatalog: mocks.searchCatalog,
  lookupInCatalog: vi.fn(async () => null),
  upsertIntoCatalog: vi.fn(async () => undefined),
}));
vi.mock("./genericFoods.js", () => ({
  searchGenericFoods: mocks.searchGenericFoods,
  seedGenericFoods: vi.fn(async () => 0),
}));
vi.mock("./upstreamBudget.js", () => ({
  UPSTREAM_BUDGET_EXHAUSTED: "UpstreamBudgetExhaustedError",
  tryConsumeUpstreamBudget: vi.fn(async () => true),
  consumeUpstreamBudgetOrThrow: vi.fn(async () => undefined),
}));
// Лімітер без Postgres падає в in-memory фолбек (failMode "open").
vi.mock("../../db.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../db.js")>();
  const pool = {
    query: vi.fn(async () => {
      throw new Error("no db in unit test");
    }),
    connect: vi.fn(),
    on: vi.fn(),
  };
  return { ...actual, default: pool, pool };
});

const { default: rawHandler, stableId } = await import("./food-search.js");
const { errorHandler } = await import("../../http/errorHandler.js");
const { createFoodSearchRouter } = await import("../../routes/food-search.js");
const { __resetRateLimitMemoryForTests } =
  await import("../../http/rateLimit.js");

interface TestRes {
  statusCode: number;
  body: unknown;
  headers: Record<string, string>;
  status(code: number): TestRes;
  json(payload: unknown): TestRes;
  setHeader(name: string, value: string): TestRes;
}

function mockRes(): TestRes & Response {
  const res: TestRes = {
    statusCode: 200,
    body: undefined,
    headers: {},
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
    setHeader(name, value) {
      this.headers[name] = value;
      return this;
    },
  };
  return res as TestRes & Response;
}

/** Хендлер + центральний errorHandler: те, що реально побачить клієнт. */
async function call(query: Record<string, unknown>) {
  const req = { query } as unknown as Request;
  const res = mockRes();
  try {
    await rawHandler(req, res);
  } catch (err) {
    errorHandler(err, req, res, () => {});
  }
  return res;
}

const items = (res: { body: unknown }) =>
  ((res.body as { products?: FoodSearchProduct[] }).products ??
    []) as FoodSearchProduct[];

const resp = (body: unknown, status = 200) =>
  ({ ok: status < 400, status, json: async () => body }) as unknown as Response;
const htmlBody = () =>
  ({
    ok: true,
    status: 200,
    json: async () => {
      throw new SyntaxError("Unexpected token '<'");
    },
  }) as unknown as Response;

const nutr = (kcal: number) => ({
  "energy-kcal_100g": kcal,
  proteins_100g: 1,
  fat_100g: 1,
  carbohydrates_100g: 1,
});
const OFF_UK = {
  code: "111",
  product_name_uk: "Молоко Галичина",
  brands: "Галичина",
  nutriments: nutr(60),
};
const OFF_EN = {
  code: "222",
  product_name: "Milk Garden",
  brands: "Garden",
  nutriments: nutr(61),
};
const USDA_FOOD = {
  fdcId: 9,
  description: "Milk, whole",
  foodNutrients: [{ nutrientId: 1008, value: 62 }],
};

type Source = "offUk" | "offEn" | "usda";
type Plan = Record<Source, "ok" | "http500" | "throw" | "html" | "timeout">;
type Payloads = Partial<Record<Source, unknown>>;

/** Роутить `fetch` за апстрімом; `payloads` перекривають успішне тіло. */
function routeFetch(plan: Plan, payloads: Payloads = {}) {
  const seen: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const u = new URL(String(url));
      seen.push(String(url));
      const src: Source = u.hostname.includes("usda")
        ? "usda"
        : u.searchParams.get("langs") === "en"
          ? "offEn"
          : "offUk";
      const dflt = {
        offUk: { hits: [OFF_UK] },
        offEn: { hits: [OFF_EN] },
        usda: { foods: [USDA_FOOD] },
      }[src];
      switch (plan[src]) {
        case "ok":
          return resp(src in payloads ? payloads[src] : dflt);
        case "http500":
          return resp({ error: SECRET }, 500);
        case "html":
          return htmlBody();
        case "timeout":
          throw Object.assign(new Error(SECRET), { name: "TimeoutError" });
        default:
          throw new Error(SECRET);
      }
    }),
  );
  return seen;
}
const SECRET = "secret-upstream-host.internal:5432";
const ALL_OK: Plan = { offUk: "ok", offEn: "ok", usda: "ok" };
const EMPTY = { hits: [], foods: [] };

beforeEach(() => {
  mocks.searchCatalog.mockReset().mockResolvedValue([]);
  mocks.searchGenericFoods.mockReset().mockResolvedValue([]);
  __resetRateLimitMemoryForTests();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("food-search stress: ворожий запит", () => {
  const LUCENE = /[+\-!(){}[\]^"~*?:\\/&|]/;
  const hostile: Array<[string, unknown]> = [
    ["порожній", ""],
    ["пробіли", "     "],
    ["1 символ", "м"],
    ["нуль-байт", "мол\u0000око"],
    ["керівні", "\u0001\u0002\u0003\u001b[31m"],
    ["сурогатні пари", "😀😀🍎🍎"],
    ["самотній сурогат", "ab\uD800cd"],
    ["RTL", "\u202Eмолоко\u202C"],
    ["SQL-метасимволи", "100%_'; DROP TABLE product_catalog;--"],
    ["regex ReDoS", "(a+)+$"],
    ["Lucene", 'кефір (AND "x" OR :y'],
    ["масив", ["a", "b"]],
    ["обʼєкт", { x: "1" }],
    ["відсутній", undefined],
  ];

  it.each(hostile)(
    "%s: 200 або 4xx, ніколи 500; запит до OFF без службових символів",
    async (_n, q) => {
      const seen = routeFetch(ALL_OK, {
        offUk: EMPTY,
        offEn: EMPTY,
        usda: EMPTY,
      });
      const res = await call(q === undefined ? {} : { q });
      expect([200, 400]).toContain(res.statusCode);
      for (const url of seen.filter((u) => u.includes("openfoodfacts"))) {
        const sent = new URL(url).searchParams.get("q") ?? "";
        expect(sent).not.toMatch(LUCENE);
        expect(sent.trim()).not.toBe("");
      }
    },
  );

  it("властивість: довільний юнікод-рядок до 150 символів не дає 5xx", async () => {
    routeFetch(ALL_OK, { offUk: EMPTY, offEn: EMPTY, usda: EMPTY });
    await fc.assert(
      fc.asyncProperty(
        fc.oneof(
          fc.fullUnicodeString({ maxLength: 150 }),
          fc.string({ maxLength: 150 }),
        ),
        async (q) => {
          const res = await call({ q });
          expect([200, 400]).toContain(res.statusCode);
        },
      ),
      { seed: 20261215, numRuns: 200 },
    );
  });

  it.each([
    ["limit -1", { q: "молоко", limit: "-1" }],
    ["limit 0", { q: "молоко", limit: "0" }],
    ["limit 21", { q: "молоко", limit: "21" }],
    ["limit 1e9", { q: "молоко", limit: "1e9" }],
    ["limit NaN", { q: "молоко", limit: "NaN" }],
    ["limit порожній", { q: "молоко", limit: "" }],
    ["limit масив", { q: "молоко", limit: ["1", "2"] }],
    ["limit обʼєкт", { q: "молоко", limit: { a: "1" } }],
  ])("%s: 400 до апстрімів", async (_n, query) => {
    const seen = routeFetch(ALL_OK);
    expect((await call(query)).statusCode).toBe(400);
    expect(seen).toHaveLength(0);
  });

  it("запит довший за ліміт відсікається за мілісекунди, без апстрімів", async () => {
    const seen = routeFetch(ALL_OK);
    for (const q of [
      "a".repeat(100_000),
      " ".repeat(50_000) + "a",
      "(".repeat(60_000),
    ]) {
      const t = performance.now();
      expect((await call({ q })).statusCode).toBe(400);
      expect(performance.now() - t).toBeLessThan(200);
    }
    expect(seen).toHaveLength(0);
  });

  it("патологічні запити максимальної довжини обробляються швидко", async () => {
    routeFetch(ALL_OK, { offUk: EMPTY, offEn: EMPTY, usda: EMPTY });
    const patterns = [
      "(".repeat(120),
      "a ".repeat(60),
      `${"a".repeat(60)}!${"a".repeat(59)}`,
      "\\".repeat(120),
    ];
    for (const q of patterns) {
      const t = performance.now();
      await call({ q });
      expect(performance.now() - t).toBeLessThan(500);
    }
  });
});

describe("food-search stress: каскад апстрімів (усі комбінації)", () => {
  const modes = ["ok", "http500", "throw", "html", "timeout"] as const;
  const combos: Plan[] = modes.flatMap((offUk) =>
    modes.flatMap((offEn) => modes.map((usda) => ({ offUk, offEn, usda }))),
  );

  it.each(combos)("offUk=$offUk offEn=$offEn usda=$usda", async (plan) => {
    routeFetch(plan);
    const res = await call({ q: "молоко" });
    const live = (Object.keys(plan) as Source[]).filter(
      (s) => plan[s] === "ok",
    );
    if (live.length === 0) {
      expect(res.statusCode).toBe(503);
      expect(res.headers["Cache-Control"]).toBe("no-store");
    } else {
      expect(res.statusCode).toBe(200);
      const names = items(res).map((p) => p.name);
      if (plan.offUk === "ok") expect(names).toContain("Молоко Галичина");
      if (plan.offEn === "ok") expect(names).toContain("Milk Garden");
      if (plan.usda === "ok") expect(names).toContain("Milk, whole");
    }
    expect(JSON.stringify(res.body)).not.toContain(SECRET);
  });
});

describe("food-search stress: сміття від апстріму", () => {
  const good = { hits: [OFF_UK] };
  const fine = (offUk: unknown, usda: unknown = EMPTY) =>
    routeFetch(ALL_OK, { offUk, offEn: EMPTY, usda });

  it.each([
    ["hits рядок", { hits: "x" }],
    ["hits обʼєкт", { hits: { a: 1 } }],
    ["hits число", { hits: 5 }],
    ["тіло null", null],
    ["тіло рядок", "<html>"],
  ])("OFF: %s не дає 500, USDA-результат живий", async (_n, bad) => {
    fine(bad, { foods: [USDA_FOOD] });
    const res = await call({ q: "молоко" });
    expect(res.statusCode).toBe(200);
    expect(items(res).map((p) => p.name)).toContain("Milk, whole");
  });

  it.each([
    ["foods рядок", { foods: "x" }],
    ["foods обʼєкт", { foods: {} }],
    ["тіло null", null],
  ])("USDA: %s не дає 500, OFF-результат живий", async (_n, bad) => {
    fine(good, bad);
    const res = await call({ q: "молоко" });
    expect(res.statusCode).toBe(200);
    expect(items(res).map((p) => p.name)).toContain("Молоко Галичина");
  });

  it("зіпсовані елементи в hits/foods не гублять справні поруч", async () => {
    fine(
      {
        hits: [
          null,
          7,
          "s",
          [],
          { product_name_uk: 123, nutriments: nutr(5) },
          OFF_UK,
        ],
      },
      {
        foods: [
          null,
          { description: 5 },
          { description: "Milk", foodNutrients: "x" },
          { description: "Milk", foodNutrients: [null] },
          USDA_FOOD,
        ],
      },
    );
    const res = await call({ q: "молоко" });
    expect(res.statusCode).toBe(200);
    expect(items(res).map((p) => p.name)).toEqual(
      expect.arrayContaining(["Молоко Галичина", "Milk, whole"]),
    );
  });

  it.each([
    ["порція abc", { serving_quantity: "abc" }],
    ["порція 1e999", { serving_quantity: Number.POSITIVE_INFINITY }],
    ["порція відʼємна", { serving_quantity: -40 }],
    ["порція 0.4", { serving_quantity: 0.4 }],
  ])("OFF: %s: рядок живий, порція валідна", async (_n, extra) => {
    fine({ hits: [{ ...OFF_UK, ...extra }] });
    const res = await call({ q: "молоко" });
    expect(res.statusCode).toBe(200);
    const row = items(res).find((p) => p.name === "Молоко Галичина");
    expect(row).toBeDefined();
    expect(row!.defaultGrams).toBeGreaterThan(0);
    expect(Number.isFinite(row!.defaultGrams)).toBe(true);
  });

  it.each([
    ["відʼємні ккал", nutr(-50)],
    ["ккал 1e9", nutr(1e9)],
    ["білки 5000", { ...nutr(60), proteins_100g: 5000 }],
  ])("OFF: %s не потрапляють у відповідь", async (_n, nutriments) => {
    fine({
      hits: [
        { ...OFF_UK, nutriments },
        {
          ...OFF_UK,
          code: "9",
          product_name_uk: "Молоко чисте",
          nutriments: nutr(55),
        },
      ],
    });
    const res = await call({ q: "молоко" });
    expect(res.statusCode).toBe(200);
    for (const p of items(res)) {
      for (const v of Object.values(p.per100)) {
        expect(Number.isFinite(v) && v >= 0 && v <= 1000).toBe(true);
      }
    }
    expect(items(res).map((p) => p.name)).toContain("Молоко чисте");
  });

  it("50 000 хітів і назва на 200 000 символів: відповідь у межах limit, швидко", async () => {
    const hits = Array.from({ length: 50_000 }, (_, i) => ({
      ...OFF_UK,
      code: String(i + 1),
      product_name_uk: `Молоко ${i}`,
    }));
    hits.push({
      ...OFF_UK,
      code: "7",
      product_name_uk: "Молоко" + "я".repeat(200_000),
    });
    fine({ hits });
    const t = performance.now();
    const res = await call({ q: "молоко", limit: "5" });
    expect(res.statusCode).toBe(200);
    expect(items(res)).toHaveLength(5);
    expect(performance.now() - t).toBeLessThan(3000);
  });

  it("властивість: КБЖВ і порція у відповіді завжди скінченні й у фізичних межах", async () => {
    const weird = fc.oneof(
      fc.double({ noDefaultInfinity: false, noNaN: false }),
      fc.constantFrom("abc", "", "1e999", "-1", null, true, [], {}, 1e308, -0),
      fc.integer({ min: -5000, max: 5000 }),
    );
    const hit = fc.record({
      code: fc.option(fc.stringMatching(/^[0-9]{1,6}$/), { nil: undefined }),
      product_name_uk: fc.constantFrom("Молоко А", "Молоко Б", "Молоко В"),
      serving_quantity: weird,
      nutriments: fc.record({
        "energy-kcal_100g": weird,
        proteins_100g: weird,
        fat_100g: weird,
        carbohydrates_100g: weird,
        "energy-kj_100g": weird,
      }),
    });
    await fc.assert(
      fc.asyncProperty(fc.array(hit, { maxLength: 8 }), async (hits) => {
        fine({ hits });
        const res = await call({ q: "молоко" });
        expect(res.statusCode).toBe(200);
        expect(FoodSearchSuccessSchema.safeParse(res.body).success).toBe(true);
        for (const p of items(res)) {
          for (const v of Object.values(p.per100)) {
            expect(v >= 0 && v <= 1000).toBe(true);
          }
          expect(p.defaultGrams > 0 && Number.isFinite(p.defaultGrams)).toBe(
            true,
          );
        }
      }),
      { seed: 424242, numRuns: 150 },
    );
  });
});

describe("food-search stress: стабільність видачі", () => {
  it("перестановка відповіді апстріму не міняє набір результатів", async () => {
    const hits = Array.from({ length: 6 }, (_, i) => ({
      ...OFF_UK,
      code: String(100 + i),
      product_name_uk: `Молоко ${i}`,
      brands: `Бренд ${i}`,
    }));
    const idsFor = async (order: typeof hits) => {
      routeFetch(ALL_OK, { offUk: { hits: order }, offEn: EMPTY, usda: EMPTY });
      return items(await call({ q: "молоко", limit: "20" })).map((p) => p.id);
    };
    const base = (await idsFor(hits)).sort();
    await fc.assert(
      fc.asyncProperty(
        fc.shuffledSubarray(hits, { minLength: 6, maxLength: 6 }),
        async (order) => {
          expect((await idsFor(order)).sort()).toEqual(base);
        },
      ),
      { seed: 7, numRuns: 40 },
    );
  });

  it("у відповіді немає дублів за id", async () => {
    // Той самий код OFF під різними назвами (uk і en гілки пошуку).
    routeFetch(ALL_OK, {
      offUk: { hits: [{ ...OFF_UK, code: "5" }] },
      offEn: { hits: [{ ...OFF_EN, code: "5", product_name: "Milk 5" }] },
      usda: EMPTY,
    });
    const ids = items(await call({ q: "молоко", limit: "20" })).map(
      (p) => p.id,
    );
    expect(new Set(ids).size).toBe(ids.length);
  });

  const sample = () =>
    fc.sample(fc.stringMatching(/^[а-яіїєґ]{4,16}$/), {
      seed: 99,
      numRuns: 20_000,
    });

  // Заміряно: 21 колізія на 20 000 різних назв (32-бітний хеш «×31», відомі
  // збіги на кшталт 'а'·31+'я' == 'б'·31+'а'). Заміна хеша змінює вже видані
  // id, тож потрібне рішення власника.
  it.fails("stableId: 20 000 різних назв дають 20 000 різних id", () => {
    const names = [...new Set(sample())];
    const ids = new Set(names.map((n) => stableId("off", [n])));
    expect(ids.size).toBe(names.length);
  });

  it.fails("stableId: різні назви не дають однакового id", () => {
    expect(stableId("off", ["ба"])).not.toBe(stableId("off", ["ая"]));
  });

  // Рішення власника P11 (аудит 2026-09-29): на кириличний запит ховати
  // англійські записи USDA, якщо є україномовний результат. Не реалізовано.
  it.fails(
    "P11: англійський USDA-запис ховається, коли є україномовний",
    async () => {
      routeFetch({ offUk: "ok", offEn: "ok", usda: "ok" });
      const names = items(await call({ q: "молоко", limit: "20" })).map(
        (p) => p.name,
      );
      expect(names).toContain("Молоко Галичина");
      expect(names).not.toContain("Milk, whole");
    },
  );
});

describe("food-search stress: роутер", () => {
  const own = Array.from({ length: 8 }, (_, i) => ({
    id: `gen_${i}`,
    name: `Молоко ${i}`,
    brand: null,
    source: "usda",
    per100: { kcal: 60, protein_g: 3, fat_g: 3, carbs_g: 5 },
    defaultGrams: 100,
  }));
  const app = () => {
    const a = express();
    a.use(createFoodSearchRouter());
    a.use(errorHandler);
    return a;
  };

  it("40 запитів за хвилину проходять (public cache), 41-й отримує 429", async () => {
    mocks.searchGenericFoods.mockResolvedValue(own);
    const a = app();
    for (let i = 0; i < 40; i++) {
      const r = await request(a).get("/api/food-search?q=молоко");
      expect(r.status).toBe(200);
      expect(r.headers["cache-control"]).toContain("public");
    }
    const calls = mocks.searchGenericFoods.mock.calls.length;
    expect((await request(a).get("/api/food-search?q=молоко")).status).toBe(
      429,
    );
    expect(mocks.searchGenericFoods.mock.calls.length).toBe(calls);
  });

  it("добовий бакет (600) спрацьовує, хоча хвилинний щоразу скидається", async () => {
    mocks.searchGenericFoods.mockResolvedValue(own);
    vi.useFakeTimers({ toFake: ["Date"] });
    const a = app();
    let blockedAt = 0;
    for (let i = 1; i <= 610 && !blockedAt; i++) {
      if (i % 40 === 1) vi.setSystemTime(Date.now() + 61_000);
      const r = await request(a).get("/api/food-search?q=молоко");
      if (r.status === 429) blockedAt = i;
    }
    expect(blockedAt).toBe(601);
  });
});
