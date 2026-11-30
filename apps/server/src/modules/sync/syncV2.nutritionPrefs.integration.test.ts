/**
 * Integration: злиття патча `nutrition_prefs` (`prefs_merge`) і follow-up для
 * автора патча через реальні `syncV2Push` / `syncV2Pull`.
 *
 * Дефект, який закриває follow-up: сервер зливає патч у наявний рядок, але автор
 * не отримував злитого стану (власний оп pull відсікає за origin, раніший оп
 * іншого пристрою клієнт пропускає як застарілий), тож згодом затирав чужі ключі.
 *
 * Запускається через `vitest.integration.config.ts`. Postgres - Testcontainers;
 * без Docker локально можна вказати вже мігровану базу:
 * `SYNC_TEST_DATABASE_URL=postgresql://… pnpm test:integration -- nutritionPrefs`
 * (тест чистить лише власні рядки й власних тест-юзерів `npp-*`).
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
const USERS = ["npp-a", "npp-b", "npp-c", "npp-d", "npp-e"];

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
      `[nutritionPrefs integration] Skipping: ${e instanceof Error ? e.message : String(e)}`,
    );
  }
}, TIMEOUT_MS);

afterAll(async () => {
  if (testPool) {
    if (process.env["SYNC_TEST_DATABASE_URL"]) {
      await testPool
        .query(`DELETE FROM "user" WHERE id LIKE 'npp-%'`)
        .catch(() => {});
    }
    await testPool.end().catch(() => {});
  }
  if (container) await container.stop().catch(() => {});
}, TIMEOUT_MS);

beforeEach(async () => {
  if (!ready) return;
  for (const u of USERS) {
    await ensureUser(u);
    await testPool!.query(`DELETE FROM sync_op_log WHERE user_id = $1`, [u]);
    await testPool!.query(`DELETE FROM nutrition_prefs WHERE user_id = $1`, [
      u,
    ]);
  }
});

const BASE = Date.now() - 60_000;
const iso = (offsetMs: number): string =>
  new Date(BASE + offsetMs).toISOString();

let seq = 0;
function prefsOp(
  userId: string,
  fields: Record<string, unknown>,
  ts: string,
  opts: { patch?: boolean; key?: string } = {},
): Record<string, unknown> {
  seq += 1;
  return {
    table: "nutrition_prefs",
    op: opts.patch ? "update" : "insert",
    row: {
      user_id: userId,
      ...(opts.patch ? { prefs_merge: true } : {}),
      ...fields,
    },
    client_ts: ts,
    idempotency_key: opts.key ?? `p-${userId}-${seq}`,
  };
}
const json = (v: unknown): string => JSON.stringify(v);

async function dbRow(
  userId: string,
): Promise<{ prefs: Record<string, unknown>; ts: number } | null> {
  const r = await testPool!.query<{
    prefs_json: Record<string, unknown>;
    t: Date;
  }>(
    `SELECT prefs_json, updated_at AS t FROM nutrition_prefs WHERE user_id = $1`,
    [userId],
  );
  const row = r.rows[0];
  return row ? { prefs: row.prefs_json, ts: row.t.getTime() } : null;
}
async function prefsOps(userId: string, device: string): Promise<PulledOp[]> {
  return (await pull(userId, device)).filter(
    (o) => o.table === "nutrition_prefs",
  );
}
const srvOps = (ops: PulledOp[]): PulledOp[] =>
  ops.filter((o) => o.origin_device_id === null);
const prefsOf = (o: PulledOp): Record<string, unknown> =>
  JSON.parse(o.row["prefs_json"] as string) as Record<string, unknown>;

// Модель клієнта: застосувати pull-оп (повна заміна prefs), лише якщо його мітка
// СТРОГО новіша за локальний `updated_at` (`isStaleLocal` у `applyPullOp.ts`).
interface Local {
  prefs: Record<string, unknown>;
  ts: number;
}
const applyPulled = (local: Local, ops: PulledOp[]): Local => {
  let cur = local;
  for (const o of ops) {
    if (o.table !== "nutrition_prefs") continue;
    const ts = Date.parse(o.client_ts);
    if (cur.ts >= ts) continue;
    cur = { prefs: prefsOf(o), ts };
  }
  return cur;
};

const FULL = {
  kitchenEquipment: ["stove", "airfryer"],
  kitchenEquipmentCustom: [] as string[],
  recipePantryMode: "prefer",
};
const patchOp = (
  u: string,
  fields: Record<string, unknown>,
  ts: string,
  key?: string,
) =>
  prefsOp(u, { prefs_json: json(fields) }, ts, {
    patch: true,
    ...(key ? { key } : {}),
  });

describe("nutrition_prefs: follow-up після злиття патча", () => {
  it("(1) автор патча отримує злитий стан: «Тандир» іншого пристрою не губиться, обидві моделі сходяться", async (ctx) => {
    if (!ready) return ctx.skip();
    const u = "npp-a";
    const t0 = iso(0);
    const t1 = iso(5000);
    const t2 = iso(10_000);
    await push(u, "dev-A", [prefsOp(u, { prefs_json: json(FULL) }, t0)]);
    await push(u, "dev-B", [
      patchOp(u, { kitchenEquipmentCustom: ["Тандир"] }, t1),
    ]);
    const [r] = await push(u, "dev-A", [
      patchOp(u, { recipePantryMode: "only" }, t2),
    ]);
    expect(r?.status).toBe("applied");

    const merged = {
      kitchenEquipment: ["stove", "airfryer"],
      kitchenEquipmentCustom: ["Тандир"],
      recipePantryMode: "only",
    };
    const db = await dbRow(u);
    expect(db?.prefs).toEqual(merged);

    // Pull автора: серверний оп (origin NULL) зі злитим повним рядком.
    const forA = await prefsOps(u, "dev-A");
    expect(forA.every((o) => o.origin_device_id !== "dev-A")).toBe(true);
    const lastSrv = srvOps(forA).at(-1)!;
    expect(lastSrv.op).toBe("insert");
    expect(lastSrv.row["user_id"]).toBe(u);
    expect(typeof lastSrv.row["prefs_json"]).toBe("string");
    expect(prefsOf(lastSrv)).toEqual(merged);
    expect(lastSrv.row).not.toHaveProperty("prefs_merge");
    // client_ts = t2 + 1 мс = серверний updated_at.
    expect(Date.parse(lastSrv.client_ts)).toBe(Date.parse(t2) + 1);
    expect(db?.ts).toBe(Date.parse(t2) + 1);

    // Модель A: локальна мітка t2, без «Тандир» (оп B пропущено як застарілий).
    const a = applyPulled(
      { prefs: { ...FULL, recipePantryMode: "only" }, ts: Date.parse(t2) },
      forA,
    );
    expect(a.prefs).toEqual(merged);
    expect(a.prefs["kitchenEquipmentCustom"]).toEqual(["Тандир"]);

    // Модель B: свій патч (мітка t1) + увесь журнал.
    const b = applyPulled(
      {
        prefs: { ...FULL, kitchenEquipmentCustom: ["Тандир"] },
        ts: Date.parse(t1),
      },
      await prefsOps(u, "dev-B"),
    );
    expect(b.prefs).toEqual(merged);
    expect(b.ts).toBe(a.ts);
  });

  it("(2) немає srv:-опа для патча без рядка, повної заміни і lww_conflict", async (ctx) => {
    if (!ready) return ctx.skip();
    const u = "npp-b";
    const [first] = await push(u, "dev-A", [
      patchOp(u, { recipePantryMode: "prefer" }, iso(0)),
    ]);
    expect(first?.status).toBe("applied");
    expect(srvOps(await prefsOps(u, "dev-B"))).toHaveLength(0);

    const [full] = await push(u, "dev-A", [
      prefsOp(u, { prefs_json: json(FULL) }, iso(5000)),
    ]);
    expect(full?.status).toBe("applied");
    expect(srvOps(await prefsOps(u, "dev-B"))).toHaveLength(0);

    const [stale] = await push(u, "dev-B", [
      patchOp(u, { recipePantryMode: "only" }, iso(2000)),
    ]);
    expect(stale).toMatchObject({ status: "rejected", reason: "lww_conflict" });
    expect(srvOps(await prefsOps(u, "dev-C"))).toHaveLength(0);
    expect((await dbRow(u))?.prefs).toEqual(FULL);
  });

  it("(3) повтор того самого idempotency_key не дає другого srv:-опа", async (ctx) => {
    if (!ready) return ctx.skip();
    const u = "npp-c";
    await push(u, "dev-A", [prefsOp(u, { prefs_json: json(FULL) }, iso(0))]);
    const patch = patchOp(
      u,
      { kitchenEquipmentCustom: ["Тандир"] },
      iso(5000),
      "same-patch",
    );
    await push(u, "dev-B", [patch]);
    await push(u, "dev-B", [patch]);
    await push(u, "dev-B", [patch, patch]);
    const keys = await testPool!.query<{ idempotency_key: string }>(
      `SELECT idempotency_key FROM sync_op_log
        WHERE user_id = $1 AND idempotency_key LIKE 'srv:%'`,
      [u],
    );
    expect(keys.rows.map((k) => k.idempotency_key)).toEqual(["srv:same-patch"]);
    expect(srvOps(await prefsOps(u, "dev-A"))).toHaveLength(1);
  });

  it("(4) два патчі одного PK в одному батчі дають один follow-up з міткою max+1", async (ctx) => {
    if (!ready) return ctx.skip();
    const u = "npp-d";
    const t1 = iso(5000);
    const t2 = iso(8000);
    await push(u, "dev-A", [prefsOp(u, { prefs_json: json(FULL) }, iso(0))]);
    await push(u, "dev-B", [
      patchOp(u, { kitchenEquipmentCustom: ["Тандир"] }, t1),
      patchOp(u, { recipePantryMode: "only" }, t2),
    ]);
    const srv = srvOps(await prefsOps(u, "dev-C"));
    expect(srv).toHaveLength(1);
    expect(Date.parse(srv[0]!.client_ts)).toBe(Date.parse(t2) + 1);
    expect(prefsOf(srv[0]!)).toEqual({
      kitchenEquipment: ["stove", "airfryer"],
      kitchenEquipmentCustom: ["Тандир"],
      recipePantryMode: "only",
    });
    expect((await dbRow(u))?.ts).toBe(Date.parse(t2) + 1);
  });

  it("(5) обрізані мітки пристрою, що поспішає (> now): follow-up вищий за мітку кожного опа, updated_at не падає", async (ctx) => {
    if (!ready) return ctx.skip();
    const u = "npp-e";
    await push(u, "dev-A", [prefsOp(u, { prefs_json: json(FULL) }, iso(0))]);
    // `Date.now()` заморожено на 5 с у майбутньому: `createClientTsClamp` тоді
    // видає `now, now+1, …`, і серверний `new Date()` у `finalizeFollowUps`
    // (реальний, раніший) нижчий за мітки опів - саме шлях пристрою, що поспішає.
    const frozen = Date.now() + 5000;
    const spy = vi.spyOn(Date, "now").mockReturnValue(frozen);
    const future = new Date(frozen + 60_000).toISOString();
    const ops = Array.from({ length: 20 }, (_, i) =>
      patchOp(u, { recipePantryMode: i % 2 ? "only" : "prefer" }, future),
    );
    let results: Awaited<ReturnType<typeof push>>;
    try {
      results = await push(u, "dev-B", ops);
    } finally {
      spy.mockRestore();
    }
    expect(results.every((r) => r.status === "applied")).toBe(true);

    const applied = await testPool!.query<{ t: Date }>(
      `SELECT client_ts AS t FROM sync_op_log
        WHERE user_id = $1 AND table_name = 'nutrition_prefs'
          AND idempotency_key NOT LIKE 'srv:%' AND origin_device_id = 'dev-B'`,
      [u],
    );
    const maxOp = Math.max(...applied.rows.map((r) => r.t.getTime()));
    const srv = srvOps(await prefsOps(u, "dev-A"));
    expect(srv).toHaveLength(1);
    expect(Date.parse(srv[0]!.client_ts)).toBeGreaterThan(maxOp);
    const db = await dbRow(u);
    expect(db?.ts).toBeGreaterThan(maxOp);
    expect(db?.ts).toBe(Date.parse(srv[0]!.client_ts));
  });

  it("ізоляція користувачів: follow-up не протікає в журнал чужого акаунта", async (ctx) => {
    if (!ready) return ctx.skip();
    const [x, y] = ["npp-c", "npp-e"] as const;
    await push(x, "dev-A", [prefsOp(x, { prefs_json: json(FULL) }, iso(0))]);
    await push(x, "dev-B", [
      patchOp(x, { recipePantryMode: "only" }, iso(5000)),
    ]);
    expect(srvOps(await prefsOps(x, "dev-A"))).toHaveLength(1);
    expect(await prefsOps(y, "dev-A")).toHaveLength(0);
    expect(await dbRow(y)).toBeNull();
    // Оп з чужим user_id відхиляється і не створює follow-up-а.
    const [bad] = await push(y, "dev-A", [
      patchOp(x, { recipePantryMode: "prefer" }, iso(9000)),
    ]);
    expect(bad).toMatchObject({
      status: "rejected",
      reason: "user_id_mismatch",
    });
    expect((await dbRow(x))?.prefs["recipePantryMode"]).toBe("only");
    expect(srvOps(await prefsOps(y, "dev-A"))).toHaveLength(0);
  });
});
