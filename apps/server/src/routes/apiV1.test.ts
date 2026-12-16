import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import request from "supertest";

/**
 * Supertest-покриття нового `/api/v1/*` префікса і bearer-auth шляху.
 *
 * Ми покриваємо ключові гарантії з `docs/engineering/architecture/api-v1.md`:
 *   1. роут працює і на `/api/*`, і на `/api/v1/*` (дзеркало 1:1);
 *   2. `/api/v1/me` резолвить юзера і через cookie, і через
 *      `Authorization: Bearer`;
 *   3. `POST /api/v1/push/register` валідує платформу і пише у правильну
 *      таблицю (push_subscriptions для web, push_devices для ios/android);
 *   4. bearer без валідної сесії — 401, не crash.
 *
 * DB-pool і Better Auth мокаються, бо нам цікавий саме wiring —
 * `apiVersionRewrite`, router-mounting, і поведінка `requireSession` під
 * різними headers. Реальний Better Auth bearer-плагін протестований
 * upstream; тут ми підміняємо `getSessionUser` щоб контролювати сесію.
 */

const { mockPool, queryMock, getSessionUserMock } = vi.hoisted(() => {
  const queryMock = vi.fn().mockResolvedValue({ rows: [{ "?column?": 1 }] });
  const mockPool = {
    query: queryMock,
    connect: vi.fn(),
    on: vi.fn(),
    totalCount: 0,
    idleCount: 0,
    waitingCount: 0,
  };
  const getSessionUserMock = vi.fn().mockResolvedValue(null);
  return { mockPool, queryMock, getSessionUserMock };
});

// Гейт вікна видалення в `requireSession` ходить у глобальний пул за
// міткою; тест його не мокає, тож без заглушки маршрут падав у 500 або
// з'їдав чужі `mockResolvedValueOnce`.
vi.mock("../modules/me/dataRights.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../modules/me/dataRights.js")>()),
  getAccountDeletionStatus: vi.fn(async () => ({ pending: false })),
  requestAccountDeletion: vi.fn(async () => ({
    ok: true,
    deletedAt: "2026-09-23T10:00:00.000Z",
    scheduledPurgeAt: "2026-10-23T10:00:00.000Z",
  })),
}));

// Звірку пароля й саму мітку покривають `me.delete.route.test.ts` і
// `dataRights.test.ts`; тут перевіряється лише, що запит доходить до них.
vi.mock("../modules/me/verifyAccountPassword.js", () => ({
  verifyAccountPassword: vi.fn(async () => ({ ok: true })),
}));

