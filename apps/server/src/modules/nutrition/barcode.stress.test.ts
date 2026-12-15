/**
 * Стрес-тести `/api/barcode`: ворожий ввід, збої й сміття від апстрімів, кеш
 * під навантаженням. Мережі немає, `fetch` і ярус каталогу мокаються.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
import type { Request, Response } from "express";
import type { BarcodeProduct } from "@sergeant/shared/schemas";

const mocks = vi.hoisted(() => ({
  lookupInCatalog: vi.fn<(b: string) => Promise<BarcodeProduct | null>>(
    async () => null,
  ),
  upsertIntoCatalog: vi.fn(async () => undefined),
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
  lookupSilpoBarcode: vi.fn(async () => null),
}));
vi.mock("./productCatalog.js", () => ({
  lookupContribution: vi.fn(async () => null),
  lookupInCatalog: mocks.lookupInCatalog,
  upsertIntoCatalog: mocks.upsertIntoCatalog,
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

const {
  default: rawHandler,
  __barcodeTestHooks,
  invalidateBarcodeCache,
} = await import("./barcode.js");
const { errorHandler } = await import("../../http/errorHandler.js");
const { createBarcodeRouter } = await import("../../routes/barcode.js");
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

const resp = (body: unknown, status = 200) =>
  ({
    ok: status < 400,
    status,
    json: async () => body,
  }) as unknown as globalThis.Response;
const htmlBody = () =>
  ({
    ok: true,
    status: 200,
    json: async () => {
      throw new SyntaxError("Unexpected token '<'");
    },
  }) as unknown as globalThis.Response;
const timeoutErr = () =>
  Object.assign(new Error("timed out"), { name: "TimeoutError" });

const OFF_OK = {
  status: 1,
  product: {
    product_name_uk: "Молоко",
    brands: "Галичина",
    nutriments: {
      "energy-kcal_100g": 60,
      proteins_100g: 3.2,
      fat_100g: 2.5,
      carbohydrates_100g: 4.8,
    },
  },
};
const USDA_OK = (gtin: string) => ({
  foods: [
    {
      description: "Greek Yogurt",
      gtinUpc: gtin,
      foodNutrients: [{ nutrientId: 1008, value: 59 }],
    },
  ],
});
const UPC_OK = { items: [{ title: "Energy Bar", brand: "Acme" }] };

type Behaviour = "miss" | "hit" | "http500" | "throw" | "html" | "timeout";
const BEHAVIOURS: Behaviour[] = [
  "miss",
  "hit",
  "http500",
  "throw",
  "html",
  "timeout",
];
const SECRET = "secret-upstream-host.internal:5432";

/** Роутить `fetch` за хостом апстріму й рахує виклики кожного. */
function routeFetch(
  plan: Record<"off" | "usda" | "upc", Behaviour>,
  gtin: string,
) {
  const calls = { off: 0, usda: 0, upc: 0 };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const u = String(url);
      const src = u.includes("openfoodfacts")
        ? "off"
        : u.includes("nal.usda.gov")
          ? "usda"
          : "upc";
      calls[src]++;
      const hit = { off: OFF_OK, usda: USDA_OK(gtin), upc: UPC_OK }[src];
      const miss = {
        off: { status: 0 },
        usda: { foods: [] },
        upc: { items: [] },
      }[src];
      switch (plan[src]) {
        case "hit":
          return resp(hit);
        case "miss":
          return resp(miss);
        case "http500":
          return resp({ error: SECRET }, 500);
        case "html":
          return htmlBody();
        case "timeout":
          throw timeoutErr();
        default:
          throw new Error(SECRET);
      }
    }),
  );
  return calls;
}

