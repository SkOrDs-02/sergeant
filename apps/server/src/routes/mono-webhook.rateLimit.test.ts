import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";

/**
 * Wiring лімітерів Monobank-роутера: вебхук лімітується за хешем секрету зі
 * шляху (сам секрет у ключ не потрапляє, Hard Rule #21), відповідь 429.
 */

const { limiterCalls, handlerMock } = vi.hoisted(() => ({
  limiterCalls: [] as Array<{
    key: string;
    limit: number;
    subject?: (req: unknown) => string | undefined;
  }>,
  handlerMock: vi.fn(),
}));

vi.mock("../http/index.js", () => {
  const pass = () => (_q: unknown, _s: unknown, next: () => void) => next();
  return {
    rateLimitExpress: (o: {
      key: string;
      limit: number;
      subject?: (req: unknown) => string | undefined;
    }) => {
      limiterCalls.push(o);
      let n = 0;
      return (
        _req: unknown,
        res: { status(c: number): { json(b: unknown): void } },
        next: () => void,
      ) => {
        if (o.key === "api:mono:webhook" && ++n > o.limit) {
          res.status(429).json({ error: "rate" });
          return;
        }
        next();
      };
    },
    requireFreshSession: pass,
    requireSession: pass,
    requireVerifiedEmail: pass,
    setModule: () => (_q: unknown, _s: unknown, next: () => void) => next(),
  };
});
vi.mock("../modules/mono/webhook.js", async () => {
  const actual = await vi.importActual<
    typeof import("../modules/mono/webhook.js")
  >("../modules/mono/webhook.js");
  return { ...actual, webhookHandler: handlerMock };
});

import { createMonoWebhookRouter } from "./mono-webhook.js";

const SECRET = "ab".repeat(32);

beforeEach(() => {
  handlerMock.mockReset();
  handlerMock.mockImplementation(
    (_q: unknown, res: { json(b: unknown): void }) => res.json({ ok: true }),
  );
});

describe("mono router rate limits", () => {
  it("кожен сесійний роут має власний лімітер", () => {
    const keys = limiterCalls.map((c) => c.key);
    // створюється при імпорті модуля й у createMonoWebhookRouter()
    createMonoWebhookRouter();
    for (const k of [
      "api:mono:webhook",
      "api:mono:connect",
      "api:mono:disconnect",
      "api:mono:sync-state",
      "api:mono:accounts",
      "api:mono:jars",
      "api:mono:transactions",
      "api:mono:backfill",
      "api:mono:backfill-progress",
    ]) {
      expect([...keys, ...limiterCalls.map((c) => c.key)]).toContain(k);
    }
  });

  it("subject вебхука це хеш секрету, а не секрет", () => {
    const wh = limiterCalls.find((c) => c.key === "api:mono:webhook")!;
    const subject = wh.subject!({
      params: { secret: SECRET },
      headers: {},
    });
    expect(subject).toMatch(/^wh:[0-9a-f]{32}$/);
    expect(subject).not.toContain(SECRET);
    expect(wh.subject!({ params: {}, headers: {} })).toBeUndefined();
  });

  it("понад ліміт вебхук відповідає 429", async () => {
    const app = express();
    app.use(createMonoWebhookRouter());
    let last = 200;
    for (let i = 0; i < 121; i++) {
      last = (await request(app).post(`/api/mono/webhook/${SECRET}`)).status;
    }
    expect(last).toBe(429);
  });
});
