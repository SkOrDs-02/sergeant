import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Request, Response } from "express";
import type { BarcodeProduct } from "@sergeant/shared/schemas";

/**
 * Місце zakaz.ua в каскаді штрихкодів. Сам запит до stores-api тримає
 * `zakazLookup.test.ts`; тут лише порядок джерел і write-through.
 */
const mocks = vi.hoisted(() => ({
  lookupZakaz: vi.fn<
    (b: string) => Promise<{ product: BarcodeProduct | null; skipped: boolean }>
  >(async () => ({ product: null, skipped: false })),
  lookupInCatalog: vi.fn<(b: string) => Promise<BarcodeProduct | null>>(
    async () => null,
  ),
  upsertIntoCatalog: vi.fn(async () => undefined),
}));

vi.mock("../../auth.js", () => ({ getSessionUser: vi.fn(async () => null) }));
vi.mock("../silpo/foodSource.js", () => ({
  isSilpoConnectedUser: vi.fn(async () => false),
  lookupSilpoBarcode: vi.fn(async () => null),
}));
vi.mock("./zakazLookup.js", () => ({ lookupZakazBarcode: mocks.lookupZakaz }));
const lookupContributionMock = vi.hoisted(() =>
  vi.fn<(barcode: string) => Promise<BarcodeProduct | null>>(async () => null),
);
vi.mock("./productContributions.js", () => ({
  lookupContribution: lookupContributionMock,
}));

vi.mock("./productCatalog.js", () => ({
  lookupInCatalog: mocks.lookupInCatalog,
  upsertIntoCatalog: mocks.upsertIntoCatalog,
}));
vi.mock("./upstreamBudget.js", () => ({
  UPSTREAM_BUDGET_EXHAUSTED: "UpstreamBudgetExhaustedError",
  tryConsumeUpstreamBudget: async () => true,
  consumeUpstreamBudgetOrThrow: async () => undefined,
}));

const { default: handler, __barcodeTestHooks } = await import("./barcode.js");

function mockRes() {
  const res = {
    statusCode: 200,
    body: undefined as unknown,
    headers: {} as Record<string, string>,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      this.body = payload;
      return this;
    },
    setHeader(name: string, value: string) {
      this.headers[name] = value;
      return this;
    },
  };
  return res as typeof res & Response;
}

const req = (barcode: string) => ({ query: { barcode } }) as unknown as Request;

const ZAKAZ_MILK: BarcodeProduct = {
  name: "Молоко Галичина ультрапастеризоване 2,5% 950г",
  brand: "Галичина",
  kcal_100g: 53,
  protein_100g: 2.8,
  fat_100g: 2.5,
  carbs_100g: 4.7,
  servingSize: null,
  servingGrams: null,
  source: "zakaz",
  imageUrl: null,
};

describe("barcode handler — zakaz.ua у каскаді", () => {
  beforeEach(() => {
    __barcodeTestHooks().reset();
    vi.restoreAllMocks();
    mocks.lookupZakaz.mockReset();
    mocks.lookupZakaz.mockResolvedValue({ product: null, skipped: false });
    mocks.upsertIntoCatalog.mockClear();
  });

  it("OFF не знає коду: zakaz.ua дає продукт, USDA і UPCitemdb не питаються, рядок пишеться в каталог", async () => {
    const fetchSpy = vi.spyOn(global, "fetch").mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ status: 0 }),
    } as never);
    mocks.lookupZakaz.mockResolvedValue({
      product: ZAKAZ_MILK,
      skipped: false,
    });

    const res = mockRes();
    await handler(req("4820222760249"), res);

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ product: ZAKAZ_MILK });
    const urls = fetchSpy.mock.calls.map((c) => String(c[0]));
    expect(urls).toHaveLength(1);
    expect(urls[0]).toContain("openfoodfacts.org");
    expect(mocks.upsertIntoCatalog).toHaveBeenCalledWith(
      "4820222760249",
      ZAKAZ_MILK,
    );
  });

  it("hit в OFF не витрачає запит до zakaz.ua", async () => {
    vi.spyOn(global, "fetch").mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        status: 1,
        product: {
          product_name_uk: "Молоко",
          nutriments: { "energy-kcal_100g": 60 },
        },
      }),
    } as never);

    const res = mockRes();
    await handler(req("4820000000017"), res);

    expect(res.statusCode).toBe(200);
    expect(mocks.lookupZakaz).not.toHaveBeenCalled();
  });

  it("hit у каталозі не питає ні OFF, ні zakaz.ua", async () => {
    const fetchSpy = vi.spyOn(global, "fetch");
    mocks.lookupInCatalog.mockResolvedValueOnce(ZAKAZ_MILK);

    const res = mockRes();
    await handler(req("4820222760249"), res);

    expect(res.statusCode).toBe(200);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(mocks.lookupZakaz).not.toHaveBeenCalled();
  });

  it("zakaz.ua не відповів, решта miss: 404 без кешу, наступний скан питає знову", async () => {
    vi.spyOn(global, "fetch").mockImplementation(async (url) => {
      const u = String(url);
      const body = u.includes("openfoodfacts")
        ? { status: 0 }
        : u.includes("nal.usda.gov")
          ? { foods: [] }
          : { items: [] };
      return { ok: true, status: 200, json: async () => body } as never;
    });
    mocks.lookupZakaz.mockResolvedValue({ product: null, skipped: true });

    const res = mockRes();
    await handler(req("4820222760249"), res).catch(() => undefined);
    expect(res.headers["Cache-Control"]).toBe("no-store");

    await handler(req("4820222760249"), mockRes()).catch(() => undefined);
    expect(mocks.lookupZakaz).toHaveBeenCalledTimes(2);
  });
});
