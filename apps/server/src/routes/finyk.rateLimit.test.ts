import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import express, {
  type NextFunction,
  type Request,
  type Response,
} from "express";
import request from "supertest";

/**
 * Лімітери й межі тіла роутера Фініка на РЕАЛЬНОМУ `rateLimitExpress`
 * (Redis немає, Postgres-шлях лімітера віддає 42P01, тож бакети
 * per-process). Замокано лише сесію (користувач із заголовка
 * `x-test-user`, без нього 401) і доменні хендлери (відповідають 200), щоб
 * перевірялась саме проводка: IP-лімітер, сесія, загальний і маршрутний
 * бакети, парсер тіла, обробник помилок.
 */

vi.mock("./../db.js", () => {
  const err = Object.assign(new Error("no table"), { code: "42P01" });
  const query = vi.fn().mockRejectedValue(err);
  const pool = { query, connect: vi.fn(), on: vi.fn() };
  return { default: pool, pool, query, ensureSchema: vi.fn() };
});
vi.mock("./../auth.js", () => ({
  auth: { handler: async () => new Response(null, { status: 404 }) },
  getSessionUser: vi.fn().mockResolvedValue(null),
  getFreshSessionUser: vi.fn().mockResolvedValue(null),
  getSessionUserSoft: vi.fn().mockResolvedValue(null),
}));

vi.mock("../http/index.js", async () => {
  const actual =
    await vi.importActual<typeof import("../http/index.js")>(
      "../http/index.js",
    );
  return {
    ...actual,
    requireSession: () => (req: Request, res: Response, next: NextFunction) => {
      const id = req.header("x-test-user");
      if (!id) {
        res.status(401).json({ error: "Unauthorized" });
        return;
      }
      (req as Request & { user?: { id: string } }).user = { id };
      next();
    },
    requireAiQuota: () => (_q: Request, _s: Response, n: NextFunction) => n(),
  };
});

const ok = (_req: Request, res: Response) => {
  res.status(200).json({ ok: true });
};
vi.doMock("../modules/finyk/manualExpenses.js", () => ({
  createManualExpense: ok,
}));
for (const path of [
  "../modules/finyk/receipts/lookup.js",
  "../modules/finyk/receipts/analyze.js",
  "../modules/finyk/receipts/save.js",
  "../modules/finyk/receipts/get.js",
  "../modules/finyk/receipts/pantryApplied.js",
  "../modules/finyk/import/screenshotAnalyze.js",
  "../modules/finyk/import/statementPreview.js",
  "../modules/finyk/import/commit.js",
  "../modules/finyk/import/recent.js",
]) {
  vi.doMock(path, () => ({ default: ok }));
}
vi.doMock("../modules/finyk/receipts/bankMatch.js", () => ({
  listReceiptBankMatchesHandler: ok,
  decideReceiptBankMatchHandler: ok,
  undoReceiptBankMatchHandler: ok,
}));
vi.doMock("../modules/finyk/import/batches.js", () => ({
  getImportBatchHandler: ok,
  deleteImportBatchHandler: ok,
}));
vi.mock("../modules/finyk/merchantCategory/handler.js", async (orig) => ({
  ...(await orig<
    typeof import("../modules/finyk/merchantCategory/handler.js")
  >()),
  resolveMerchantCategoriesHandler: ok,
}));
vi.mock("../modules/fx/ratesHandler.js", () => ({ nbuRatesHandler: ok }));

import { __resetRateLimitMemoryForTests } from "../http/rateLimit.js";
import { applyBodySizePolicy } from "../http/bodySizePolicy.js";
import { errorHandler } from "../http/errorHandler.js";

async function makeApp() {
  const { createFinykRouter } = await import("./finyk.js");
  const app = express();
  applyBodySizePolicy(app);
  app.use(express.json());
  app.use(createFinykRouter());
  app.use(errorHandler);
  return app;
}

type Method = "get" | "post" | "delete";

async function burst(
  app: express.Express,
  n: number,
  method: Method,
  path: string,
  user: string | null,
  body: unknown = {},
): Promise<request.Response[]> {
  const out: request.Response[] = [];
  for (let i = 0; i < n; i++) {
    let req = request(app)[method](path);
    if (user) req = req.set("x-test-user", user);
    out.push(method === "get" ? await req : await req.send(body as object));
  }
  return out;
}

beforeEach(() => {
  __resetRateLimitMemoryForTests();
});

afterEach(() => {
  vi.useRealTimers();
});

/** Відкриті (failMode open) маршрутні бакети з `routes/finyk.ts`. */
const BUCKETS: Array<[Method, string, number]> = [
  ["post", "/api/finyk/manual-expenses", 60],
  ["post", "/api/finyk/receipts", 30],
  ["get", "/api/finyk/receipts/7", 60],
  ["post", "/api/finyk/receipts/7/pantry-applied", 30],
  ["get", "/api/finyk/receipts/bank-matches", 60],
  ["post", "/api/finyk/receipts/7/bank-match", 30],
  ["post", "/api/finyk/receipts/7/bank-match/undo", 30],
  ["post", "/api/finyk/import/statement/preview", 30],
  ["post", "/api/finyk/import/commit", 10],
  ["get", "/api/finyk/import/batches/7", 60],
  ["delete", "/api/finyk/import/batches/7", 20],
  ["get", "/api/finyk/import/recent", 60],
  ["post", "/api/finyk/merchant-categories/resolve", 20],
  ["post", "/api/finyk/nbu-rates", 30],
];

