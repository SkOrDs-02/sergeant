import express from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createEmailUnsubscribeRouter } from "./email-unsubscribe.js";
import { signUnsubscribeToken } from "../email/ftuxUnsubscribeToken.js";
import { requireCsrfHeader } from "../http/requireCsrfHeader.js";
import { apiHelmetMiddleware } from "../http/security.js";

function makePool() {
  return {
    query: vi.fn().mockResolvedValue({ rows: [] }),
  };
}

function makeApp(pool: ReturnType<typeof makePool>) {
  const app = express();
  app.use(createEmailUnsubscribeRouter({ pool: pool as never }));
  return app;
}

describe("GET /api/email/unsubscribe", () => {
  const ORIGINAL_SECRET = process.env["BETTER_AUTH_SECRET"];

  beforeEach(() => {
    process.env["BETTER_AUTH_SECRET"] = "test-secret-for-unsubscribe-32bytes!";
  });

  afterEach(() => {
    if (ORIGINAL_SECRET === undefined) {
      delete process.env["BETTER_AUTH_SECRET"];
    } else {
      process.env["BETTER_AUTH_SECRET"] = ORIGINAL_SECRET;
    }
  });

  it("валідний токен → 200, сторінка-підтвердження з формою, БЕЗ запису", async () => {
    const pool = makePool();
    const token = signUnsubscribeToken({ userId: "u-happy" });
    expect(token).not.toBeNull();
    const res = await request(makeApp(pool)).get(
      `/api/email/unsubscribe?u=${encodeURIComponent(token!)}`,
    );

    expect(res.status).toBe(200);
    expect(res.text).toContain("Відписатися від листів?");
    expect(res.text).toContain('method="post"');
    expect(res.text).toContain(`action="?u=${encodeURIComponent(token!)}"`);
    expect(res.text).not.toContain("Готово");
    expect(pool.query).not.toHaveBeenCalled();
  });

  it("форма зі сторінки підтвердження відписує тим самим токеном", async () => {
    const pool = makePool();
    pool.query.mockResolvedValueOnce({ rows: [{ id: "1" }] });
    const token = signUnsubscribeToken({ userId: "u-form" });
    const app = makeApp(pool);

    const page = await request(app).get(
      `/api/email/unsubscribe?u=${encodeURIComponent(token!)}`,
    );
    const action = /action="([^"]+)"/.exec(page.text)?.[1];
    expect(action).toBeDefined();
    const res = await request(app)
      .post(`/api/email/unsubscribe${action!.replace(/&amp;/g, "&")}`)
      .type("form")
      .send("List-Unsubscribe=One-Click");

    expect(res.status).toBe(200);
    expect(res.text).toContain("Готово");
    const [sql, values] = pool.query.mock.calls[0]!;
    expect(sql).toContain("INSERT INTO email_unsubscribes");
    expect(sql).toContain("ON CONFLICT");
    expect(values).toEqual(["u-form", "ftux_drip"]);
  });

  it("повторна відписка (ON CONFLICT DO NOTHING → 0 rows): 200 + success-сторінка", async () => {
    const pool = makePool();
    pool.query.mockResolvedValueOnce({ rows: [] });
    const token = signUnsubscribeToken({ userId: "u-repeat" });
    const res = await request(makeApp(pool)).post(
      `/api/email/unsubscribe?u=${encodeURIComponent(token!)}`,
    );

    expect(res.status).toBe(200);
    // Сторінка все одно success-варіант ("Готово"), бо для юзера ефект той самий.
    expect(res.text).toContain("Готово");
  });

  it("bad token (tampered): 200 + invalid-сторінка, БЕЗ INSERT", async () => {
    const pool = makePool();
    const token = signUnsubscribeToken({ userId: "u-bad" });
    const tampered = token!.slice(0, -2) + "00";

    const res = await request(makeApp(pool)).get(
      `/api/email/unsubscribe?u=${encodeURIComponent(tampered)}`,
    );

    expect(res.status).toBe(200);
    expect(res.text.toLowerCase()).toContain("вже не діє");
    expect(pool.query).not.toHaveBeenCalled();
  });

  it("missing token: 200 + invalid-сторінка", async () => {
    const pool = makePool();
    const res = await request(makeApp(pool)).get("/api/email/unsubscribe");
    expect(res.status).toBe(200);
    expect(res.text.toLowerCase()).toContain("вже не діє");
    expect(pool.query).not.toHaveBeenCalled();
  });

  it("без BETTER_AUTH_SECRET: 503 plain text", async () => {
    delete process.env["BETTER_AUTH_SECRET"];
    const pool = makePool();
    const res = await request(makeApp(pool)).get(
      "/api/email/unsubscribe?u=anything",
    );
    expect(res.status).toBe(503);
    expect(res.text).toContain("not configured");
  });
});

