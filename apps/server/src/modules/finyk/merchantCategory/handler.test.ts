// Ендпоінт кроку 5 каскаду: шар БД і резолвер підмінені, модель недосяжна.
import { MERCHANT_MODEL_CATALOG_VERSION } from "@sergeant/finyk-domain/lib/merchantModelCategory";
import type { Request, Response } from "express";
import { normalizeMerchantKey } from "@sergeant/finyk-domain/lib";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { lookupMerchantCategories, schedule } = vi.hoisted(() => ({
  lookupMerchantCategories: vi.fn(),
  schedule: vi.fn(),
}));

vi.mock("./cache.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./cache.js")>()),
  lookupMerchantCategories,
}));
vi.mock("./resolver.js", () => ({
  getMerchantCategoryResolver: () => ({ schedule }),
}));

import {
  resolveMerchantCategoriesHandler,
  resolveMerchantsCost,
} from "./handler.js";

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

const req = (body: unknown) => ({ body }) as unknown as Request;

const OPAQUE = "ФОП Ковальчук Ірина";
const OPAQUE_KEY = normalizeMerchantKey(OPAQUE);

beforeEach(() => {
  vi.clearAllMocks();
  lookupMerchantCategories.mockResolvedValue(new Map());
});

describe("POST /api/finyk/merchant-categories/resolve", () => {
  it("кеш-хіт: resolved з категорією й впевненістю, модель не кличеться", async () => {
    lookupMerchantCategories.mockResolvedValue(
      new Map([
        [
          OPAQUE_KEY,
          {
            merchantKey: OPAQUE_KEY,
            categoryId: "beauty",
            confidence: 0.9,
            source: "ai",
          },
        ],
      ]),
    );
    const res = makeRes();
    await resolveMerchantCategoriesHandler(
      req({ merchants: [{ description: OPAQUE, mcc: 7299 }] }),
      res,
    );
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({
      catalogVersion: MERCHANT_MODEL_CATALOG_VERSION,
      entries: [
        {
          status: "resolved",
          merchantKey: OPAQUE_KEY,
          categoryId: "beauty",
          confidence: 0.9,
        },
      ],
    });
    expect(schedule).not.toHaveBeenCalled();
  });

  it("промах: pending і один schedule на ключ навіть для дублів", async () => {
    const res = makeRes();
    await resolveMerchantCategoriesHandler(
      req({
        merchants: [
          { description: OPAQUE, mcc: null },
          { description: `${OPAQUE} 123`, mcc: null },
        ],
      }),
      res,
    );
    const body = res.body as { entries: Array<{ status: string }> };
    expect(body.entries.map((e) => e.status)).toEqual(["pending", "pending"]);
    expect(schedule).toHaveBeenCalledTimes(1);
    // Модель отримує лише ключ: хвіст опису до неї не доходить.
    expect(schedule).toHaveBeenCalledWith(OPAQUE_KEY);
  });

  it("мерчант, якого знає автоматика, skipped і моделі не коштує", async () => {
    const res = makeRes();
    await resolveMerchantCategoriesHandler(
      req({
        merchants: [
          { description: "Люксоптика", mcc: 5999 },
          { description: "Будь-що", mcc: 5912 },
        ],
      }),
      res,
    );
    const body = res.body as { entries: Array<{ status: string }> };
    expect(body.entries.map((e) => e.status)).toEqual(["skipped", "skipped"]);
    expect(lookupMerchantCategories).toHaveBeenCalledWith(
      [],
      MERCHANT_MODEL_CATALOG_VERSION,
    );
    expect(schedule).not.toHaveBeenCalled();
  });

  it("переказ від людини skipped: імʼя не йде в спільний кеш і моделі", async () => {
    const res = makeRes();
    await resolveMerchantCategoriesHandler(
      req({
        merchants: [
          { description: "Від: Олена Ш." },
          { description: "Кому: Іван Петренко", mcc: 4829 },
        ],
      }),
      res,
    );
    const body = res.body as { entries: Array<{ status: string }> };
    expect(body.entries.map((e) => e.status)).toEqual(["skipped", "skipped"]);
    expect(lookupMerchantCategories).toHaveBeenCalledWith(
      [],
      MERCHANT_MODEL_CATALOG_VERSION,
    );
    expect(schedule).not.toHaveBeenCalled();
  });

  it("надходження від компанії: ключ in:…, людина й слова надходжень skipped", async () => {
    const res = makeRes();
    await resolveMerchantCategoriesHandler(
      req({
        merchants: [
          { description: 'Від: ТОВ "ІНЖУР КЕПІТАЛ"', kind: "income" },
          { description: "Від: Олена Ш.", kind: "income" },
          { description: "Від: ТОВ Ромашка, зарплата", kind: "income" },
        ],
      }),
      res,
    );
    const body = res.body as {
      entries: Array<{ status: string; merchantKey: string }>;
    };
    expect(body.entries.map((e) => e.status)).toEqual([
      "pending",
      "skipped",
      "skipped",
    ]);
    expect(body.entries[0]?.merchantKey).toBe("in:тов інжур кепітал");
    expect(lookupMerchantCategories).toHaveBeenCalledWith(
      ["in:тов інжур кепітал"],
      MERCHANT_MODEL_CATALOG_VERSION,
    );
    expect(schedule).toHaveBeenCalledWith("in:тов інжур кепітал");
  });

  it("опис без літер дає порожній ключ і skipped", async () => {
    const res = makeRes();
    await resolveMerchantCategoriesHandler(
      req({ merchants: [{ description: "12345" }] }),
      res,
    );
    expect(res.body).toEqual({
      catalogVersion: MERCHANT_MODEL_CATALOG_VERSION,
      entries: [{ status: "skipped", merchantKey: "" }],
    });
  });

  it("невалідне тіло: 400 від parseBody", async () => {
    await expect(
      resolveMerchantCategoriesHandler(req({ merchants: [] }), makeRes()),
    ).rejects.toMatchObject({ status: 400 });
  });
});