beforeEach(() => {
  __barcodeTestHooks().reset();
  mocks.lookupInCatalog.mockReset().mockResolvedValue(null);
  mocks.upsertIntoCatalog.mockReset().mockResolvedValue(undefined);
  __resetRateLimitMemoryForTests();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("barcode stress: валідація до апстрімів", () => {
  const digits = "5901234123457890123456789012345";

  it.each(Array.from({ length: 31 }, (_, n) => n))(
    "довжина %i цифр: 400 поза 8..14, інакше каскад",
    async (n) => {
      const calls = routeFetch({ off: "hit", usda: "miss", upc: "miss" }, "x");
      const res = await call({ barcode: digits.slice(0, n) });
      if (n >= 8 && n <= 14) {
        expect(res.statusCode).toBe(200);
        expect(calls.off).toBe(1);
      } else {
        expect(res.statusCode).toBe(400);
        expect(calls.off + calls.usda + calls.upc).toBe(0);
      }
    },
  );

  it.each([
    ["арабсько-індійські цифри", "١٢٣٤٥٦٧٨٩٠"],
    ["повноширинні цифри", "１２３４５６７８９０１２３"],
    ["літери", "ABCDEFGHIJKL"],
    ["33 символи", "1".repeat(33)],
    ["лише пробіли", "          "],
    ["масив", ["5901234123457", "5901234123457"]],
    ["обʼєкт", { x: "5901234123457" }],
    ["відсутній", undefined],
  ])("%s: 400, апстріми не викликаються", async (_name, barcode) => {
    const calls = routeFetch({ off: "hit", usda: "hit", upc: "hit" }, "x");
    const res = await call(barcode === undefined ? {} : { barcode });
    expect(res.statusCode).toBe(400);
    expect(calls.off + calls.usda + calls.upc).toBe(0);
    expect(mocks.lookupInCatalog).not.toHaveBeenCalled();
  });

  it("сміття навколо цифр не потрапляє в URL апстріму", async () => {
    routeFetch({ off: "hit", usda: "miss", upc: "miss" }, "x");
    await call({ barcode: "59012341/../23457;rm -rf\u0000 " });
    const url = String(vi.mocked(fetch).mock.calls[0]![0]);
    expect(url).toContain("/product/5901234123457.json?");
  });

  // Код із самих нулів не ідентифікує товару, але проходить усі три апстріми.
  // `barcode.test.ts` свідомо шле «00000000», щоб перевірити захист USDA, тож
  // відсікання до каскаду потребує узгодженого переписування того тесту.
  it.fails("код із самих нулів відсікається до апстрімів", async () => {
    const calls = routeFetch({ off: "miss", usda: "miss", upc: "miss" }, "x");
    expect((await call({ barcode: "0000000000000" })).statusCode).toBe(400);
    expect(calls.off).toBe(0);
  });

  // Продуктове рішення: OFF має живі товари з невалідною контрольною цифрою,
  // тож відсікати їх до апстріму можна лише за рішенням власника.
  it.fails(
    "EAN-13 з бітою контрольною цифрою відсікається до апстрімів",
    async () => {
      const calls = routeFetch({ off: "miss", usda: "miss", upc: "miss" }, "x");
      const res = await call({ barcode: "5901234123458" });
      expect(res.statusCode).toBe(400);
      expect(calls.off).toBe(0);
    },
  );
});

describe("barcode stress: каскад апстрімів (усі комбінації)", () => {
  const code = "5901234123457";
  const combos = BEHAVIOURS.flatMap((off) =>
    BEHAVIOURS.flatMap((usda) => BEHAVIOURS.map((upc) => ({ off, usda, upc }))),
  );

  it.each(combos)("OFF=$off USDA=$usda UPC=$upc", async (plan) => {
    routeFetch(plan, code);
    const res = await call({ barcode: code });
    const order = ["off", "usda", "upc"] as const;
    const winner = order.find((s) => plan[s] === "hit");
    const failed = order.some((s) =>
      ["http500", "throw", "html", "timeout"].includes(plan[s]),
    );
    if (winner) {
      expect(res.statusCode).toBe(200);
      expect(res.body).toMatchObject({
        product: {
          source: { off: "off", usda: "usda", upc: "upcitemdb" }[winner],
        },
      });
    } else {
      expect(res.statusCode).toBe(failed ? 503 : 404);
    }
    expect(res.statusCode).not.toBe(500);
    expect(JSON.stringify(res.body)).not.toContain(SECRET);
  });
});

describe("barcode stress: сміття від апстріму не отруює кеш", () => {
  const code = "5901234123457";

  it.each([
    ["нестрокова назва", { product_name: 123 }],
    [
      "відʼємні ккал",
      { product_name: "Х", nutriments: { "energy-kcal_100g": -50 } },
    ],
    [
      "ккал понад фізичну межу",
      { product_name: "Х", nutriments: { "energy-kcal_100g": 1e9 } },
    ],
    [
      "білки понад 100 г",
      { product_name: "Х", nutriments: { proteins_100g: 5000 } },
    ],
  ])("OFF: %s не дає 500 і не кешується як продукт", async (_n, product) => {
    routeFetch({ off: "miss", usda: "miss", upc: "miss" }, code);
    vi.mocked(fetch).mockImplementation(async (url) =>
      String(url).includes("openfoodfacts")
        ? resp({ status: 1, product })
        : resp(String(url).includes("usda") ? { foods: [] } : { items: [] }),
    );
    const first = await call({ barcode: code });
    const second = await call({ barcode: code });
    expect(first.statusCode).toBe(404);
    expect(second.statusCode).toBe(404);
  });

  it.each(["html", "http500"] as const)(
    "OFF %s + решта miss: 503, збій не кешується як «не знайдено»",
    async (bad) => {
      const calls = routeFetch({ off: bad, usda: "miss", upc: "miss" }, code);
      expect((await call({ barcode: code })).statusCode).toBe(503);
      expect((await call({ barcode: code })).statusCode).toBe(503);
      expect(calls.off).toBe(2);
      expect(__barcodeTestHooks().cacheSize()).toBe(0);
    },
  );

  it("null серед foods USDA не губить справжній збіг після нього", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        String(url).includes("openfoodfacts")
          ? resp({ status: 0 })
          : resp({ foods: [null, 7, ...USDA_OK(code).foods] }),
      ),
    );
    const res = await call({ barcode: code });
    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({ product: { source: "usda" } });
  });

  it("помилка апстріму не сидить у кеші: після відновлення джерела знову 200", async () => {
    routeFetch({ off: "http500", usda: "miss", upc: "miss" }, code);
    expect((await call({ barcode: code })).statusCode).toBe(503);
    routeFetch({ off: "hit", usda: "miss", upc: "miss" }, code);
    expect((await call({ barcode: code })).statusCode).toBe(200);
  });
});