vi.mock("./../db.js", () => ({
  default: mockPool,
  pool: mockPool,
  query: queryMock,
  ensureSchema: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("./../auth.js", () => ({
  auth: { handler: async () => new Response(null, { status: 404 }) },
  getSessionUser: getSessionUserMock,
  // `requireFreshSession()` (export / DELETE me / bank link) резолвить через
  // fresh-варіант; у цих тестах він поводиться як кешований.
  getFreshSessionUser: getSessionUserMock,
  getSessionUserSoft: vi.fn().mockResolvedValue(null),
}));

// `rateLimitExpress` робить власний `pool.query("INSERT INTO rate_limit_buckets …")`
// перед handler-ом (див. `apps/server/src/http/rateLimit.ts`). Цей файл тестує
// саме wiring api-v1 / handler-логіку push-роутів — не лімітер (його тестують
// `http/rateLimit.test.ts` + `pushTest.test.ts`), тож mock-аємо middleware як
// passthrough, щоб `queryMock.mock.calls[0]` гарантовано вказував на handler-овий
// SQL, а не на rate-limit-овий INSERT. Інакше testи "вже вкладені" в #1572,
// які робили `expect(queryMock).toHaveBeenCalledTimes(1)` падали з "got 2 times"
// після того як `apps/server/src/routes/push.ts` отримав
// `rateLimitExpress({ key: "api:push", … })` (PR M14, push-send-audit).
vi.mock("./../http/rateLimit.js", async () => {
  const actual = await vi.importActual<typeof import("./../http/rateLimit.js")>(
    "./../http/rateLimit.js",
  );
  return {
    ...actual,
    rateLimitExpress: () => (_req: unknown, _res: unknown, next: () => void) =>
      next(),
  };
});

import { createApp } from "./../app.js";

const ENV_KEYS = ["VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "VAPID_EMAIL"];
const savedEnv: Record<string, string | undefined> = {};
for (const k of ENV_KEYS) savedEnv[k] = process.env[k];

beforeEach(() => {
  queryMock.mockReset();
  queryMock.mockResolvedValue({ rows: [{ "?column?": 1 }] });
  getSessionUserMock.mockReset();
  getSessionUserMock.mockResolvedValue(null);
  for (const k of ENV_KEYS) delete process.env[k];
});

afterAll(() => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
});

describe("api versioning — /api/v1/* дзеркалить /api/*", () => {
  it("GET /api/v1/push/vapid-public → такий самий статус як /api/push/vapid-public", async () => {
    const app = createApp();
    const legacy = await request(app).get("/api/push/vapid-public");
    const v1 = await request(app).get("/api/v1/push/vapid-public");
    expect(v1.status).toBe(legacy.status);
    // Обидва — 503 (VAPID не сконфігурений у тестах) і тіло ідентичне.
    expect(v1.status).toBe(503);
    expect(v1.body).toEqual(legacy.body);
  });

  it("невідомий /api/v1/* → 404, як і /api/*", async () => {
    const app = createApp();
    const res = await request(app).get("/api/v1/this-does-not-exist");
    expect(res.status).toBe(404);
  });

  it("невідомий /api/* віддає JSON-конверт помилки, а не HTML Express-а (ux-83)", async () => {
    const app = createApp();
    for (const path of [
      "/api/this-does-not-exist",
      "/api/v1/this-does-not-exist",
    ]) {
      const res = await request(app).get(path).set("X-Request-Id", "req-ux-83");
      expect(res.status, path).toBe(404);
      expect(res.headers["content-type"], path).toMatch(/application\/json/);
      expect(res.body, path).toEqual({
        error: "Not found",
        message: "Not found",
        code: "NOT_FOUND",
        requestId: res.headers["x-request-id"],
      });
      expect(res.text, path).not.toMatch(/Cannot GET/);
    }
  });

  it("JSON-404 для /api/* не зачіпає службові ендпоінти поза /api", async () => {
    const app = createApp();
    const res = await request(app).get("/livez");
    expect(res.status).toBe(200);
    // Невідомий шлях поза /api лишається на стандартному обробнику.
    const outside = await request(app).get("/not-api/unknown");
    expect(outside.status).toBe(404);
    expect(outside.body).not.toHaveProperty("code", "NOT_FOUND");
  });

  it("не переписує /api/* без v1 (не ламає існуючий веб)", async () => {
    const app = createApp();
    const res = await request(app).get("/api/push/vapid-public");
    // Якщо apiVersionRewrite помилково зачепив би цей шлях, він би став
    // `/push/vapid-public` і полетів би у 404.
    expect(res.status).toBe(503);
  });

  it("Telegram-вебхук досяжний і як /api/*, і як /api/v1/* — і не 403", async () => {
    // Регресія (#493 → #495): роут спершу зареєстрували на
    // `/api/v1/telegram/webhook`, а `apiVersionRewrite` зрізає `/v1` ДО
    // маршрутизації — тому шлях був недосяжний у принципі. Паралельно
    // CSRF-виняток теж прописали у `/v1`-формі, тож гард відсікав запит
    // Telegram-а з 403 CSRF_HEADER_REQUIRED, і бот мовчав на /start.
    //
    // Тест ловить обидва: 403 означає, що exempt-list розійшовся з
    // канонічним шляхом, 404 — що роут висить на недосяжному префіксі.
    // 503 — правильна відповідь незконфігурованого вебхука (немає
    // TELEGRAM_WAITLIST_* env), тобто запит дійшов до handler-а.
    const app = createApp();
    for (const path of ["/api/telegram/webhook", "/api/v1/telegram/webhook"]) {
      const res = await request(app)
        .post(path)
        .set("Content-Type", "application/json")
        .send({});
      expect(res.status, `${path} має дійти до handler-а`).not.toBe(403);
      expect(res.status, `${path} має бути зареєстрований`).not.toBe(404);
      expect(res.status).toBe(503);
    }
  });

  it("не чіпає /api/auth/* префікс — Better Auth basePath незмінний", async () => {
    const app = createApp();
    // `/api/v1/auth/...` має бути переписаний на `/api/auth/...` і вже
    // там зловлений better-auth handler-ом (який мокнутий у 404).
    const res = await request(app).get("/api/v1/auth/session");
    expect(res.status).toBe(404);
    // Важливо: НЕ fall-through на загальний 404 express-а — роут
    // існує, тому handler повернув 404 сам.
  });
});

describe("/api/v1/me — cookie і bearer резолвляться однаково", () => {
  const user = {
    id: "user_123",
    email: "u@example.com",
    name: "Test User",
    image: null,
    emailVerified: true,
  };

  it("без auth → 401", async () => {
    const app = createApp();
    const res = await request(app).get("/api/v1/me");
    expect(res.status).toBe(401);
    expect(res.body).toMatchObject({ code: "UNAUTHORIZED" });
  });

  it("cookie-сесія → 200 з user", async () => {
    getSessionUserMock.mockResolvedValueOnce(user);
    const app = createApp();
    const res = await request(app)
      .get("/api/v1/me")
      .set("Cookie", "better-auth.session_token=cookie-stub");
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      user: { id: user.id, email: user.email, emailVerified: true },
    });
  });

  it("Authorization: Bearer → 200 з тим самим shape", async () => {
    getSessionUserMock.mockResolvedValueOnce(user);
    const app = createApp();
    const res = await request(app)
      .get("/api/v1/me")
      .set("Authorization", "Bearer mobile-token-stub");
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      user: { id: user.id, email: user.email, emailVerified: true },
    });
    // getSessionUser отримав req — саме він всередині better-auth читає
    // headers (cookie або Authorization). Один виклик = один канал.
    expect(getSessionUserMock).toHaveBeenCalledTimes(1);
  });

  it("bearer з невалідним токеном (getSessionUser → null) → 401", async () => {
    getSessionUserMock.mockResolvedValueOnce(null);
    const app = createApp();
    const res = await request(app)
      .get("/api/v1/me")
      .set("Authorization", "Bearer garbage");
    expect(res.status).toBe(401);
  });

  it("/api/me — той самий endpoint, що й /api/v1/me", async () => {
    getSessionUserMock.mockResolvedValue(user);
    const app = createApp();
    const legacy = await request(app)
      .get("/api/me")
      .set("Authorization", "Bearer x");
    const v1 = await request(app)
      .get("/api/v1/me")
      .set("Authorization", "Bearer x");
    expect(legacy.status).toBe(200);
    expect(v1.status).toBe(200);
    expect(v1.body).toEqual(legacy.body);
  });
});