describe("resolveMerchantsCost", () => {
  it("рахує мерчантів валідного тіла, невалідне коштує 1", () => {
    expect(
      resolveMerchantsCost(
        req({ merchants: [{ description: "a" }, { description: "b" }] }),
      ),
    ).toBe(2);
    expect(resolveMerchantsCost(req({ merchants: "x" }))).toBe(1);
  });

  describe("перепитування слабких відповідей", () => {
    const DAY = 24 * 60 * 60_000;
    function hit(over: Record<string, unknown>) {
      return new Map([
        [
          OPAQUE_KEY,
          {
            merchantKey: OPAQUE_KEY,
            categoryId: "other",
            confidence: 0.3,
            source: "ai",
            resolvedAt: Date.now() - 15 * DAY,
            weakAttempts: 1,
            ...over,
          },
        ],
      ]);
    }
    async function ask() {
      const res = makeRes();
      await resolveMerchantCategoriesHandler(
        req({ merchants: [{ description: OPAQUE, mcc: null }] }),
        res,
      );
      return (res.body as { entries: Array<{ status: string }> }).entries[0];
    }

    it("застаріла слабка відповідь дає pending і перепитується з refresh", async () => {
      lookupMerchantCategories.mockResolvedValue(hit({}));
      expect((await ask())?.status).toBe("pending");
      expect(schedule).toHaveBeenCalledWith(OPAQUE_KEY, { refresh: true });
    });

    it("свіжа слабка відповідь лишається resolved", async () => {
      lookupMerchantCategories.mockResolvedValue(
        hit({ resolvedAt: Date.now() - 13 * DAY }),
      );
      expect((await ask())?.status).toBe("resolved");
      expect(schedule).not.toHaveBeenCalled();
    });

    it("після трьох слабких спроб мерчанта більше не питаємо", async () => {
      lookupMerchantCategories.mockResolvedValue(hit({ weakAttempts: 3 }));
      expect((await ask())?.status).toBe("resolved");
      expect(schedule).not.toHaveBeenCalled();
    });

    it("сильну відповідь і правку людини не перепитуємо", async () => {
      lookupMerchantCategories.mockResolvedValue(
        hit({ categoryId: "beauty", confidence: 0.6 }),
      );
      expect((await ask())?.status).toBe("resolved");
      lookupMerchantCategories.mockResolvedValue(hit({ source: "human" }));
      expect((await ask())?.status).toBe("resolved");
      expect(schedule).not.toHaveBeenCalled();
    });
  });
});
