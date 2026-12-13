/**
 * `POST /api/chat/attachments/recognize`: порядок гейтів маршруту.
 * Вимикач і згода на дані про здоровʼя стоять до хендлера, тож без них
 * модель не викликається і квота не чіпається.
 *
 * Status: Active
 */
import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  hasConsentMock,
  getSessionUserMock,
  handlerMock,
  mockPool,
  enabledMock,
} = vi.hoisted(() => ({
  hasConsentMock: vi.fn(),
  getSessionUserMock: vi.fn(),
  handlerMock: vi.fn((_req: unknown, res: express.Response) =>
    res.json({ records: [] }),
  ),
  mockPool: { query: vi.fn(), connect: vi.fn(), on: vi.fn() },
  enabledMock: vi.fn(() => true),
}));

vi.mock("../db.js", () => ({ default: mockPool, pool: mockPool }));
vi.mock("../auth.js", () => ({
  auth: { handler: async () => new Response(null, { status: 404 }) },
  getSessionUser: getSessionUserMock,
  getSessionUserSoft: vi.fn().mockResolvedValue(null),
}));
vi.mock("../modules/ai-memory/consent.js", () => ({
  hasHealthDataConsent: hasConsentMock,
}));
// Лімітер тут не предмет тесту (`http/rateLimit.test.ts`), а fail-closed
// без справжньої бази дав би 503 на кожен запит.
vi.mock("../http/index.js", async () => ({
  ...(await vi.importActual<typeof import("../http/index.js")>(
    "../http/index.js",
  )),
  rateLimitExpress: () => (_req: unknown, _res: unknown, next: () => void) =>
    next(),
}));
vi.mock("../modules/attachments/recognize.js", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("../modules/attachments/recognize.js")
  >()),
  default: handlerMock,
  // Розбір значень вимикача тримає recognize.test.ts; тут лише проводка.
  attachmentsEnabled: enabledMock,
}));

async function makeApp() {
  vi.stubEnv("STRIPE_ENABLED", "false");
  vi.resetModules();
  const { createChatRouter } = await import("./chat.js");
  const app = express();
  app.use(express.json());
  app.use(createChatRouter());
  const { errorHandler } = await import("../http/index.js");
  app.use(errorHandler);
  return app;
}

const post = (app: express.Express) =>
  request(app)
    .post("/api/chat/attachments/recognize")
    .set("x-test-user-id", "u1")
    .send({ files: [] });

describe("/api/chat/attachments/recognize - гейти", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
    getSessionUserMock.mockResolvedValue({ id: "u1" });
    // Порожні рядки: немає запиту на видалення акаунта й інших станів сесії.
    mockPool.query.mockResolvedValue({ rows: [], rowCount: 0 });
  });

  it("без згоди → 403 HEALTH_CONSENT_REQUIRED, хендлер не викликано", async () => {
    hasConsentMock.mockResolvedValue(false);
    const res = await post(await makeApp());
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("HEALTH_CONSENT_REQUIRED");
    expect(handlerMock).not.toHaveBeenCalled();
  });

  it("вимикач вимкнено → 503 ATTACHMENTS_DISABLED ще до згоди", async () => {
    hasConsentMock.mockResolvedValue(true);
    const app = await makeApp();
    enabledMock.mockReturnValueOnce(false);
    const res = await post(app);
    expect(res.status).toBe(503);
    expect(res.body.code).toBe("ATTACHMENTS_DISABLED");
    expect(hasConsentMock).not.toHaveBeenCalled();
    expect(handlerMock).not.toHaveBeenCalled();
  });

  it("зі згодою → хендлер", async () => {
    hasConsentMock.mockResolvedValue(true);
    const res = await post(await makeApp());
    expect(res.status).toBe(200);
    expect(handlerMock).toHaveBeenCalledTimes(1);
  });
});
