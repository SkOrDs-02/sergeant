import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import request from "supertest";

/**
 * Smoke-тести на 8 ендпоінтів через `createApp()` factory.
 *
 * Мета — НЕ перевіряти бізнес-логіку (є per-module тести), а зловити regress-и
 * у маршрутизації / middleware-чейні / env-based guard-ах: "роут існує",
 * "guard повертає очікуваний статус без кредів", "невідомий шлях → 404",
 * "helmet CSP не ламає прості GET-и".
 *
 * DB-шар мокається на рівні модуля (`./db.js`), щоб тести не залежали від
 * реального Postgres. Better-auth також мокається — його ініціалізація читає
 * pool і може тягнути зовнішні конекшн-и при імпорті.
 */

const { mockPool, queryMock } = vi.hoisted(() => {
  const queryMock = vi.fn().mockResolvedValue({ rows: [{ "?column?": 1 }] });
  const mockPool = {
    query: queryMock,
    connect: vi.fn(),
    on: vi.fn(),
    totalCount: 0,
    idleCount: 0,
    waitingCount: 0,
  };
  return { mockPool, queryMock };
});

vi.mock("./db.js", () => ({
  default: mockPool,
  pool: mockPool,
  query: queryMock,
  ensureSchema: vi.fn().mockResolvedValue(undefined),
}));

// Better-auth намагається ініціалізуватися при імпорті. У smoke-тестах нам
// достатньо, щоб рutteра mount-нувся — реальних /api/auth/* викликів ми тут
// не робимо, тож повертаємо мінімально-сумісний shape.
vi.mock("./auth.js", () => ({
  auth: { handler: async () => new Response(null, { status: 404 }) },
  getSessionUser: vi.fn().mockResolvedValue(null),
  getSessionUserSoft: vi.fn().mockResolvedValue(null),
}));

import { createApp } from "./app.js";
import {
  __resetAppStateForTests,
  markStartupComplete,
} from "./lib/appState.js";

// Залишаємо env чистим між тестами: guard-и читають process.env, тож стан
// має бути детермінований.
const ENV_KEYS = [
  "ANTHROPIC_API_KEY",
  "API_SECRET",
  "METRICS_TOKEN",
  "VAPID_PUBLIC_KEY",
  "VAPID_PRIVATE_KEY",
  "AI_QUOTA_DISABLED",
  "ALLOWED_ORIGINS",
  "DATABASE_URL",
  "RATE_LIMIT_DISABLED",
];
const savedEnv: Record<string, string | undefined> = {};
for (const k of ENV_KEYS) savedEnv[k] = process.env[k];

beforeEach(() => {
  for (const k of ENV_KEYS) delete process.env[k];
  queryMock.mockReset();
  queryMock.mockResolvedValue({ rows: [{ "?column?": 1 }] });
  __resetAppStateForTests();
});

afterAll(() => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
});