describe("/api/v1/me data rights", () => {
  const user = {
    id: "user_rights",
    email: "rights@example.com",
    name: "Rights User",
    image: null,
    emailVerified: true,
  };

  // `upsertUserPreferences` пише в одній транзакції (BEGIN / SELECT FOR UPDATE
  // / UPSERT / COMMIT) на клієнті з пулу. Клієнт ділить `queryMock`, але
  // керувальні запити транзакції до нього не доходять: черги
  // `mockResolvedValueOnce` і індекси `mock.calls` лишаються «SELECT, UPSERT».
  beforeEach(() => {
    mockPool.connect.mockImplementation(async () => ({
      query: (sql: string, params?: unknown[]) =>
        /^(BEGIN|COMMIT|ROLLBACK)$/.test(sql)
          ? Promise.resolve({ rows: [] })
          : queryMock(sql, params),
      release: vi.fn(),
    }));
  });

  it("GET /api/v1/me/preferences без auth → 401", async () => {
    const app = createApp();
    const res = await request(app).get("/api/v1/me/preferences");
    expect(res.status).toBe(401);
    expect(queryMock).not.toHaveBeenCalled();
  });

  it("GET /api/v1/me/preferences повертає defaults, якщо row ще нема", async () => {
    getSessionUserMock.mockResolvedValueOnce(user);
    queryMock.mockResolvedValueOnce({ rows: [] });
    const app = createApp();
    const res = await request(app)
      .get("/api/v1/me/preferences")
      .set("Authorization", "Bearer x");

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      // Migration 111: DB DEFAULT flipped TRUE → FALSE (opt-in analytics).
      analytics: false,
      aiMemory: true,
      pushNotifications: false,
      pushDailyCap: 2,
      // Проактивний канал Сержанта — opt-in, вимкнений і для нових акаунтів.
      sergeantNudges: false,
      // GDPR Art. 9 health-data consent — explicit opt-in only (migration 111).
      healthDataConsent: false,
      aiTrainingConsent: true,
      // Міграція 116 (знахідка B2): `null` = «серверного вибору нема»,
      // і це НЕ те саме, що `[]` = «вибір є, і він порожній».
      activeModules: null,
      hubPrefs: null,
      // Міграція 168: дефолти колонок; ключі присутні завжди, бо веб за
      // їх відсутністю впізнає старий сервер.
      timeZone: null,
      quietHoursEnabled: true,
      quietHoursStartMin: 1320,
      quietHoursEndMin: 480,
      pushMonoTransactions: true,
      pushFinykAlerts: true,
      updatedAt: null,
    });
  });

  it("PATCH /api/v1/me/preferences валідовує partial patch", async () => {
    getSessionUserMock.mockResolvedValueOnce(user);
    queryMock.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({
      rows: [
        {
          analytics: false,
          ai_memory: true,
          push_notifications: false,
          sergeant_nudges: false,
          // `true` (not the DEFAULT_PREFERENCES value `false`) on purpose —
          // CodeRabbit PR #627 review: the old mocked row omitted this
          // column entirely, so the assertion below matched by COINCIDENCE
          // with serializePreferences()'s own `=== true` default-to-false
          // fallback and could never catch a real regression (wrong column
          // name, dropped SELECT/RETURNING field, etc). Asserting `true`
          // here is a genuine round-trip check of `row["health_data_consent"]`.
          health_data_consent: true,
          active_modules: ["finyk", "routine"],
          updated_at: new Date("2026-06-06T10:05:00.000Z"),
        },
      ],
    });
    const app = createApp();
    const res = await request(app)
      .patch("/api/v1/me/preferences")
      .set("X-Requested-With", "XMLHttpRequest")
      .set("Authorization", "Bearer x")
      .send({ analytics: false });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      analytics: false,
      aiMemory: true,
      pushNotifications: false,
      pushDailyCap: 2,
      sergeantNudges: false,
      healthDataConsent: true,
      aiTrainingConsent: true,
      activeModules: ["finyk", "routine"],
      // Міграція 137: колонка нова, мок-рядок її не несе — тобто
      // серіалізатор мусить дати `null` («серверних налаштувань вигляду
      // ще немає»), а не `{}` і не `undefined`.
      hubPrefs: null,
      // Міграція 168: мок-рядок колонок не несе - серіалізатор дає дефолти.
      timeZone: null,
      quietHoursEnabled: true,
      quietHoursStartMin: 1320,
      quietHoursEndMin: 480,
      pushMonoTransactions: true,
      pushFinykAlerts: true,
      updatedAt: "2026-06-06T10:05:00.000Z",
    });
    const [sql, params] = queryMock.mock.calls[1]!;
    expect(String(sql)).toMatch(/INSERT INTO user_preferences/);
    // `active_modules`, `hub_prefs` і `push_daily_cap` патч не згадує, тож
    // upsert мусить перенести поточні значення (тут `null` і дефолт 2, бо
    // перший SELECT повернув порожній набір), а не затерти вибір.
    expect(params).toEqual([
      user.id,
      false,
      true,
      false,
      false,
      false,
      null,
      null,
      2,
      // Міграція 168: поля, яких патч не згадує, переносяться дефолтами.
      null,
      true,
      1320,
      480,
      true,
      // Міграція 175: тумблер push Фініка, дефолт увімкнено.
      true,
      // Міграція 189: збір фото для навчання моделі, opt-out.
      true,
    ]);
  });

  it("PATCH /api/v1/me/preferences: невалідний пояс і однакові межі тихих годин дають 400", async () => {
    getSessionUserMock.mockResolvedValue(user);
    queryMock.mockResolvedValue({ rows: [] });
    const app = createApp();
    const patch = (body: object) =>
      request(app)
        .patch("/api/v1/me/preferences")
        .set("X-Requested-With", "XMLHttpRequest")
        .set("Authorization", "Bearer x")
        .send(body);

    expect((await patch({ timeZone: "Mars/Olympus" })).status).toBe(400);
    expect(
      (await patch({ quietHoursStartMin: 600, quietHoursEndMin: 600 })).status,
    ).toBe(400);
    expect((await patch({ quietHoursStartMin: 1440 })).status).toBe(400);
    expect(
      queryMock.mock.calls.some(([sql]) =>
        String(sql).includes("INSERT INTO user_preferences"),
      ),
    ).toBe(false);
  });

  it("PATCH /api/v1/me/preferences зберігає вибір модулів і дедуплікує його", async () => {
    getSessionUserMock.mockResolvedValueOnce(user);
    queryMock.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({
      rows: [
        {
          analytics: false,
          ai_memory: true,
          push_notifications: false,
          sergeant_nudges: false,
          health_data_consent: false,
          active_modules: ["nutrition", "finyk"],
          updated_at: new Date("2026-08-05T09:00:00.000Z"),
        },
      ],
    });
    const app = createApp();
    const res = await request(app)
      .patch("/api/v1/me/preferences")
      .set("X-Requested-With", "XMLHttpRequest")
      .set("Authorization", "Bearer x")
      // Дублікат навмисне: `CHECK` міграції 116 його НЕ ловить (вираз
      // CHECK не може містити підзапит), тож дедуп — обовʼязок Zod-схеми.
      .send({ activeModules: ["nutrition", "finyk", "nutrition"] });

    expect(res.status).toBe(200);
    expect(res.body.activeModules).toEqual(["nutrition", "finyk"]);
    const [, params] = queryMock.mock.calls[1]!;
    expect(params?.[6]).toEqual(["nutrition", "finyk"]);
  });

  it("PATCH /api/v1/me/preferences розрізняє порожній вибір і його відсутність", async () => {
    getSessionUserMock.mockResolvedValueOnce(user);
    queryMock.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({
      rows: [
        {
          analytics: false,
          ai_memory: true,
          push_notifications: false,
          sergeant_nudges: false,
          health_data_consent: false,
          active_modules: [],
          updated_at: new Date("2026-08-05T09:00:00.000Z"),
        },
      ],
    });
    const app = createApp();
    const res = await request(app)
      .patch("/api/v1/me/preferences")
      .set("X-Requested-With", "XMLHttpRequest")
      .set("Authorization", "Bearer x")
      .send({ activeModules: [] });

    expect(res.status).toBe(200);
    expect(res.body.activeModules).toEqual([]);
    const [, params] = queryMock.mock.calls[1]!;
    // `[]`, а не `null`: якби `upsertUserPreferences` зливав ці два
    // стани через `??`, порожній вибір мовчки перетворився б на «не
    // чіпай» і людина не змогла б вимкнути всі модулі.
    expect(params?.[6]).toEqual([]);
  });

  it("PATCH /api/v1/me/preferences відхиляє невідомий shape", async () => {
    getSessionUserMock.mockResolvedValueOnce(user);
    const app = createApp();
    const res = await request(app)
      .patch("/api/v1/me/preferences")
      .set("X-Requested-With", "XMLHttpRequest")
      .set("Authorization", "Bearer x")
      .send({ analytics: "yes" });

    expect(res.status).toBe(400);
    expect(queryMock).not.toHaveBeenCalled();
  });

  it("GET /api/v1/me/export не вибирає raw secrets/tokens", async () => {
    getSessionUserMock.mockResolvedValueOnce(user);
    queryMock.mockResolvedValue({ rows: [] });
    // Експорт іде одним зʼєднанням пулу: клієнт ділить той самий queryMock.
    mockPool.connect.mockResolvedValueOnce({
      query: queryMock,
      release: vi.fn(),
    });
    const app = createApp();
    const res = await request(app)
      .get("/api/v1/me/export")
      .set("Authorization", "Bearer x");

    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ id: user.id, email: user.email });
    expect(res.body.data).toMatchObject({
      mono: { connection: null, accounts: [], transactions: [] },
      billing: { subscriptions: [] },
      push: { webSubscriptions: [], devices: [] },
    });
    expect(res.body.data.routine).toHaveProperty("routine_habits");
    const sql = queryMock.mock.calls.map((call) => String(call[0])).join("\n");
    expect(sql).not.toMatch(/token_ciphertext|webhook_secret|token_hash/);
  });

  it("DELETE /api/v1/me доходить до вікна видалення: пароль звірено, мітку поставлено", async () => {
    // Від вікна видалення (2026-09-21) DELETE лише ставить мітку і вимагає
    // пароль; миттєвої deletion transaction більше немає. Тут перевіряється
    // саме аліас /api/v1: запит проходить гварди й доходить до мітки.
    getSessionUserMock.mockResolvedValueOnce(user);
    const { requestAccountDeletion } =
      await import("../modules/me/dataRights.js");
    const app = createApp();
    const res = await request(app)
      .delete("/api/v1/me")
      .set("X-Requested-With", "XMLHttpRequest")
      .set("Authorization", "Bearer x")
      .send({ password: "correct-horse" });

    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(vi.mocked(requestAccountDeletion)).toHaveBeenCalledWith(
      expect.anything(),
      user.id,
    );
  });
});