describe("barcode stress: кеш хітів і промахів", () => {
  it("еквівалентні коди (UPC-A, EAN-13, без провідних нулів) ділять один запис", async () => {
    const calls = routeFetch({ off: "hit", usda: "miss", upc: "miss" }, "x");
    for (const b of [
      "036000291452",
      "0036000291452",
      "0000036000291452".slice(2),
    ]) {
      expect((await call({ barcode: b })).statusCode).toBe(200);
    }
    expect(calls.off).toBe(1);
    expect(__barcodeTestHooks().cacheSize()).toBe(1);
  });

  it("інвалідація за EAN-13 скидає запис, закешований сканом UPC-A", async () => {
    routeFetch({ off: "hit", usda: "miss", upc: "miss" }, "x");
    expect((await call({ barcode: "036000291452" })).statusCode).toBe(200);
    expect(__barcodeTestHooks().cacheSize()).toBe(1);
    invalidateBarcodeCache("0036000291452");
    expect(__barcodeTestHooks().cacheSize()).toBe(0);
  });

  it("5000 унікальних кодів не виводять кеш за стелю", async () => {
    const product = {
      name: "Х",
      brand: null,
      kcal_100g: 1,
      protein_100g: 1,
      fat_100g: 1,
      carbs_100g: 1,
      servingSize: null,
      servingGrams: null,
      source: "off" as const,
    };
    mocks.lookupInCatalog.mockResolvedValue(product);
    const { maxSize } = __barcodeTestHooks().config();
    for (let i = 1; i <= 5000; i++) {
      await call({ barcode: String(10_000_000 + i) });
      expect(__barcodeTestHooks().cacheSize()).toBeLessThanOrEqual(maxSize);
    }
    expect(maxSize).toBeLessThanOrEqual(1000);
  });

  it("1500 унікальних промахів теж упираються в стелю", async () => {
    routeFetch({ off: "miss", usda: "miss", upc: "miss" }, "x");
    const { maxSize } = __barcodeTestHooks().config();
    for (let i = 1; i <= 1500; i++) {
      expect((await call({ barcode: String(20_000_000 + i) })).statusCode).toBe(
        404,
      );
    }
    expect(__barcodeTestHooks().cacheSize()).toBe(Math.min(1500, maxSize));
  });

  // Каскад не обʼєднує одночасні однакові запити: N скануючих = N проходів
  // по квотах OFF/USDA/UPCitemdb. Лікування (in-flight Map на ключ) це зміна
  // моделі кешу, тож потребує рішення власника.
  it.fails(
    "20 паралельних однакових запитів дають один прохід каскаду",
    async () => {
      let release: () => void = () => {};
      const gate = new Promise<void>((r) => (release = r));
      let offCalls = 0;
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => {
          offCalls++;
          await gate;
          return resp(OFF_OK);
        }),
      );
      const all = Promise.all(
        Array.from({ length: 20 }, () => call({ barcode: "5901234123457" })),
      );
      await new Promise((r) => setTimeout(r, 10));
      release();
      const results = await all;
      expect(results.every((r) => r.statusCode === 200)).toBe(true);
      expect(offCalls).toBe(1);
    },
  );
});

describe("barcode stress: роутер", () => {
  function app() {
    const a = express();
    a.use(createBarcodeRouter());
    a.use(errorHandler);
    return a;
  }
  const catalogHit: BarcodeProduct = {
    name: "Х",
    brand: null,
    kcal_100g: 1,
    protein_100g: 1,
    fat_100g: 1,
    carbs_100g: 1,
    servingSize: null,
    servingGrams: null,
    source: "off",
  };

  it("30 запитів за хвилину проходять, 31-й отримує 429 до хендлера", async () => {
    mocks.lookupInCatalog.mockResolvedValue(catalogHit);
    const a = app();
    for (let i = 0; i < 30; i++) {
      const r = await request(a).get("/api/barcode?barcode=5901234123457");
      expect(r.status).toBe(200);
      expect(r.headers["cache-control"]).toContain("public");
    }
    const before = mocks.lookupInCatalog.mock.calls.length;
    const blocked = await request(a).get("/api/barcode?barcode=5901234123457");
    expect(blocked.status).toBe(429);
    expect(mocks.lookupInCatalog.mock.calls.length).toBe(before);
  });

  it("добовий бакет (300) спрацьовує, хоча хвилинний щоразу скидається", async () => {
    mocks.lookupInCatalog.mockResolvedValue(catalogHit);
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const a = app();
      let blockedAt = 0;
      for (let i = 1; i <= 310 && !blockedAt; i++) {
        if (i % 30 === 1) vi.setSystemTime(Date.now() + 61_000);
        const r = await request(a).get("/api/barcode?barcode=5901234123457");
        if (r.status === 429) blockedAt = i;
      }
      expect(blockedAt).toBe(301);
    } finally {
      vi.useRealTimers();
    }
  });
});
