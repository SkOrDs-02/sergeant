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
const USERS = [
  "npp-a",
  "npp-b",
  "npp-c",
  "npp-d",
  "npp-e",
  "npp-f",
  "npp-g",
  "npp-h",
  "npp-i",
  "npp-j",
  "npp-k",
  "npp-l",
  "npp-m",
  "npp-n",
  "npp-o",
  "npp-p",
  "npp-rsv",
];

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

async function keyTsRow(userId: string): Promise<{
  keyTs: Record<string, number> | null;
  at: number | null;
  updated: number;
  pantry: string | null;
}> {
  const r = await testPool!.query<{
    prefs_key_ts: Record<string, number> | null;
    at: Date | null;
    t: Date;
    active_pantry_id: string | null;
  }>(
    `SELECT prefs_key_ts, prefs_key_ts_at AS at, updated_at AS t, active_pantry_id
       FROM nutrition_prefs WHERE user_id = $1`,
    [userId],
  );
  const row = r.rows[0]!;
  return {
    keyTs: row.prefs_key_ts,
    at: row.at ? row.at.getTime() : null,
    updated: row.t.getTime(),
    pantry: row.active_pantry_id,
  };
}

describe("nutrition_prefs: LWW по ключах патча (міграція 181)", () => {
  it("(6) 4а: старіший патч іншого ключа приймається, обидва ключі в БД, follow-up віддає обидва", async (ctx) => {
    if (!ready) return ctx.skip();
    const u = "npp-f";
    const t0 = iso(0);
    const tB = iso(2000);
    const tA = iso(400);
    await push(u, "dev-A", [prefsOp(u, { prefs_json: json(FULL) }, t0)]);
    await push(u, "dev-B", [
      patchOp(u, { kitchenEquipmentCustom: ["Тандир"] }, tB),
    ]);
    const [r] = await push(u, "dev-A", [
      patchOp(u, { dailyTargetKcal: 2100 }, tA),
    ]);
    expect(r?.status).toBe("applied");

    const db = await dbRow(u);
    expect(db?.prefs["dailyTargetKcal"]).toBe(2100);
    expect(db?.prefs["kitchenEquipmentCustom"]).toEqual(["Тандир"]);
    expect(db!.ts).toBeGreaterThanOrEqual(Date.parse(tB));

    for (const dev of ["dev-A", "dev-B"]) {
      const srv = srvOps(await prefsOps(u, dev));
      const last = srv.at(-1)!;
      expect(Date.parse(last.client_ts)).toBeGreaterThan(Date.parse(tB));
      expect(prefsOf(last)["dailyTargetKcal"]).toBe(2100);
      expect(prefsOf(last)["kitchenEquipmentCustom"]).toEqual(["Тандир"]);
    }
    // Інваріант: updated_at ≥ усі мітки, карта узгоджена.
    const k = await keyTsRow(u);
    expect(k.at).toBe(k.updated);
    expect(k.keyTs!["dailyTargetKcal"]).toBe(Date.parse(tA));
    expect(k.keyTs!["kitchenEquipmentCustom"]).toBe(Date.parse(tB));
    expect(Math.max(...Object.values(k.keyTs!))).toBeLessThanOrEqual(k.updated);
  });

  it("(7) той самий ключ, B новіший: lww_conflict, значення B, нового srv: немає", async (ctx) => {
    if (!ready) return ctx.skip();
    const u = "npp-g";
    await push(u, "dev-A", [prefsOp(u, { prefs_json: json(FULL) }, iso(0))]);
    await push(u, "dev-B", [
      patchOp(u, { recipePantryMode: "only" }, iso(2000)),
    ]);
    const before = srvOps(await prefsOps(u, "dev-C")).length;
    const [r] = await push(u, "dev-A", [
      patchOp(u, { recipePantryMode: "strict" }, iso(400)),
    ]);
    expect(r).toMatchObject({ status: "rejected", reason: "lww_conflict" });
    expect((await dbRow(u))?.prefs["recipePantryMode"]).toBe("only");
    expect(srvOps(await prefsOps(u, "dev-C"))).toHaveLength(before);
  });

  it("(8) змішаний патч: kcal від A, техніка від B", async (ctx) => {
    if (!ready) return ctx.skip();
    const u = "npp-h";
    await push(u, "dev-A", [prefsOp(u, { prefs_json: json(FULL) }, iso(0))]);
    await push(u, "dev-B", [
      patchOp(u, { kitchenEquipmentCustom: ["Тандир"] }, iso(2000)),
    ]);
    const [r] = await push(u, "dev-A", [
      patchOp(
        u,
        { dailyTargetKcal: 2100, kitchenEquipmentCustom: ["Мангал"] },
        iso(400),
      ),
    ]);
    expect(r?.status).toBe("applied");
    const db = await dbRow(u);
    expect(db?.prefs["dailyTargetKcal"]).toBe(2100);
    expect(db?.prefs["kitchenEquipmentCustom"]).toEqual(["Тандир"]);
  });

  it("(9) рядок до міграції (prefs_key_ts NULL): патч нижче updated_at відхилено, вище застосовано, решта матеріалізована", async (ctx) => {
    if (!ready) return ctx.skip();
    const u = "npp-i";
    await push(u, "dev-A", [prefsOp(u, { prefs_json: json(FULL) }, iso(0))]);
    await testPool!.query(
      `UPDATE nutrition_prefs
          SET prefs_key_ts = NULL, prefs_key_ts_at = NULL, updated_at = $2
        WHERE user_id = $1`,
      [u, new Date(BASE + 2000)],
    );
    const [lo] = await push(u, "dev-B", [
      patchOp(u, { recipePantryMode: "only" }, iso(400)),
    ]);
    expect(lo).toMatchObject({ status: "rejected", reason: "lww_conflict" });
    const [hi] = await push(u, "dev-B", [
      patchOp(u, { dailyTargetKcal: 1900 }, iso(3000)),
    ]);
    expect(hi?.status).toBe("applied");
    const k = await keyTsRow(u);
    expect(k.keyTs!["recipePantryMode"]).toBe(BASE + 2000);
    expect(k.keyTs!["kitchenEquipment"]).toBe(BASE + 2000);
    expect(k.keyTs!["dailyTargetKcal"]).toBe(BASE + 3000);
  });

  it("(10) повна заміна без ключа K, потім патч K старіший за неї: відхилено; повна заміна старіша за рядок: lww_conflict", async (ctx) => {
    if (!ready) return ctx.skip();
    const u = "npp-j";
    await push(u, "dev-A", [
      prefsOp(u, { prefs_json: json({ ...FULL, extra: 1 }) }, iso(0)),
    ]);
    await push(u, "dev-A", [prefsOp(u, { prefs_json: json(FULL) }, iso(5000))]);
    const [p] = await push(u, "dev-B", [patchOp(u, { extra: 2 }, iso(3000))]);
    expect(p).toMatchObject({ status: "rejected", reason: "lww_conflict" });
    expect((await dbRow(u))?.prefs).toEqual(FULL);
    const [f] = await push(u, "dev-B", [
      prefsOp(u, { prefs_json: json({ x: 1 }) }, iso(4000)),
    ]);
    expect(f).toMatchObject({ status: "rejected", reason: "lww_conflict" });
    expect((await dbRow(u))?.prefs).toEqual(FULL);
  });

  it("(11) запис старим кодом (prefs_key_ts_at != updated_at): старіший патч відхиляється", async (ctx) => {
    if (!ready) return ctx.skip();
    const u = "npp-k";
    await push(u, "dev-A", [prefsOp(u, { prefs_json: json(FULL) }, iso(0))]);
    // Старий код писав prefs_json/updated_at, карту не чіпав.
    await testPool!.query(
      `UPDATE nutrition_prefs
          SET prefs_json = prefs_json || '{"recipePantryMode":"only"}'::jsonb,
              updated_at = $2
        WHERE user_id = $1`,
      [u, new Date(BASE + 4000)],
    );
    const [r] = await push(u, "dev-B", [
      patchOp(u, { recipePantryMode: "strict" }, iso(2000)),
    ]);
    expect(r).toMatchObject({ status: "rejected", reason: "lww_conflict" });
    expect((await dbRow(u))?.prefs["recipePantryMode"]).toBe("only");
  });

  it("(12) рівна мітка ключа відхиляється", async (ctx) => {
    if (!ready) return ctx.skip();
    const u = "npp-l";
    await push(u, "dev-A", [prefsOp(u, { prefs_json: json(FULL) }, iso(0))]);
    await push(u, "dev-B", [
      patchOp(u, { recipePantryMode: "only" }, iso(2000)),
    ]);
    const [r] = await push(u, "dev-C", [
      patchOp(u, { recipePantryMode: "strict" }, iso(2000)),
    ]);
    expect(r).toMatchObject({ status: "rejected", reason: "lww_conflict" });
    expect((await dbRow(u))?.prefs["recipePantryMode"]).toBe("only");
  });

  it("(13) active_pantry_id має власну мітку", async (ctx) => {
    if (!ready) return ctx.skip();
    const u = "npp-m";
    await push(u, "dev-A", [prefsOp(u, { prefs_json: json(FULL) }, iso(0))]);
    const withPantry = (id: string, ts: string) => {
      const o = patchOp(u, { waterGoalMl: 2500 }, ts);
      (o["row"] as Record<string, unknown>)["active_pantry_id"] = id;
      return o;
    };
    await push(u, "dev-B", [withPantry("home", iso(2000))]);
    // Старіший патч: ключ нового waterGoalMl... той самий ключ відхилено,
    // pantry теж (мітка 2000 > 400): нічого не прийнято.
    const [lo] = await push(u, "dev-A", [withPantry("work", iso(400))]);
    expect(lo).toMatchObject({ status: "rejected", reason: "lww_conflict" });
    expect((await keyTsRow(u)).pantry).toBe("home");
    // Патч іншого ключа з pantry, новішим за мітку pantry: pantry приймається.
    const o2 = patchOp(u, { recipePantryMode: "only" }, iso(3000));
    (o2["row"] as Record<string, unknown>)["active_pantry_id"] = "cabin";
    const [hi] = await push(u, "dev-A", [o2]);
    expect(hi?.status).toBe("applied");
    expect((await keyTsRow(u)).pantry).toBe("cabin");
    // Патч без pantry-ключа в рядку не чіпає pantry навіть з новою міткою.
    await push(u, "dev-B", [patchOp(u, { waterGoalMl: 3000 }, iso(4000))]);
    expect((await keyTsRow(u)).pantry).toBe("cabin");
  });

  it("(13а) зарезервований ключ @active_pantry_id у патчі відкидається: pantry змінюється, ключа немає в prefs_json", async (ctx) => {
    if (!ready) return ctx.skip();
    const u = "npp-rsv";
    await push(u, "dev-A", [prefsOp(u, { prefs_json: json(FULL) }, iso(0))]);
    const o = patchOp(
      u,
      { "@active_pantry_id": "x", recipePantryMode: "only" },
      iso(3000),
    );
    (o["row"] as Record<string, unknown>)["active_pantry_id"] = "work";
    const [res] = await push(u, "dev-B", [o]);
    expect(res?.status).toBe("applied");
    expect((await keyTsRow(u)).pantry).toBe("work");
    const row = await dbRow(u);
    expect(row?.prefs).not.toHaveProperty("@active_pantry_id");
    expect(row?.prefs["recipePantryMode"]).toBe("only");
  });

  it("(14) pantry програв, а ключ патча виграв: журнал несе серверний active_pantry_id, пристрій C отримує «home»", async (ctx) => {
    if (!ready) return ctx.skip();
    const u = "npp-n";
    await push(u, "dev-A", [prefsOp(u, { prefs_json: json(FULL) }, iso(0))]);
    const withPantry = (
      fields: Record<string, unknown>,
      id: string,
      ts: string,
      key?: string,
    ) => {
      const o = patchOp(u, fields, ts, key);
      (o["row"] as Record<string, unknown>)["active_pantry_id"] = id;
      return o;
    };
    await push(u, "dev-B", [
      withPantry({ recipePantryMode: "only" }, "home", iso(2000)),
    ]);
    const [r] = await push(u, "dev-A", [
      withPantry({ dailyTargetKcal: 2100 }, "work", iso(400), "op-a-pantry"),
    ]);
    expect(r?.status).toBe("applied");
    expect((await keyTsRow(u)).pantry).toBe("home");
    expect((await dbRow(u))?.prefs["dailyTargetKcal"]).toBe(2100);

    // Рядок опа A у журналі: фактичний стан сервера, не «work».
    const logged = await testPool!.query<{ row: Record<string, unknown> }>(
      `SELECT row FROM sync_op_log WHERE user_id = $1 AND idempotency_key = 'op-a-pantry'`,
      [u],
    );
    expect(logged.rows[0]?.row["active_pantry_id"]).toBe("home");

    // Модель C (мітка 100, pantry ще нема): застосовує лише оп A, потім увесь pull.
    const pulled = await prefsOps(u, "dev-C");
    const opAOnly = pulled.filter(
      (o) =>
        o.origin_device_id === "dev-A" &&
        Date.parse(o.client_ts) === Date.parse(iso(400)),
    );
    expect(opAOnly).toHaveLength(1);
    let pantry: unknown = null;
    for (const o of opAOnly) {
      if (Date.parse(o.client_ts) > BASE + 100 && "active_pantry_id" in o.row) {
        pantry = o.row["active_pantry_id"];
      }
    }
    expect(pantry).toBe("home");
    let cPantry: unknown = null;
    let cTs = BASE + 100;
    for (const o of pulled) {
      const ts = Date.parse(o.client_ts);
      if (cTs >= ts) continue;
      cTs = ts;
      if ("active_pantry_id" in o.row) cPantry = o.row["active_pantry_id"];
    }
    expect(cPantry).toBe("home");
  });

  it("(15) патч @400 і повна заміна @600 одного PK в одному батчі: фінальний стан = повна заміна, карта 600, один follow-up", async (ctx) => {
    if (!ready) return ctx.skip();
    const u = "npp-o";
    await push(u, "dev-A", [
      prefsOp(u, { prefs_json: json(FULL) }, iso(-1000)),
    ]);
    const full = { recipePantryMode: "strict", extra: 1 };
    const results = await push(u, "dev-B", [
      patchOp(u, { dailyTargetKcal: 2100 }, iso(400)),
      prefsOp(u, { prefs_json: json(full) }, iso(600)),
    ]);
    expect(results.map((r) => r.status)).toEqual(["applied", "applied"]);
    expect((await dbRow(u))?.prefs).toEqual(full);
    const k = await keyTsRow(u);
    for (const key of ["recipePantryMode", "extra", "dailyTargetKcal"]) {
      expect(k.keyTs![key]).toBe(BASE + 600);
    }
    expect(k.at).toBe(k.updated);
    const srv = srvOps(await prefsOps(u, "dev-C"));
    expect(srv).toHaveLength(1);
    expect(Date.parse(srv[0]!.client_ts)).toBe(BASE + 601);
    expect(prefsOf(srv[0]!)).toEqual(full);
    expect(k.updated).toBe(BASE + 601);
  });

  it("(16) повна заміна @600, потім патч @400 одного PK в одному батчі: патч відхилено, follow-up немає, стан = повна заміна", async (ctx) => {
    if (!ready) return ctx.skip();
    const u = "npp-p";
    await push(u, "dev-A", [
      prefsOp(u, { prefs_json: json(FULL) }, iso(-1000)),
    ]);
    const full = { recipePantryMode: "strict", extra: 1 };
    const results = await push(u, "dev-B", [
      prefsOp(u, { prefs_json: json(full) }, iso(600)),
      // Ключ, що був у blob-і до повної заміни (ключ, якого не було ніде, сервер
      // трактує як -∞ і прийняв би).
      patchOp(u, { recipePantryMode: "prefer" }, iso(400)),
    ]);
    expect(results[0]?.status).toBe("applied");
    expect(results[1]).toMatchObject({
      status: "rejected",
      reason: "lww_conflict",
    });
    expect((await dbRow(u))?.prefs).toEqual(full);
    const k = await keyTsRow(u);
    expect(k.keyTs!["recipePantryMode"]).toBe(BASE + 600);
    expect(k.updated).toBe(BASE + 600);
    expect(srvOps(await prefsOps(u, "dev-C"))).toHaveLength(0);
  });
});
