import { beforeEach, describe, expect, it, vi } from "vitest";
import express, {
  type NextFunction,
  type Request,
  type Response,
} from "express";
import request from "supertest";

/**
 * Поведінка лімітерів Monobank-роутера на РЕАЛЬНОМУ `rateLimitExpress`
 * (in-memory бакети: Redis нема, а Postgres-шлях лімітера віддає 42P01 і
 * лімітер падає на per-process `Map`). Замокано лише те, що стоїть навколо:
 *  - сесія (`requireSession` & co) читає користувача із заголовка
 *    `x-test-user` і дає 401 без нього: так перевіряється порядок «сесія ->
 *    лімітер» без Better Auth;
 *  - доменні хендлери (`modules/mono/*`) відповідають 200 і лічать виклики.
 */

const { webhookCalls } = vi.hoisted(() => ({ webhookCalls: { n: 0 } }));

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
  const fakeSession =
    () => (req: Request, res: Response, next: NextFunction) => {
      const id = req.header("x-test-user");
      if (!id) {
        res.status(401).json({ error: "Unauthorized" });
        return;
      }
      (req as Request & { user?: { id: string } }).user = { id };
      next();
    };
  return {
    ...actual,
    requireSession: fakeSession,
    requireFreshSession: fakeSession,
    requireVerifiedEmail: () => (_q: Request, _s: Response, n: NextFunction) =>
      n(),
  };
});

vi.mock("../modules/mono/connection.js", () => {
  const ok = (_req: Request, res: Response) => {
    res.status(200).json({ ok: true });
  };
  return { connectHandler: ok, disconnectHandler: ok, syncStateHandler: ok };
});
vi.mock("../modules/mono/read.js", () => {
  const ok = (_req: Request, res: Response) => {
    res.status(200).json({ ok: true });
  };
  return { accountsHandler: ok, jarsHandler: ok, transactionsHandler: ok };
});
vi.mock("../modules/mono/backfill.js", () => {
  const ok = (_req: Request, res: Response) => {
    res.status(200).json({ ok: true });
  };
  return { backfillHandler: ok, backfillProgressHandler: ok };
});
// Хендлер вебхука - це місце, де йде пошук секрету в БД: якщо лімітер
// спрацював, до нього запит не доходить.
vi.mock("../modules/mono/webhook.js", async () => {
  const actual = await vi.importActual<
    typeof import("../modules/mono/webhook.js")
  >("../modules/mono/webhook.js");
  return {
    ...actual,
    webhookHandler: (_req: Request, res: Response) => {
      webhookCalls.n++;
      res.status(200).json({ ok: true });
    },
  };
});

import { createMonoWebhookRouter } from "./mono-webhook.js";

function makeApp() {
  const app = express();
  app.use(createMonoWebhookRouter());
  return app;
}

/** Робить `count` запитів поспіль і повертає статуси. */
async function hit(
  app: express.Express,
  count: number,
  send: (agent: request.Agent) => request.Test,
): Promise<number[]> {
  const agent = request.agent(app);
  const statuses: number[] = [];
  for (let i = 0; i < count; i++) statuses.push((await send(agent)).status);
  return statuses;
}

beforeEach(() => {
  webhookCalls.n = 0;
});

describe("mono router rate limits (реальний лімітер)", () => {
  it("connect: 10 запитів проходять, 11-й дає 429", async () => {
    const app = makeApp();
    const statuses = await hit(app, 11, (a) =>
      a.post("/api/mono/connect").set("x-test-user", "u-connect"),
    );
    expect(statuses.slice(0, 10).every((s) => s === 200)).toBe(true);
    expect(statuses[10]).toBe(429);
  });

  it("backfill: 6 запитів проходять, 7-й дає 429", async () => {
    const app = makeApp();
    const statuses = await hit(app, 7, (a) =>
      a.post("/api/mono/backfill").set("x-test-user", "u-backfill"),
    );
    expect(statuses.slice(0, 6).every((s) => s === 200)).toBe(true);
    expect(statuses[6]).toBe(429);
  });

  it("transactions: звичайне гортання історії (200 запитів) не впирається в ліміт, 901-й дає 429", async () => {
    const app = makeApp();
    const statuses = await hit(app, 901, (a) =>
      a.get("/api/mono/transactions").set("x-test-user", "u-tx"),
    );
    expect(statuses.slice(0, 900).every((s) => s === 200)).toBe(true);
    expect(statuses[900]).toBe(429);
  }, 60_000);

  it("бакет per-user: вичерпаний ліміт одного користувача не чіпає іншого", async () => {
    const app = makeApp();
    await hit(app, 7, (a) =>
      a.post("/api/mono/backfill").set("x-test-user", "u-heavy"),
    );
    const other = await request(app)
      .post("/api/mono/backfill")
      .set("x-test-user", "u-light");
    expect(other.status).toBe(200);
  });

  it("неавторизований запит дає 401 і не витрачає бакет користувача (сесія ДО лімітера)", async () => {
    const app = makeApp();
    // Анонімні запити, більше за ліміт connect (10): усі 401, не 429.
    const anon = await hit(app, 15, (a) => a.post("/api/mono/connect"));
    expect(anon.every((s) => s === 401)).toBe(true);
    // Бакет користувача цілий: усі 10 його запитів проходять.
    const authed = await hit(app, 10, (a) =>
      a.post("/api/mono/connect").set("x-test-user", "u-after-anon"),
    );
    expect(authed.every((s) => s === 200)).toBe(true);
  });

  it("вебхук: 600 подій на секрет проходять, 601-а дає 429 і не доходить до хендлера (пошуку секрету в БД)", async () => {
    const app = makeApp();
    const secret = "ab".repeat(32);
    const statuses = await hit(app, 601, (a) =>
      a.post(`/api/mono/webhook/${secret}`).send({}),
    );
    expect(statuses.slice(0, 600).every((s) => s === 200)).toBe(true);
    expect(statuses[600]).toBe(429);
    expect(webhookCalls.n).toBe(600);
  }, 60_000);

  it("вебхук: бакет по секрету, а не по IP: інший секрет з того ж IP не заблоковано", async () => {
    const app = makeApp();
    const a = "cd".repeat(32);
    const b = "ef".repeat(32);
    const first = await hit(app, 601, (ag) =>
      ag.post(`/api/mono/webhook/${a}`).send({}),
    );
    expect(first[600]).toBe(429);
    const second = await request(app).post(`/api/mono/webhook/${b}`).send({});
    expect(second.status).toBe(200);
  }, 60_000);
});