describe("POST /api/v1/push/register", () => {
  const user = { id: "user_abc" };

  it("без сесії → 401", async () => {
    const app = createApp();
    const res = await request(app)
      .post("/api/v1/push/register")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ platform: "ios", token: "t".repeat(64) });
    expect(res.status).toBe(401);
  });

  it("ios токен → INSERT у push_devices з ON CONFLICT", async () => {
    getSessionUserMock.mockResolvedValue(user);
    queryMock.mockResolvedValue({ rowCount: 1, rows: [] });
    const app = createApp();
    const res = await request(app)
      .post("/api/v1/push/register")
      .set("X-Requested-With", "XMLHttpRequest")
      .set("Authorization", "Bearer x")
      .send({ platform: "ios", token: "t".repeat(64) });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, platform: "ios" });
    expect(queryMock).toHaveBeenCalledTimes(1);
    const [sql, params] = queryMock.mock.calls[0]!;
    expect(String(sql)).toMatch(/INSERT INTO push_devices/);
    expect(String(sql)).toMatch(/ON CONFLICT \(platform, token\)/);
    expect(params).toEqual([user.id, "ios", "t".repeat(64)]);
  });

  it("android токен → той самий шлях, platform=android", async () => {
    getSessionUserMock.mockResolvedValue(user);
    queryMock.mockResolvedValue({ rowCount: 1, rows: [] });
    const app = createApp();
    const res = await request(app)
      .post("/api/v1/push/register")
      .set("X-Requested-With", "XMLHttpRequest")
      .set("Authorization", "Bearer x")
      .send({ platform: "android", token: "fcm-registration-token" });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, platform: "android" });
    expect(queryMock!.mock.calls[0]![1]).toEqual([
      user.id,
      "android",
      "fcm-registration-token",
    ]);
  });

  it("web з keys — валідно парситься і доходить до vapid-guard-а", async () => {
    // `vapidReady` у `server/modules/push/push.ts` обчислюється на module-load, тож
    // 200-case для web тут не відтворюваний без підготовки env ДО першого
    // `import` (це вже покриває `server/smoke.test.ts` на рівні subscribe).
    // Тут важливо: discriminated union валідатор приймає `web` payload —
    // без цього ми б впали на 400 raніше, ніж досягли vapid-guard-а.
    getSessionUserMock.mockResolvedValue(user);
    const app = createApp();
    const res = await request(app)
      .post("/api/v1/push/register")
      .set("X-Requested-With", "XMLHttpRequest")
      .set("Authorization", "Bearer x")
      .send({
        platform: "web",
        token: "https://fcm.googleapis.com/wp/xxx",
        keys: { p256dh: "a".repeat(64), auth: "b".repeat(22) },
      });
    // 503 від vapid-guard-а, а не 400 від zod — payload валідний.
    expect(res.status).toBe(503);
    expect(queryMock).not.toHaveBeenCalled();
  });

  it("web без VAPID env → 503", async () => {
    getSessionUserMock.mockResolvedValue(user);
    const app = createApp();
    const res = await request(app)
      .post("/api/v1/push/register")
      .set("X-Requested-With", "XMLHttpRequest")
      .set("Authorization", "Bearer x")
      .send({
        platform: "web",
        token: "https://fcm.googleapis.com/wp/xxx",
        keys: { p256dh: "a".repeat(64), auth: "b".repeat(22) },
      });
    expect(res.status).toBe(503);
    expect(queryMock).not.toHaveBeenCalled();
  });

  it("невалідна platform → 400 (zod)", async () => {
    getSessionUserMock.mockResolvedValue(user);
    const app = createApp();
    const res = await request(app)
      .post("/api/v1/push/register")
      .set("X-Requested-With", "XMLHttpRequest")
      .set("Authorization", "Bearer x")
      .send({ platform: "windows-phone", token: "x" });
    expect(res.status).toBe(400);
    expect(queryMock).not.toHaveBeenCalled();
  });
});

