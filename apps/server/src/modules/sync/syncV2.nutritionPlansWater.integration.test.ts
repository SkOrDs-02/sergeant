/**
 * Integration: плани харчування (`nutrition_plans`, міграція 180) і дельти води
 * (`nutrition_water_log` + `delta_ml`) через реальні `syncV2Push` / `syncV2Pull`.
 *
 * Запускається через `vitest.integration.config.ts`. Postgres - Testcontainers;
 * без Docker локально можна вказати вже мігровану базу:
 * `SYNC_TEST_DATABASE_URL=postgresql://… pnpm test:integration -- nutritionPlansWater`
 * (тест чистить лише власні таблиці й власних тест-юзерів `npw-*`).
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import fs from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";
import pg from "pg";
import { GenericContainer, Wait } from "testcontainers";
import type { StartedTestContainer } from "testcontainers";
import type { Request, Response } from "express";

let syncV2Push: typeof import("./syncV2.js").syncV2Push;
let syncV2Pull: typeof import("./syncV2.js").syncV2Pull;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.resolve(__dirname, "..", "..", "migrations");
const TIMEOUT_MS = 240_000;

let container: StartedTestContainer | undefined;
let testPool: pg.Pool | undefined;
let ready = false;

async function runMigrations(p: pg.Pool): Promise<void> {
  const files = (await fs.readdir(MIGRATIONS_DIR))
    .filter((f) => f.endsWith(".sql") && !f.endsWith(".down.sql"))
    .sort();
  for (const file of files) {
    const sql = (
      await fs.readFile(path.join(MIGRATIONS_DIR, file), "utf8")
    ).trim();
    if (sql) await p.query(sql);
  }
}

async function ensureUser(userId: string): Promise<void> {
  await testPool!.query(
    `INSERT INTO "user" (id, email, name, "emailVerified", "createdAt", "updatedAt")
     VALUES ($1, $2, $3, false, NOW(), NOW())
     ON CONFLICT (id) DO NOTHING`,
    [userId, `${userId}@test.local`, userId],
  );
}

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
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      this.body = payload;
      return this;
    },
  };
  return res as TestRes & Response;
}
function makeReq(init: {
  userId: string;
  body?: unknown;
  query?: Record<string, unknown>;
  device?: string;
}): Request & { user: { id: string } } {
  return {
    body: init.body ?? {},
    query: init.query ?? {},
    headers: init.device ? { "x-origin-device-id": init.device } : {},
    user: { id: init.userId },
  } as unknown as Request & { user: { id: string } };
}

type Result = { idempotency_key: string; status: string; reason?: string };

async function push(
  userId: string,
  device: string,
  ops: Array<Record<string, unknown>>,
): Promise<Result[]> {
  const res = makeRes();
  await syncV2Push(makeReq({ userId, device, body: { ops } }), res);
  expect(res.statusCode).toBe(200);
  return (res.body as { results: Result[] }).results;
}

interface PulledOp {
  id: number;
  table: string;
  op: string;
  row: Record<string, unknown>;
  client_ts: string;
  origin_device_id: string | null;
}
async function pull(
  userId: string,
  device: string,
  since = 0,
): Promise<PulledOp[]> {
  const res = makeRes();
  await syncV2Pull(
    makeReq({ userId, device, query: { since: String(since), limit: "500" } }),
    res,
  );
  expect(res.statusCode).toBe(200);
  return (res.body as { ops: PulledOp[] }).ops;
}

let seq = 0;
function waterOp(
  userId: string,
  dateKey: string,
  fields: Record<string, unknown>,
  opts: { key?: string; ts?: string } = {},
): Record<string, unknown> {
  seq += 1;
  const ts = opts.ts ?? new Date(Date.now() - 1000 + seq).toISOString();
  return {
    table: "nutrition_water_log",
    op: "insert",
    row: { user_id: userId, date_key: dateKey, ...fields },
    client_ts: ts,
    idempotency_key: opts.key ?? `w-${userId}-${seq}`,
  };
}
async function waterMl(
  userId: string,
  dateKey: string,
): Promise<number | null> {
  const r = await testPool!.query<{ volume_ml: number }>(
    `SELECT volume_ml FROM nutrition_water_log WHERE user_id = $1 AND date_key = $2`,
    [userId, dateKey],
  );
  return r.rows[0] ? Number(r.rows[0].volume_ml) : null;
}

beforeAll(async () => {
  try {
    let uri = process.env["SYNC_TEST_DATABASE_URL"];
    if (!uri) {
      container = await new GenericContainer("pgvector/pgvector:pg17")
        .withEnvironment({
          POSTGRES_USER: "hub",
          POSTGRES_PASSWORD: "hub",
          POSTGRES_DB: "hub_test",
        })
        .withExposedPorts(5432)
        .withWaitStrategy(
          Wait.forLogMessage(
            /database system is ready to accept connections/,
            2,
          ),
        )
        .start();
      uri = `postgresql://hub:hub@${container.getHost()}:${container.getMappedPort(5432)}/hub_test`;
      testPool = new pg.Pool({ connectionString: uri, max: 5 });
      await runMigrations(testPool);
    } else {
      testPool = new pg.Pool({ connectionString: uri, max: 5 });
    }
    process.env["DATABASE_URL"] = uri;
    ({ syncV2Push, syncV2Pull } = await import("./syncV2.js"));
    ready = true;
  } catch (e) {
    if (process.env["CI"]) throw e;
    console.warn(
      `[nutritionPlansWater integration] Skipping: ${e instanceof Error ? e.message : String(e)}`,
    );
  }
}, TIMEOUT_MS);

afterAll(async () => {
  if (testPool) {
    if (process.env["SYNC_TEST_DATABASE_URL"]) {
      await testPool
        .query(`DELETE FROM "user" WHERE id LIKE 'npw-%'`)
        .catch(() => {});
    }
    await testPool.end().catch(() => {});
  }
  if (container) await container.stop().catch(() => {});
}, TIMEOUT_MS);

beforeEach(async () => {
  if (!ready) return;
  for (const u of ["npw-a", "npw-b", "npw-plan"]) {
    await ensureUser(u);
    await testPool!.query(`DELETE FROM sync_op_log WHERE user_id = $1`, [u]);
    await testPool!.query(
      `DELETE FROM nutrition_water_log WHERE user_id = $1`,
      [u],
    );
    await testPool!.query(`DELETE FROM nutrition_plans WHERE user_id = $1`, [
      u,
    ]);
  }
});

describe("nutrition_plans через syncV2Push/Pull", () => {
  const dayDoc = JSON.stringify({
    plan: { meals: [{ name: "Омлет" }], totalKcal: 400 },
    savedAt: 1_700_000_000_000,
  });
  const planOp = (
    fields: Record<string, unknown>,
    ts: string,
    key: string,
  ): Record<string, unknown> => ({
    table: "nutrition_plans",
    op: "insert",
    row: { user_id: "npw-plan", ...fields },
    client_ts: ts,
    idempotency_key: key,
  });

  it("денний план з одного пристрою доїжджає на інший з ключем дня", async (ctx) => {
    if (!ready) return ctx.skip();
    const ts = new Date(Date.now() - 1000).toISOString();
    const [r] = await push("npw-plan", "dev-1", [
      planOp(
        { kind: "day", plan_key: "2026-11-29", data_json: dayDoc },
        ts,
        "plan-1",
      ),
    ]);
    expect(r?.status).toBe("applied");
    const ops = await pull("npw-plan", "dev-2");
    const got = ops.find((o) => o.table === "nutrition_plans");
    expect(got?.row["plan_key"]).toBe("2026-11-29");
    expect(got?.row["kind"]).toBe("day");
    const db = await testPool!.query(
      `SELECT plan_key, data FROM nutrition_plans WHERE user_id = 'npw-plan' AND kind = 'day'`,
    );
    expect(db.rows[0].plan_key).toBe("2026-11-29");
    expect(db.rows[0].data.plan.totalKcal).toBe(400);
  });

  it("LWW: старіший запис відхиляється, новіший перемагає", async (ctx) => {
    if (!ready) return ctx.skip();
    const t1 = new Date(Date.now() - 5000).toISOString();
    const t2 = new Date(Date.now() - 3000).toISOString();
    const newer = JSON.stringify({ plan: { meals: [{ name: "Новий" }] } });
    await push("npw-plan", "dev-1", [
      planOp({ kind: "day", data_json: newer }, t2, "plan-new"),
    ]);
    const [old] = await push("npw-plan", "dev-2", [
      planOp({ kind: "day", data_json: dayDoc }, t1, "plan-old"),
    ]);
    expect(old).toMatchObject({ status: "rejected", reason: "lww_conflict" });
    const db = await testPool!.query(
      `SELECT data FROM nutrition_plans WHERE user_id = 'npw-plan' AND kind = 'day'`,
    );
    expect(db.rows[0].data.plan.meals[0].name).toBe("Новий");
  });

  it("відхиляє чужий kind, погану форму, завеликий документ і чужого user_id", async (ctx) => {
    if (!ready) return ctx.skip();
    const ts = new Date(Date.now() - 1000).toISOString();
    const big = JSON.stringify({ plan: null, raw: "x".repeat(41_000) });
    const results = await push("npw-plan", "dev-1", [
      planOp({ kind: "month", data_json: dayDoc }, ts, "bad-kind"),
      planOp({ kind: "day", data_json: "[1,2]" }, ts, "bad-shape"),
      planOp(
        { kind: "day", plan_key: "29.11.2026", data_json: dayDoc },
        ts,
        "bad-key",
      ),
      planOp({ kind: "week", data_json: big }, ts, "too-big"),
      {
        ...planOp({ kind: "day", data_json: dayDoc }, ts, "other-user"),
        row: { user_id: "npw-a", kind: "day", data_json: dayDoc },
      },
    ]);
    expect(results.map((r) => r.reason)).toEqual([
      "missing_id",
      "missing_data_json",
      "missing_date_key",
      "text_too_long",
      "user_id_mismatch",
    ]);
  });

  it("очищений план (plan: null) їде тим самим LWW і зберігається", async (ctx) => {
    if (!ready) return ctx.skip();
    const t1 = new Date(Date.now() - 5000).toISOString();
    const t2 = new Date(Date.now() - 3000).toISOString();
    await push("npw-plan", "dev-1", [
      planOp(
        { kind: "week", plan_key: "2026-11-23", data_json: dayDoc },
        t1,
        "w1",
      ),
    ]);
    const [r] = await push("npw-plan", "dev-1", [
      planOp(
        { kind: "week", plan_key: null, data_json: '{"plan":null,"raw":""}' },
        t2,
        "w2",
      ),
    ]);
    expect(r?.status).toBe("applied");
    const db = await testPool!.query(
      `SELECT plan_key, data FROM nutrition_plans WHERE user_id = 'npw-plan' AND kind = 'week'`,
    );
    expect(db.rows[0].plan_key).toBeNull();
    expect(db.rows[0].data.plan).toBeNull();
  });

  it("видалення акаунта каскадом прибирає плани (GDPR)", async (ctx) => {
    if (!ready) return ctx.skip();
    await ensureUser("npw-gdpr");
    await testPool!.query(
      `INSERT INTO nutrition_plans (user_id, kind, data) VALUES ('npw-gdpr','day','{}')`,
    );
    await testPool!.query(`DELETE FROM "user" WHERE id = 'npw-gdpr'`);
    const r = await testPool!.query(
      `SELECT 1 FROM nutrition_plans WHERE user_id = 'npw-gdpr'`,
    );
    expect(r.rowCount).toBe(0);
  });
});

describe("nutrition_water_log: дельти", () => {
  it("дві дельти з різних пристроїв складаються, а не LWW", async (ctx) => {
    if (!ready) return ctx.skip();
    await push("npw-a", "dev-A", [
      waterOp("npw-a", "2026-11-29", { volume_ml: 250, delta_ml: 250 }),
    ]);
    // Пристрій B офлайн мав той самий локальний «250» і додав свої 250.
    await push("npw-a", "dev-B", [
      waterOp("npw-a", "2026-11-29", { volume_ml: 250, delta_ml: 250 }),
    ]);
    expect(await waterMl("npw-a", "2026-11-29")).toBe(500);
  });

  it("повтор того самого оп-у не подвоює воду (ідемпотентність за ключем)", async (ctx) => {
    if (!ready) return ctx.skip();
    const op = waterOp(
      "npw-a",
      "2026-11-29",
      { volume_ml: 250, delta_ml: 250 },
      { key: "same-op" },
    );
    const [first] = await push("npw-a", "dev-A", [op]);
    const [again] = await push("npw-a", "dev-A", [op]);
    expect(first?.status).toBe("applied");
    expect(again?.status).toBe("applied"); // повтор віддає вердикт журналу
    expect(await waterMl("npw-a", "2026-11-29")).toBe(250);
    // і в самому пуші: двічі той самий ключ в одному батчі
    await push("npw-a", "dev-A", [op, op]);
    expect(await waterMl("npw-a", "2026-11-29")).toBe(250);
  });

  it("від'ємна дельта не опускає нижче 0, стеля 10000", async (ctx) => {
    if (!ready) return ctx.skip();
    await push("npw-a", "dev-A", [
      waterOp("npw-a", "2026-11-28", { volume_ml: 0, delta_ml: 300 }),
      waterOp("npw-a", "2026-11-28", { volume_ml: 0, delta_ml: -1000 }),
    ]);
    expect(await waterMl("npw-a", "2026-11-28")).toBe(0);
    await push("npw-a", "dev-A", [
      waterOp("npw-a", "2026-11-27", { volume_ml: 0, delta_ml: 9000 }),
      waterOp("npw-a", "2026-11-27", { volume_ml: 0, delta_ml: 9000 }),
    ]);
    expect(await waterMl("npw-a", "2026-11-27")).toBe(10000);
  });

  it("невалідна дельта відхиляється, рядок не змінюється", async (ctx) => {
    if (!ready) return ctx.skip();
    const results = await push("npw-a", "dev-A", [
      waterOp("npw-a", "2026-11-26", { volume_ml: 0, delta_ml: 0 }),
      waterOp("npw-a", "2026-11-26", { volume_ml: 0, delta_ml: 1.5 }),
      waterOp("npw-a", "2026-11-26", { volume_ml: 0, delta_ml: 10001 }),
      waterOp("npw-a", "2026-11-26", { volume_ml: 0, delta_ml: "250" }),
    ]);
    expect(results.map((r) => r.reason)).toEqual([
      "invalid_delta",
      "invalid_delta",
      "invalid_delta",
      "invalid_delta",
    ]);
    expect(await waterMl("npw-a", "2026-11-26")).toBeNull();
  });

  it("старий клієнт: абсолютний set без delta_ml працює за LWW, як раніше", async (ctx) => {
    if (!ready) return ctx.skip();
    const t1 = new Date(Date.now() - 4000).toISOString();
    const t2 = new Date(Date.now() - 2000).toISOString();
    await push("npw-a", "dev-A", [
      waterOp("npw-a", "2026-11-25", { volume_ml: 750 }, { ts: t2 }),
    ]);
    const [stale] = await push("npw-a", "dev-old", [
      waterOp("npw-a", "2026-11-25", { volume_ml: 100 }, { ts: t1 }),
    ]);
    expect(stale).toMatchObject({ status: "rejected", reason: "lww_conflict" });
    expect(await waterMl("npw-a", "2026-11-25")).toBe(750);
  });

  it("старий set ПІСЛЯ дельт: новіший за часом set перемагає, старіший - ні", async (ctx) => {
    if (!ready) return ctx.skip();
    const tDelta = new Date(Date.now() - 6000).toISOString();
    const tSetNewer = new Date(Date.now() - 3000).toISOString();
    const tSetOlder = new Date(Date.now() - 9000).toISOString();
    await push("npw-a", "dev-A", [
      waterOp(
        "npw-a",
        "2026-11-24",
        { volume_ml: 500, delta_ml: 500 },
        { ts: tDelta },
      ),
    ]);
    const [older] = await push("npw-a", "dev-old", [
      waterOp("npw-a", "2026-11-24", { volume_ml: 100 }, { ts: tSetOlder }),
    ]);
    expect(older?.reason).toBe("lww_conflict");
    expect(await waterMl("npw-a", "2026-11-24")).toBe(500);
    const [newer] = await push("npw-a", "dev-old", [
      waterOp("npw-a", "2026-11-24", { volume_ml: 100 }, { ts: tSetNewer }),
    ]);
    expect(newer?.status).toBe("applied");
    expect(await waterMl("npw-a", "2026-11-24")).toBe(100);
    // дельта, що прийшла після set-а, додається поверх нього
    await push("npw-a", "dev-B", [
      waterOp("npw-a", "2026-11-24", { volume_ml: 350, delta_ml: 250 }),
    ]);
    expect(await waterMl("npw-a", "2026-11-24")).toBe(350);
  });

  it("pull інших пристроїв отримує підсумок, а автор - серверний оп (origin NULL)", async (ctx) => {
    if (!ready) return ctx.skip();
    await push("npw-b", "dev-A", [
      waterOp("npw-b", "2026-11-23", { volume_ml: 250, delta_ml: 250 }),
    ]);
    await push("npw-b", "dev-B", [
      waterOp("npw-b", "2026-11-23", { volume_ml: 250, delta_ml: 250 }),
    ]);
    // Автор B: власний оп відфільтровано, але серверний follow-up приходить.
    const forB = (await pull("npw-b", "dev-B")).filter(
      (o) => o.table === "nutrition_water_log",
    );
    expect(forB.every((o) => o.origin_device_id !== "dev-B")).toBe(true);
    const last = forB[forB.length - 1]!;
    expect(last.row).toEqual({
      user_id: "npw-b",
      date_key: "2026-11-23",
      volume_ml: 500,
    });
    expect(last.origin_device_id).toBeNull();
    // Новий клієнт A теж бачить підсумок останнім і без delta_ml.
    const forA = (await pull("npw-b", "dev-A")).filter(
      (o) => o.table === "nutrition_water_log",
    );
    for (const o of forA) expect(o.row["delta_ml"]).toBeUndefined();
    expect(forA[forA.length - 1]!.row["volume_ml"]).toBe(500);
    // Мітка серверного оп-а не раніше за мітки авторів: застосується LWW.
    const serverTs = Date.parse(last.client_ts);
    for (const o of forA) {
      expect(serverTs).toBeGreaterThanOrEqual(Date.parse(o.client_ts));
    }
  });
});