describe("smoke: createApp wiring", () => {
  it("GET /livez → 200 'ok'", async () => {
    const app = createApp();
    const res = await request(app).get("/livez");
    expect(res.status).toBe(200);
    expect(res.text).toBe("ok");
    // liveness не має торкатися БД.
    expect(queryMock).not.toHaveBeenCalled();
  });

  it("відмова за розміром тіла несе CORS: інакше браузер каже «немає мережі»", async () => {
    const origin = "https://app.sergeant.com.ua";
    process.env["ALLOWED_ORIGINS"] = origin;
    const res = await request(createApp())
      .post("/api/v1/metrics/web-vitals")
      .set("Origin", origin)
      .send({ pad: "x".repeat(1024 * 1024) });
    expect(res.status).toBe(413);
    expect(res.headers["access-control-allow-origin"]).toBe(origin);
  });

  it("GET /health/liveness → 200 'ok' (nested alias)", async () => {
    const app = createApp();
    const res = await request(app).get("/health/liveness");
    expect(res.status).toBe(200);
    expect(res.text).toBe("ok");
    expect(queryMock).not.toHaveBeenCalled();
  });

  it("GET /startupz → 503 'starting' before markStartupComplete()", async () => {
    const app = createApp();
    const res = await request(app).get("/startupz");
    expect(res.status).toBe(503);
    expect(res.text).toBe("starting");
    // startup probe — дешева, БД не торкається ні до, ні після.
    expect(queryMock).not.toHaveBeenCalled();
  });

  it("GET /startupz → 200 'ok' after markStartupComplete()", async () => {
    markStartupComplete();
    const app = createApp();
    const res = await request(app).get("/startupz");
    expect(res.status).toBe(200);
    expect(res.text).toBe("ok");
    expect(queryMock).not.toHaveBeenCalled();
  });

  it("GET /health/startup → 200 after markStartupComplete() (nested alias)", async () => {
    markStartupComplete();
    const app = createApp();
    const res = await request(app).get("/health/startup");
    expect(res.status).toBe(200);
    expect(res.text).toBe("ok");
  });

  it("GET /health/readiness → 200 when DB ping resolves (nested alias)", async () => {
    const app = createApp();
    const res = await request(app).get("/health/readiness");
    expect(res.status).toBe(200);
    expect(res.text).toBe("ok");
    expect(queryMock).toHaveBeenCalledWith("SELECT 1");
  });

  it("GET /health/readiness → 503 when DB ping rejects (nested alias)", async () => {
    queryMock.mockRejectedValueOnce(new Error("pg down"));
    const app = createApp();
    const res = await request(app).get("/health/readiness");
    expect(res.status).toBe(503);
    expect(res.text).toBe("unhealthy");
  });

  it("GET /health → 200 when DB ping resolves", async () => {
    const app = createApp();
    const res = await request(app).get("/health");
    expect(res.status).toBe(200);
    expect(res.text).toBe("ok");
    expect(queryMock).toHaveBeenCalledWith("SELECT 1");
  });

  it("GET /health → 503 when DB ping rejects", async () => {
    queryMock.mockRejectedValueOnce(new Error("pg down"));
    const app = createApp();
    const res = await request(app).get("/health");
    expect(res.status).toBe(503);
    expect(res.text).toBe("unhealthy");
  });

  it("GET /metrics → 200 Prometheus text exposition", async () => {
    const app = createApp();
    const res = await request(app).get("/metrics");
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toMatch(/text\/plain/);
    // Базова default-метрика node.js runtime завжди присутня.
    expect(res.text).toContain("process_cpu_user_seconds_total");
  });

  it("GET /api/push/vapid-public → 503 without VAPID env", async () => {
    const app = createApp();
    const res = await request(app).get("/api/push/vapid-public");
    expect(res.status).toBe(503);
    expect(res.body).toMatchObject({ error: expect.any(String) });
  });

  it("POST /api/push/send → 503 without API_SECRET env", async () => {
    const app = createApp();
    // CSRF middleware allows S2S calls (those carrying `X-Api-Secret`)
    // through, so the test must pass any non-empty value here — the
    // *server-side* secret being absent is exactly what we are
    // probing. Without this header the global `requireCsrfHeader`
    // would 403 the request before `requireApiSecret` could 503.
    const res = await request(app)
      .post("/api/push/send")
      .set("X-Api-Secret", "smoke-test")
      .send({ user_id: "x", title: "t" });
    expect(res.status).toBe(503);
    expect(res.body).toMatchObject({ code: "NOT_CONFIGURED" });
  });

  // `getSessionUser` замокано на `null` вгорі файла, тож запит анонімний.
  // Після закриття зловживання AI-чатом `/api/chat` стоїть за `requireSession()`,
  // який спрацьовує ДО перевірки ключа — тому тут 401, а не 503. Обидві гілки
  // (401 без сесії, 503 із сесією але без ключа) покриває `chat.route.test.ts`
  // § «auth guard»; тут перевіряємо лише те, що роут узагалі змонтований.
  it("POST /api/chat → 401 for an anonymous request (session guard runs first)", async () => {
    const app = createApp();
    const res = await request(app)
      .post("/api/chat")
      .set("content-type", "application/json")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ messages: [] });
    expect(res.status).toBe(401);
    expect(res.body).toMatchObject({ error: expect.any(String) });
  });

  it("unknown route → 404 from default handler", async () => {
    const app = createApp();
    const res = await request(app).get("/api/this-does-not-exist");
    expect(res.status).toBe(404);
  });
});