describe("POST /api/v1/push/unregister", () => {
  const user = { id: "user_abc" };

  it("без сесії → 401", async () => {
    const app = createApp();
    const res = await request(app)
      .post("/api/v1/push/unregister")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({ platform: "ios", token: "t".repeat(64) });
    expect(res.status).toBe(401);
  });

  it("web-гілка soft-delete-ить у push_subscriptions за endpoint", async () => {
    getSessionUserMock.mockResolvedValue(user);
    queryMock.mockResolvedValue({ rowCount: 1, rows: [] });
    const app = createApp();
    const res = await request(app)
      .post("/api/v1/push/unregister")
      .set("X-Requested-With", "XMLHttpRequest")
      .set("Authorization", "Bearer x")
      .send({
        platform: "web",
        endpoint: "https://fcm.googleapis.com/wp/xxx",
      });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, platform: "web" });
    expect(queryMock).toHaveBeenCalledTimes(1);
    const [sql, params] = queryMock.mock.calls[0]!;
    expect(String(sql)).toMatch(/UPDATE push_subscriptions/);
    expect(String(sql)).toMatch(/deleted_at = NOW/);
    expect(String(sql)).toMatch(/deleted_at IS NULL/);
    expect(params).toEqual([user.id, "https://fcm.googleapis.com/wp/xxx"]);
  });

  it("native-гілка soft-delete-ить у push_devices за (platform, token)", async () => {
    getSessionUserMock.mockResolvedValue(user);
    queryMock.mockResolvedValue({ rowCount: 1, rows: [] });
    const app = createApp();
    const res = await request(app)
      .post("/api/v1/push/unregister")
      .set("X-Requested-With", "XMLHttpRequest")
      .set("Authorization", "Bearer x")
      .send({ platform: "android", token: "fcm-reg-tok" });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, platform: "android" });
    const [sql, params] = queryMock.mock.calls[0]!;
    expect(String(sql)).toMatch(/UPDATE push_devices/);
    expect(params).toEqual([user.id, "android", "fcm-reg-tok"]);
  });

  it("доступний і на legacy-префіксі /api/push/unregister", async () => {
    getSessionUserMock.mockResolvedValue(user);
    queryMock.mockResolvedValue({ rowCount: 1, rows: [] });
    const app = createApp();
    const res = await request(app)
      .post("/api/push/unregister")
      .set("X-Requested-With", "XMLHttpRequest")
      .set("Authorization", "Bearer x")
      .send({
        platform: "web",
        endpoint: "https://fcm.googleapis.com/wp/xxx",
      });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, platform: "web" });
  });

  it("невалідний web-payload без endpoint → 400", async () => {
    getSessionUserMock.mockResolvedValue(user);
    const app = createApp();
    const res = await request(app)
      .post("/api/v1/push/unregister")
      .set("X-Requested-With", "XMLHttpRequest")
      .set("Authorization", "Bearer x")
      .send({ platform: "web", token: "not-a-url" });
    expect(res.status).toBe(400);
    expect(queryMock).not.toHaveBeenCalled();
  });
});

