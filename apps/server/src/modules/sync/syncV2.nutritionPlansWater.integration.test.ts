/**
 * Integration: плани харчування (`nutrition_plans`, міграція 180) і дельти води
 * (`nutrition_water_log` + `delta_ml`) через реальні `syncV2Push` / `syncV2Pull`.
 *
 * Запускається через `vitest.integration.config.ts`. Postgres - Testcontainers;
 * без Docker локально можна вказати вже мігровану базу:
 * `SYNC_TEST_DATABASE_URL=postgresql://… pnpm test:integration -- nutritionPlansWater`
 * (тест чистить лише власні таблиці й власних тест-юзерів `npw-*`).
 */
import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
  vi,
} from "vitest";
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
    const big = JSON.stringify({ plan: null, raw: "x".repeat(49_000) });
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

  it("реалістичний структурований документ біля серверного ліміту проходить валідацію і CHECK бази", async (ctx) => {
    if (!ready) return ctx.skip();
    const { PLAN_DATA_MAX_BYTES } = await import("./nutrition/applyPlans.js");
    // Багато коротких ключів і значень: саме так jsonb::text розпухає найбільше
    // (пробіл після кожного `:` і `,`).
    const meals: Array<Record<string, unknown>> = [];
    let doc = "";
    for (let n = 1; ; n += 1) {
      meals.push({ n, a: 1, b: 2, c: [1, 2, 3], d: "x" });
      const next = JSON.stringify({ plan: { meals } });
      if (Buffer.byteLength(next, "utf8") > PLAN_DATA_MAX_BYTES) break;
      doc = next;
    }
    expect(Buffer.byteLength(doc, "utf8")).toBeGreaterThan(
      PLAN_DATA_MAX_BYTES - 200,
    );
    const ts = new Date(Date.now() - 1000).toISOString();
    const [r] = await push("npw-plan", "dev-1", [
      planOp({ kind: "day", data_json: doc }, ts, "near-limit"),
    ]);
    expect(r).toMatchObject({ status: "applied" });
    const len = await testPool!.query<{ n: number }>(
      `SELECT octet_length(data::text) AS n FROM nutrition_plans WHERE user_id='npw-plan' AND kind='day'`,
    );
    expect(Number(len.rows[0]!.n)).toBeLessThanOrEqual(65536);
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

  it("обрізані мітки пристрою, що поспішає (> now): follow-up вищий за мітку кожного опа, updated_at не падає", async (ctx) => {
    if (!ready) return ctx.skip();
    // `Date.now()` заморожено на 5 с у майбутньому: обрізані мітки `now, now+1, …`
    // вищі за реальний серверний `new Date()` у `finalizeFollowUps`.
    const frozen = Date.now() + 5000;
    const spy = vi.spyOn(Date, "now").mockReturnValue(frozen);
    const future = new Date(frozen + 60_000).toISOString();
    const ops = Array.from({ length: 20 }, () =>
      waterOp(
        "npw-b",
        "2026-11-24",
        { volume_ml: 1, delta_ml: 1 },
        { ts: future },
      ),
    );
    let results: Awaited<ReturnType<typeof push>>;
    try {
      results = await push("npw-b", "dev-A", ops);
    } finally {
      spy.mockRestore();
    }
    expect(results.every((r) => r.status === "applied")).toBe(true);

    const applied = await testPool!.query<{ t: Date }>(
      `SELECT client_ts AS t FROM sync_op_log
        WHERE user_id = 'npw-b' AND table_name = 'nutrition_water_log'
          AND idempotency_key NOT LIKE 'srv:%'`,
    );
    const maxOp = Math.max(...applied.rows.map((r) => r.t.getTime()));
    const srv = (await pull("npw-b", "dev-B")).filter(
      (o) => o.table === "nutrition_water_log" && o.origin_device_id === null,
    );
    expect(srv).toHaveLength(1);
    // Без заголовка пристрою серверна корекція теж має дійти до читача.
    expect(await pull("npw-b", "")).toContainEqual(srv[0]);
    expect(Date.parse(srv[0]!.client_ts)).toBeGreaterThan(maxOp);
    const db = await testPool!.query<{ t: Date }>(
      `SELECT updated_at AS t FROM nutrition_water_log
        WHERE user_id = 'npw-b' AND date_key = '2026-11-24'`,
    );
    expect(db.rows[0]!.t.getTime()).toBe(Date.parse(srv[0]!.client_ts));
    expect(await waterMl("npw-b", "2026-11-24")).toBe(20);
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
    // Мітка «зараз» (піднятий серверний `updated_at` дельти - це момент її пушу,
    // тож set, зроблений ПІСЛЯ пушу, перемагає, а зроблений до нього - ні).
    let tSetNewer = "";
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
    await new Promise((r) => setTimeout(r, 15));
    tSetNewer = new Date().toISOString();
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
    const forA = (await pull("npw-b", "dev-A")).filter(
      (o) => o.table === "nutrition_water_log",
    );
    for (const o of forA) expect(o.row["delta_ml"]).toBeUndefined();
    expect(forA[forA.length - 1]!.row["volume_ml"]).toBe(500);
  });

  // Модель клієнта: застосувати pull-оп, лише якщо його мітка СТРОГО новіша за
  // локальний `updated_at` (`isStaleLocal` у `applyPullOp.ts`).
  interface Local {
    ml: number;
    ts: number;
  }
  const applyPulled = (local: Local, ops: PulledOp[]): Local => {
    let cur = local;
    for (const o of ops) {
      if (o.table !== "nutrition_water_log") continue;
      const ts = Date.parse(o.client_ts);
      if (cur.ts >= ts) continue;
      cur = { ml: Number(o.row["volume_ml"]), ts };
    }
    return cur;
  };
  const serverTs = async (userId: string, day: string): Promise<number> => {
    const r = await testPool!.query<{ t: Date }>(
      `SELECT updated_at AS t FROM nutrition_water_log WHERE user_id=$1 AND date_key=$2`,
      [userId, day],
    );
    return r.rows[0]!.t.getTime();
  };

  it("(а) дельта + явний set 0 в одному батчі: сервер, автор і інший пристрій сходяться на 0", async (ctx) => {
    if (!ready) return ctx.skip();
    const day = "2026-11-22";
    const t1 = new Date(Date.now() - 4000).toISOString();
    const t2 = new Date(Date.now() - 3000).toISOString();
    await push("npw-a", "dev-A", [
      waterOp("npw-a", day, { volume_ml: 250, delta_ml: 250 }, { ts: t1 }),
      waterOp("npw-a", day, { volume_ml: 0 }, { ts: t2 }),
    ]);
    expect(await waterMl("npw-a", day)).toBe(0);
    // A: власні оп-и локально (0 з міткою t2) + серверні оп-и з pull.
    const a = applyPulled(
      { ml: 0, ts: Date.parse(t2) },
      await pull("npw-a", "dev-A"),
    );
    const c = applyPulled({ ml: 0, ts: 0 }, await pull("npw-a", "dev-C"));
    expect(a.ml).toBe(0);
    expect(c.ml).toBe(0);
    // Одна мітка на сервері й у follow-up-і.
    const ops = (await pull("npw-a", "dev-C")).filter(
      (o) => o.table === "nutrition_water_log",
    );
    expect(Date.parse(ops[ops.length - 1]!.client_ts)).toBe(
      await serverTs("npw-a", day),
    );
    // Один follow-up на день, а не по одному на кожен оп батча.
    expect(ops.filter((o) => o.origin_device_id === null)).toHaveLength(1);
  });

  it("(б) явний set B з міткою ПІЗНІШОЮ за дельту A зберігається і розходиться всім", async (ctx) => {
    if (!ready) return ctx.skip();
    const day = "2026-11-21";
    const tDelta = new Date(Date.now() - 6000).toISOString();
    const tSetB = new Date(Date.now() - 3000).toISOString();
    await push("npw-a", "dev-A", [
      waterOp("npw-a", day, { volume_ml: 250, delta_ml: 250 }, { ts: tDelta }),
    ]);
    const [b] = await push("npw-a", "dev-B", [
      waterOp("npw-a", day, { volume_ml: 1000 }, { ts: tSetB }),
    ]);
    expect(b?.status).toBe("applied");
    expect(await waterMl("npw-a", day)).toBe(1000);
    const aState = applyPulled(
      { ml: 250, ts: Date.parse(tDelta) },
      await pull("npw-a", "dev-A"),
    );
    const bState = applyPulled(
      { ml: 1000, ts: Date.parse(tSetB) },
      await pull("npw-a", "dev-B"),
    );
    const cState = applyPulled({ ml: 0, ts: 0 }, await pull("npw-a", "dev-C"));
    expect([aState.ml, bState.ml, cState.ml]).toEqual([1000, 1000, 1000]);
  });

  it("set зі СПРАВДІ старішою міткою за дельту програє, B сходиться з рештою", async (ctx) => {
    if (!ready) return ctx.skip();
    const day = "2026-11-19";
    const tOld = new Date(Date.now() - 9000).toISOString();
    const tDelta = new Date(Date.now() - 6000).toISOString();
    await push("npw-a", "dev-A", [
      waterOp("npw-a", day, { volume_ml: 250, delta_ml: 250 }, { ts: tDelta }),
    ]);
    const [b] = await push("npw-a", "dev-B", [
      waterOp("npw-a", day, { volume_ml: 1000 }, { ts: tOld }),
    ]);
    expect(b).toMatchObject({ status: "rejected", reason: "lww_conflict" });
    const bState = applyPulled(
      { ml: 1000, ts: Date.parse(tOld) },
      await pull("npw-a", "dev-B"),
    );
    expect(bState.ml).toBe(250);
  });

  it("правка в НАСТУПНІЙ пачці після дельти (мітка раніше за серверний now першого коміту) зберігається", async (ctx) => {
    if (!ready) return ctx.skip();
    const day = "2026-11-18";
    // Дельта зроблена 300 мс тому, правка - через 50 мс після неї; пуш першої
    // пачки (серверний now) відбувається ПІСЛЯ мітки правки.
    const base = Date.now() - 300;
    const tDelta = new Date(base).toISOString();
    const tEdit = new Date(base + 50).toISOString();
    await push("npw-a", "dev-A", [
      waterOp("npw-a", day, { volume_ml: 250, delta_ml: 250 }, { ts: tDelta }),
    ]);
    const [edit] = await push("npw-a", "dev-A", [
      waterOp("npw-a", day, { volume_ml: 900 }, { ts: tEdit }),
    ]);
    expect(edit?.status).toBe("applied");
    expect(await waterMl("npw-a", day)).toBe(900);
    const c = applyPulled({ ml: 0, ts: 0 }, await pull("npw-a", "dev-C"));
    expect(c.ml).toBe(900);
  });

  it("дельта, старіша за вікно ретеншну, відкочується до set з volume_ml, а не відхиляється", async (ctx) => {
    if (!ready) return ctx.skip();
    const { env } = await import("../../env/env.js");
    const prev = env.SYNC_OP_LOG_APPLIED_RETENTION_DAYS;
    (
      env as { SYNC_OP_LOG_APPLIED_RETENTION_DAYS: number }
    ).SYNC_OP_LOG_APPLIED_RETENTION_DAYS = 1;
    try {
      const old = new Date(Date.now() - 3 * 24 * 3600 * 1000).toISOString();
      const [r] = await push("npw-a", "dev-A", [
        waterOp(
          "npw-a",
          "2026-11-20",
          { volume_ml: 300, delta_ml: 300 },
          { ts: old },
        ),
      ]);
      expect(r?.status).toBe("applied");
      expect(await waterMl("npw-a", "2026-11-20")).toBe(300);
      // повтор того ж оп-а не подвоює (абсолютне значення)
      await push("npw-a", "dev-A", [
        waterOp(
          "npw-a",
          "2026-11-20",
          { volume_ml: 300, delta_ml: 300 },
          { ts: old },
        ),
      ]);
      expect(await waterMl("npw-a", "2026-11-20")).toBe(300);
    } finally {
      (
        env as { SYNC_OP_LOG_APPLIED_RETENTION_DAYS: number }
      ).SYNC_OP_LOG_APPLIED_RETENTION_DAYS = prev;
    }
  });
});