describe("finyk router: сплеск ліміт+1 на кожен бакет", () => {
  it.each(BUCKETS)(
    "%s %s: рівно %i проходять, наступний 429 з Retry-After",
    async (method, path, limit) => {
      const app = await makeApp();
      const user = `u-${method}-${path}`;
      const res = await burst(app, limit + 1, method, path, user);
      const statuses = res.map((r) => r.status);
      expect(statuses.slice(0, limit).every((s) => s === 200)).toBe(true);
      const last = res[limit]!;
      expect(last.status).toBe(429);
      expect(Number(last.headers["retry-after"])).toBeGreaterThan(0);
    },
    60_000,
  );

  it("загальний бакет 120/хв ділиться між маршрутами одного користувача", async () => {
    const app = await makeApp();
    const a = await burst(app, 60, "get", "/api/finyk/receipts/7", "u-shared");
    const b = await burst(
      app,
      60,
      "get",
      "/api/finyk/import/recent",
      "u-shared",
    );
    expect([...a, ...b].every((r) => r.status === 200)).toBe(true);
    const c = await burst(
      app,
      1,
      "get",
      "/api/finyk/import/batches/7",
      "u-shared",
    );
    expect(c[0]!.status).toBe(429);
  }, 60_000);

  it("вичерпаний бакет користувача A не чіпає B", async () => {
    const app = await makeApp();
    await burst(app, 11, "post", "/api/finyk/import/commit", "u-heavy");
    const other = await burst(
      app,
      1,
      "post",
      "/api/finyk/import/commit",
      "u-light",
    );
    expect(other[0]!.status).toBe(200);
  });

  it("анонім отримує 401 і не витрачає бакет користувача", async () => {
    const app = await makeApp();
    const anon = await burst(app, 15, "post", "/api/finyk/import/commit", null);
    expect(anon.every((r) => r.status === 401)).toBe(true);
    const authed = await burst(
      app,
      10,
      "post",
      "/api/finyk/import/commit",
      "u-after-anon",
    );
    expect(authed.every((r) => r.status === 200)).toBe(true);
  });

  it("закриті бакети (ДПС-квота, vision) при деградованому сховищі дають 503 з Retry-After, а не пропускають", async () => {
    const app = await makeApp();
    for (const path of [
      "/api/finyk/receipts/lookup",
      "/api/finyk/receipts/analyze",
      "/api/finyk/import/screenshot/analyze",
    ]) {
      const [res] = await burst(app, 1, "post", path, "u-closed");
      expect(res!.status, path).toBe(503);
      expect(res!.headers["retry-after"], path).toBe("5");
    }
  });

  it("добовий бакет мерчантів рахує вартість за кількістю мерчантів", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-01-15T10:00:00Z"));
    const app = await makeApp();
    const thirty = {
      merchants: Array.from({ length: 30 }, (_, i) => ({
        description: `m${i}`,
      })),
    };
    const first = await burst(
      app,
      20,
      "post",
      "/api/finyk/merchant-categories/resolve",
      "u-merchants",
      thirty,
    );
    expect(first.every((r) => r.status === 200)).toBe(true);
    // Хвилинний бакет відновився, добовий (600 мерчантів) вичерпано.
    vi.setSystemTime(new Date("2026-01-15T10:01:30Z"));
    const [next] = await burst(
      app,
      1,
      "post",
      "/api/finyk/merchant-categories/resolve",
      "u-merchants",
      { merchants: [{ description: "ще один" }] },
    );
    expect(next!.status).toBe(429);
  }, 60_000);
});

describe("finyk router: межі тіла запиту", () => {
  it("тіло понад межу дає 413, а не 500, на маршрутах імпорту й чеків", async () => {
    const app = await makeApp();
    const cases: Array<[string, number]> = [
      ["/api/finyk/import/commit", 2 * 1024 * 1024],
      ["/api/finyk/import/statement/preview", 10 * 1024 * 1024],
      ["/api/finyk/receipts/analyze", 10 * 1024 * 1024],
      ["/api/finyk/receipts", 128 * 1024],
      ["/api/finyk/manual-expenses", 128 * 1024],
    ];
    for (const [path, limit] of cases) {
      const res = await request(app)
        .post(path)
        .set("x-test-user", `u-413-${path}`)
        .set("content-type", "application/json")
        .send(`{"pad":"${"x".repeat(limit + 1024)}"}`);
      expect(res.status, path).toBe(413);
    }
  }, 60_000);

  it("найбільший легальний commit (1000 рядків, 3-байтні символи) вміщається в межу тіла", async () => {
    const app = await makeApp();
    const row = {
      date: "2026-01-15",
      amountKopiykas: 1_000_000_000,
      direction: "expense",
      description: "€".repeat(300),
      category: "€".repeat(120),
      occurrenceIndex: 10_000,
    };
    const res = await request(app)
      .post("/api/finyk/import/commit")
      .set("x-test-user", "u-max-commit")
      .send({
        source: "bank_statement",
        profile: "custom",
        rows: Array(1000).fill(row),
      });
    expect(res.status).toBe(200);
  }, 60_000);

  it("чужий Content-Type і битий JSON дають 4xx, а не 500", async () => {
    const app = await makeApp();
    const bad = await request(app)
      .post("/api/finyk/import/commit")
      .set("x-test-user", "u-ct")
      .set("content-type", "application/json")
      .send("{not json");
    expect(bad.status).toBe(400);
    const gz = await request(app)
      .post("/api/finyk/import/statement/preview")
      .set("x-test-user", "u-ct")
      .set("content-type", "application/json")
      .set("content-encoding", "gzip")
      .send("{}");
    expect(gz.status).toBe(415);
  });
});