/**
 * H8 — `Cross-Origin-Resource-Policy` per-route classification.
 *
 * Глобальний `apiHelmetMiddleware` сетить `CORP: cross-origin` на всі
 * відповіді, бо SPA на Vercel мусить fetch-ити Railway-API. Це створює
 * login-state oracle: зловмисний `<img src="…/api/me">` може за `onload`
 * визначити, чи залогінений користувач. Картка
 * `docs/security/hardening/H8-corp-per-route.md` вимагає override-а на
 * `same-origin` для session-protected роутів.
 *
 * Реалізація: `requireSession*` сетить хедер до резолву сесії, тож
 * автоматично покриває весь `/api/me`, `/api/mono/*`, `/api/sync/*`,
 * `/api/push/*`, `/api/coach/*`, `/api/nutrition/*`, `/api/transcribe`,
 * `/api/ai-memory/*` тощо. Публічні endpoint-и без `requireSession`
 * (`/healthz`, `/api/metrics/web-vitals`, `/api/csp-report`,
 * `/api/auth/*`) лишаються `cross-origin`.
 */
describe("H8: Cross-Origin-Resource-Policy per-route", () => {
  const user = {
    id: "user_h8",
    email: "h8@example.com",
    name: "H8",
    image: null,
    emailVerified: true,
  };

  it("session-protected /api/me з валідною сесією → CORP=same-origin", async () => {
    getSessionUserMock.mockResolvedValueOnce(user);
    const app = createApp();
    const res = await request(app)
      .get("/api/me")
      .set("Authorization", "Bearer x");
    expect(res.status).toBe(200);
    expect(res.headers["cross-origin-resource-policy"]).toBe("same-origin");
  });

  it("session-protected /api/me без сесії (401) → теж CORP=same-origin", async () => {
    // Найкритичніший кейс H8: 401 не може лишатися cross-origin, бо
    // тоді стейт-оракул через `<img onload>` все одно працює — браузер
    // дозволив би пікселю завантажитись (status code не приховується від
    // attacker-сторінки). Хедер мусить блокувати тіло до перевірки auth.
    const app = createApp();
    const res = await request(app).get("/api/me");
    expect(res.status).toBe(401);
    expect(res.headers["cross-origin-resource-policy"]).toBe("same-origin");
  });

  it("публічний /healthz → CORP=cross-origin (helmet default)", async () => {
    const app = createApp();
    const res = await request(app).get("/healthz");
    // Health-check мусить лишатись cross-origin — інакше зовнішні
    // моніторинг-чек-апи (UptimeRobot, Pingdom) ламаються.
    expect(res.headers["cross-origin-resource-policy"]).toBe("cross-origin");
  });

  it("публічний /api/csp-report → CORP=cross-origin (CSP-репорти прилітають з Vercel-домену)", async () => {
    const app = createApp();
    const res = await request(app)
      .post("/api/csp-report")
      .set("X-Requested-With", "XMLHttpRequest")
      .set("Content-Type", "application/csp-report")
      .send(
        JSON.stringify({
          "csp-report": {
            "document-uri": "https://sergeant.vercel.app/",
            "violated-directive": "img-src",
            "blocked-uri": "https://attacker.example/x.png",
          },
        }),
      );
    // 204 (legacy) або 202 (Reporting-API) — обидва no-content; нам важливий
    // саме хедер. CSP-report ENDPOINT свідомо cross-origin: браузери шлють
    // звіти з фронта (Vercel) на API (Railway), тож same-origin зламає сам
    // канал збирання даних про CSP-порушення.
    expect([202, 204]).toContain(res.status);
    expect(res.headers["cross-origin-resource-policy"]).toBe("cross-origin");
  });

  it("публічний /api/metrics/web-vitals → CORP=cross-origin (анонімна метрика з фронта)", async () => {
    const app = createApp();
    const res = await request(app)
      .post("/api/metrics/web-vitals")
      .set("X-Requested-With", "XMLHttpRequest")
      .send({
        name: "LCP",
        id: "v1-1234",
        value: 1234,
        rating: "good",
        navigationType: "navigate",
      });
    // Web-vitals навмисно cross-origin (`apps/server/src/modules/observability/web-vitals.ts`):
    // вимірюємо realuser-метрики на anonymous-користувачах теж.
    expect(res.headers["cross-origin-resource-policy"]).toBe("cross-origin");
  });
});