describe("POST /api/email/unsubscribe (RFC 8058 one-click, priv-22)", () => {
  const ORIGINAL_SECRET = process.env["BETTER_AUTH_SECRET"];

  beforeEach(() => {
    process.env["BETTER_AUTH_SECRET"] = "test-secret-for-unsubscribe-32bytes!";
  });

  afterEach(() => {
    if (ORIGINAL_SECRET === undefined) {
      delete process.env["BETTER_AUTH_SECRET"];
    } else {
      process.env["BETTER_AUTH_SECRET"] = ORIGINAL_SECRET;
    }
  });

  // Як у проді: CSRF-гейт на `/api` стоїть перед роутером. Поштовик шле POST
  // без cookie і без `X-Requested-With`, тож шлях мусить бути exempt.
  function makeProdLikeApp(pool: ReturnType<typeof makePool>) {
    const app = express();
    app.use("/api", requireCsrfHeader());
    app.use(createEmailUnsubscribeRouter({ pool: pool as never }));
    return app;
  }

  it("валідний токен у query + тіло One-Click → 200 і запис відписки", async () => {
    const pool = makePool();
    pool.query.mockResolvedValueOnce({ rows: [{ id: "1" }] });
    const token = signUnsubscribeToken({ userId: "u-oneclick" });

    const res = await request(makeProdLikeApp(pool))
      .post(`/api/email/unsubscribe?u=${encodeURIComponent(token!)}`)
      .type("form")
      .send("List-Unsubscribe=One-Click");

    expect(res.status).toBe(200);
    expect(pool.query).toHaveBeenCalledTimes(1);
    const [sql, values] = pool.query.mock.calls[0]!;
    expect(sql).toContain("INSERT INTO email_unsubscribes");
    expect(values).toEqual(["u-oneclick", "ftux_drip"]);
  });

  it("підроблений токен → 200 без запису", async () => {
    const pool = makePool();
    const token = signUnsubscribeToken({ userId: "u-bad" });

    const res = await request(makeProdLikeApp(pool))
      .post(
        `/api/email/unsubscribe?u=${encodeURIComponent(token!.slice(0, -2) + "00")}`,
      )
      .type("form")
      .send("List-Unsubscribe=One-Click");

    expect(res.status).toBe(200);
    expect(pool.query).not.toHaveBeenCalled();
  });
});

describe("CSP сторінок відписки під глобальним API-helmet", () => {
  const ORIGINAL_SECRET = process.env["BETTER_AUTH_SECRET"];

  beforeEach(() => {
    process.env["BETTER_AUTH_SECRET"] = "test-secret-for-unsubscribe-32bytes!";
  });

  afterEach(() => {
    if (ORIGINAL_SECRET === undefined) {
      delete process.env["BETTER_AUTH_SECRET"];
    } else {
      process.env["BETTER_AUTH_SECRET"] = ORIGINAL_SECRET;
    }
  });

  // Як у проді (app.ts): helmet з `form-action 'none'` стоїть перед усіма
  // роутами. Без override браузер блокує submit кнопки «Відписатися».
  function makeHelmetApp(pool: ReturnType<typeof makePool>) {
    const app = express();
    app.use(apiHelmetMiddleware());
    app.use(createEmailUnsubscribeRouter({ pool: pool as never }));
    return app;
  }

  function directives(header: string | undefined): Map<string, string> {
    const out = new Map<string, string>();
    for (const part of (header ?? "").split(";")) {
      const [name, ...values] = part.trim().split(/\s+/);
      if (name) out.set(name, values.join(" "));
    }
    return out;
  }

  it("GET-підтвердження дозволяє form-action 'self' та інлайнові стилі", async () => {
    const pool = makePool();
    const token = signUnsubscribeToken({ userId: "u-csp" });
    const res = await request(makeHelmetApp(pool)).get(
      `/api/email/unsubscribe?u=${encodeURIComponent(token!)}`,
    );

    expect(res.status).toBe(200);
    const csp = directives(res.headers["content-security-policy"]);
    expect(csp.get("form-action")).toBe("'self'");
    expect(csp.get("style-src")).toBe("'unsafe-inline'");
    expect(csp.get("default-src")).toBe("'none'");
    expect(csp.get("frame-ancestors")).toBe("'none'");
    expect(csp.has("script-src")).toBe(false);
  });

  it("POST-результат і invalid-сторінка теж з цією CSP", async () => {
    const pool = makePool();
    pool.query.mockResolvedValueOnce({ rows: [{ id: "1" }] });
    const token = signUnsubscribeToken({ userId: "u-csp-post" });
    const app = makeHelmetApp(pool);

    const ok = await request(app).post(
      `/api/email/unsubscribe?u=${encodeURIComponent(token!)}`,
    );
    const bad = await request(app).get("/api/email/unsubscribe?u=nope");

    for (const res of [ok, bad]) {
      const csp = directives(res.headers["content-security-policy"]);
      expect(csp.get("form-action")).toBe("'self'");
      expect(csp.get("style-src")).toBe("'unsafe-inline'");
    }
  });
});