/**
 * H6 — sensitive-action gate `/api/mono/connect`.
 *
 * Гейт відновлено 2026-09-16 разом із беточним винятком у `mono-webhook.ts`:
 * `RESEND_API_KEY` тепер обовʼязковий для старту прода (`betterAuthEnv.ts`),
 * `RESEND_FROM` і верифікований домен налаштовані, тож передумова «листи не
 * доходять» більше не діє. Неверифікований користувач знову отримує
 * `403 EMAIL_VERIFICATION_REQUIRED`; `requireSession()` (401 для анонів)
 * лишається чинним і не має downgrade-итись у 403.
 */
describe("H6: /api/mono/connect gate on email verification", () => {
  // `MONO_WEBHOOK_ENABLED` за замовчуванням false у тест-env, тож для
  // реалістичного gate-кейсу його треба ввімкнути. Без цього handler
  // повертає 404 ще до перевірки email_verified.
  const savedMonoFlags: Record<string, string | undefined> = {};
  const MONO_KEYS = [
    "MONO_WEBHOOK_ENABLED",
    "MONO_TOKEN_ENC_KEY",
    "PUBLIC_API_BASE_URL",
  ];
  for (const k of MONO_KEYS) savedMonoFlags[k] = process.env[k];

  beforeEach(() => {
    process.env["MONO_WEBHOOK_ENABLED"] = "true";
    process.env["MONO_TOKEN_ENC_KEY"] = "0".repeat(64);
    process.env["PUBLIC_API_BASE_URL"] = "https://api.example.com";
  });

  afterAll(() => {
    for (const k of MONO_KEYS) {
      if (savedMonoFlags[k] === undefined) delete process.env[k];
      else process.env[k] = savedMonoFlags[k];
    }
  });

  it("unverified user → 403 EMAIL_VERIFICATION_REQUIRED", async () => {
    getSessionUserMock.mockResolvedValueOnce({
      id: "u-unverified",
      email: "squat@victim.com",
      name: "Squatter",
      image: null,
      emailVerified: false,
    });
    const app = createApp();
    // Токен навмисно короткий: якби гейт пропустив, запит дійшов би до
    // `connectHandler` і впав уже на його перевірці — тобто з іншим кодом.
    // Саме тому тут звіряється КОД, а не лише статус: 403 без
    // `EMAIL_VERIFICATION_REQUIRED` означав би, що відмову дав хтось інший.
    const res = await request(app)
      .post("/api/mono/connect")
      .set("X-Requested-With", "XMLHttpRequest")
      .set("Authorization", "Bearer x")
      .set("Content-Type", "application/json")
      .send({ token: "short" });
    expect(res.status).toBe(403);
    expect(res.body?.code).toBe("EMAIL_VERIFICATION_REQUIRED");
  });

  it("verified user проходить email-гейт (відмова, якщо є, приходить не від нього)", async () => {
    getSessionUserMock.mockResolvedValueOnce({
      id: "u-verified",
      email: "owner@example.com",
      name: "Owner",
      image: null,
      emailVerified: true,
    });
    const app = createApp();
    const res = await request(app)
      .post("/api/mono/connect")
      .set("X-Requested-With", "XMLHttpRequest")
      .set("Authorization", "Bearer x")
      .set("Content-Type", "application/json")
      .send({ token: "short" });
    // Контрольний бік гейта: підтверджена пошта не має отримувати
    // `EMAIL_VERIFICATION_REQUIRED` за жодних обставин. Без цього тесту
    // гейт, який реджектить ВСІХ, виглядав би так само зелено.
    expect(res.body?.code).not.toBe("EMAIL_VERIFICATION_REQUIRED");
  });

  it("unauthenticated → 401 (gate не downgrades 401 у 403)", async () => {
    // Сесії немає взагалі — `requireSession()` має спрацювати першим.
    const app = createApp();
    const res = await request(app)
      .post("/api/mono/connect")
      .set("X-Requested-With", "XMLHttpRequest")
      .set("Content-Type", "application/json")
      .send({ token: "x".repeat(20) });
    expect(res.status).toBe(401);
    expect(res.body).toMatchObject({ code: "UNAUTHORIZED" });
  });
});
