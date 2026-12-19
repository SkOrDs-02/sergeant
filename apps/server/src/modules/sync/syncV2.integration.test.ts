/**
 * Integration tests для `/api/v2/sync/*` (PR #021 — Stage 2 op-log sync).
 *
 * Запускаються через `vitest.integration.config.ts` (включається у
 * `pnpm test:integration`, не у дефолтному `pnpm test`). Реальний
 * Postgres у Testcontainers — `pgvector/pgvector:pg17` (бо інші
 * міграції залежать від `vector` extension; v2 на нього не покладається,
 * але міграція 025 застосовується перед нашою 027 у тому ж раннері).
 *
 * Тести викликають handler-и `syncV2Push` / `syncV2Pull` напряму, як
 * у `sync.test.ts`-у v1, обходячи Express (фейковий req/res). Це
 * швидше за supertest і дозволяє ефективно тестувати idempotency-
 * та LWW-семантику без full-stack-у.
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
import { emitServerSyncOps, lockUserSyncOpLog } from "./serverOpLog.js";

// `syncV2.js` імпортується ДИНАМІЧНО у beforeAll — після того, як
// DATABASE_URL вказує на Testcontainers. Статичний імпорт тут тягнув
// `../../db.js` (module-level pool, читає env при load) ДО beforeAll,
// тож handler-и ходили на дефолтний localhost:5432 і всі 56 тестів
// падали з ECONNREFUSED при першому реальному прогоні (audit 2026-06-11
// ws-04). Той самий патерн — session-protection.integration.test.ts.
let syncV2Push: typeof import("./syncV2.js").syncV2Push;
let syncV2Pull: typeof import("./syncV2.js").syncV2Pull;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.resolve(__dirname, "..", "..", "migrations");

const TIMEOUT_MS = 240_000;

let container: StartedTestContainer | undefined;
let testPool: pg.Pool | undefined;
let dockerAvailable = false;
let skipReason: string | null = null;

async function runMigrations(p: pg.Pool): Promise<void> {
  const files = await fs.readdir(MIGRATIONS_DIR);
  const sqlFiles = files
    .filter((f) => f.endsWith(".sql") && !f.endsWith(".down.sql"))
    .sort();
  for (const file of sqlFiles) {
    const sql = (
      await fs.readFile(path.join(MIGRATIONS_DIR, file), "utf8")
    ).trim();
    if (!sql) continue;
    await p.query(sql);
  }
}

async function ensureUser(userId: string): Promise<void> {
  if (!testPool) throw new Error("pool not initialized");
  await testPool.query(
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

interface TestReqInit {
  body?: unknown;
  query?: Record<string, unknown>;
  headers?: Record<string, string>;
  userId: string;
}

function makeReq({
  body,
  query,
  headers,
  userId,
}: TestReqInit): Request & { user: { id: string } } {
  return {
    body: body ?? {},
    query: query ?? {},
    headers: headers ?? {},
    user: { id: userId },
  } as unknown as Request & { user: { id: string } };
}

beforeAll(async () => {
  try {
    container = await new GenericContainer("pgvector/pgvector:pg17")
      .withEnvironment({
        POSTGRES_USER: "hub",
        POSTGRES_PASSWORD: "hub",
        POSTGRES_DB: "hub_test",
      })
      .withExposedPorts(5432)
      .withWaitStrategy(
        Wait.forLogMessage(/database system is ready to accept connections/, 2),
      )
      .start();

    const host = container.getHost();
    const port = container.getMappedPort(5432);
    const uri = `postgresql://hub:hub@${host}:${port}/hub_test`;

    // syncV2.ts читає `pool` через імпорт `../../db.js`, який будує
    // module-level pg.Pool з env при ПЕРШОМУ load. Тому DATABASE_URL
    // виставляється тут, а syncV2.js імпортується динамічно — тільки
    // після цього db.js побачить контейнерний URI.
    process.env["DATABASE_URL"] = uri;
    ({ syncV2Push, syncV2Pull } = await import("./syncV2.js"));

    testPool = new pg.Pool({ connectionString: uri, max: 5 });
    await runMigrations(testPool);
    dockerAvailable = true;
  } catch (e) {
    // In CI Docker MUST be available — a silent skip here would green-light
    // the job without executing a single sync-correctness test.
    if (process.env["CI"]) throw e;
    skipReason = e instanceof Error ? e.message : String(e);
    console.warn(
      `[syncV2 integration] Skipping: testcontainers unavailable — ${skipReason}`,
    );
  }
}, TIMEOUT_MS);

afterAll(async () => {
  if (testPool) await testPool.end().catch(() => {});
  if (container) await container.stop().catch(() => {});
}, TIMEOUT_MS);

beforeEach(async () => {
  if (!testPool || !dockerAvailable) return;
  // Чистимо тільки op-log + routine-таблиці; user-рядки cascade-нуть
  // через FK і дешевше було б truncate з CASCADE, але міграції вже
  // створили `user` row-и для попередніх suite-ів. Точкове вичищення
  // ізолює тести між собою.
  await testPool.query(
    `TRUNCATE sync_op_log, sync_audit_log,
              routine_entries, routine_streaks, routine_completion_events,
              fizruk_workout_sets, fizruk_workout_items, fizruk_workouts,
              fizruk_custom_exercises, fizruk_measurements,
              nutrition_pantry_events, nutrition_goal_periods,
              nutrition_pantry_items, nutrition_pantries,
              nutrition_meals, nutrition_prefs, nutrition_recipes,
              finyk_hidden_accounts, finyk_hidden_transactions,
              finyk_budgets, finyk_subscriptions, finyk_assets,
              finyk_debts, finyk_receivables, finyk_custom_categories,
              finyk_manual_expenses, finyk_tx_filters,
              finyk_tx_categories, finyk_tx_splits,
              finyk_mono_debt_links, finyk_networth_history,
              finyk_tx_notes, finyk_tx_tags, finyk_prefs
              RESTART IDENTITY CASCADE`,
  );
});

function isoNow(offsetMs = 0): string {
  return new Date(Date.now() + offsetMs).toISOString();
}

describe("syncV2Push / syncV2Pull integration", () => {
  it(
    "happy path — push 3 routine_entries, pull from another device returns all 3",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-happy");

      const ts = isoNow();
      const ops = [
        {
          table: "routine_entries",
          op: "insert" as const,
          row: {
            id: "11111111-1111-1111-1111-111111111111",
            user_id: "u-happy",
            name: "drink water",
            completed_at: ts,
          },
          client_ts: ts,
          idempotency_key: "happy-1",
        },
        {
          table: "routine_entries",
          op: "insert" as const,
          row: {
            id: "22222222-2222-2222-2222-222222222222",
            user_id: "u-happy",
            name: "stretch",
            completed_at: ts,
          },
          client_ts: ts,
          idempotency_key: "happy-2",
        },
        {
          table: "routine_entries",
          op: "insert" as const,
          row: {
            id: "33333333-3333-3333-3333-333333333333",
            user_id: "u-happy",
            name: "read",
            completed_at: ts,
          },
          client_ts: ts,
          idempotency_key: "happy-3",
        },
      ];

      const pushRes = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-happy",
          body: { ops },
          headers: { "x-origin-device-id": "device-A" },
        }),
        pushRes,
      );

      expect(pushRes.statusCode).toBe(200);
      const pushBody = pushRes.body as {
        accepted: number;
        last_op_id: number;
        results: Array<{ idempotency_key: string; status: string }>;
      };
      expect(pushBody.accepted).toBe(3);
      expect(pushBody.last_op_id).toBeGreaterThan(0);
      expect(typeof pushBody.last_op_id).toBe("number");
      expect(pushBody.results.map((r) => r.status)).toEqual([
        "applied",
        "applied",
        "applied",
      ]);

      // Pull from device B — повинні побачити всі 3 ops.
      const pullRes = makeRes();
      await syncV2Pull(
        makeReq({
          userId: "u-happy",
          query: { since: 0 },
          headers: { "x-origin-device-id": "device-B" },
        }),
        pullRes,
      );

      expect(pullRes.statusCode).toBe(200);
      const pullBody = pullRes.body as {
        ops: Array<{ id: number; table: string; row: { name: string } }>;
        next_cursor: number | null;
      };
      expect(pullBody.ops).toHaveLength(3);
      expect(pullBody.ops.map((o) => o.row.name)).toEqual([
        "drink water",
        "stretch",
        "read",
      ]);
      expect(typeof pullBody!.ops[0]!.id).toBe("number");
      expect(pullBody.next_cursor).toBeNull();

      // Пристрій А повинен сам себе виключати по `X-Origin-Device-Id`.
      const sameDeviceRes = makeRes();
      await syncV2Pull(
        makeReq({
          userId: "u-happy",
          query: { since: 0 },
          headers: { "x-origin-device-id": "device-A" },
        }),
        sameDeviceRes,
      );
      const sameBody = sameDeviceRes.body as { ops: unknown[] };
      expect(sameBody.ops).toHaveLength(0);
    },
    TIMEOUT_MS,
  );

  it(
    "idempotency — повторний push того ж idempotency_key не дублює row",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-idem");

      const ts = isoNow();
      const op = {
        table: "routine_entries",
        op: "insert" as const,
        row: {
          id: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
          user_id: "u-idem",
          name: "meditate",
          completed_at: ts,
        },
        client_ts: ts,
        idempotency_key: "idem-1",
      };

      const r1 = makeRes();
      await syncV2Push(makeReq({ userId: "u-idem", body: { ops: [op] } }), r1);
      const r1Body = r1.body as {
        accepted: number;
        results: Array<{ status: string }>;
      };
      expect(r1Body.accepted).toBe(1);
      expect(r1Body!.results[0]!.status).toBe("applied");

      // Повтор — той самий idempotency_key.
      const r2 = makeRes();
      await syncV2Push(makeReq({ userId: "u-idem", body: { ops: [op] } }), r2);
      const r2Body = r2.body as {
        accepted: number;
        results: Array<{ status: string }>;
      };
      // accepted=1 бо ми повертаємо кешований applied (а не "duplicate")
      // — для UI clients це коректно, бо first-write мав ефект.
      expect(r2Body.accepted).toBe(1);
      expect(r2Body!.results[0]!.status).toBe("applied");

      // Один рядок у `routine_entries`, один рядок у `sync_op_log`.
      const entryCount = await testPool.query<{ c: string }>(
        `SELECT COUNT(*)::text AS c FROM routine_entries WHERE user_id = $1`,
        ["u-idem"],
      );
      expect(Number(entryCount!.rows[0]!.c)).toBe(1);

      const logCount = await testPool.query<{ c: string }>(
        `SELECT COUNT(*)::text AS c FROM sync_op_log WHERE user_id = $1`,
        ["u-idem"],
      );
      expect(Number(logCount!.rows[0]!.c)).toBe(1);
    },
    TIMEOUT_MS,
  );

  it(
    "LWW — старший client_ts після свіжішого reject-нуто як lww_conflict",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-lww");

      const idA = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
      const newer = isoNow();
      const older = isoNow(-5_000);

      // 1) Свіжіша версія приходить першою.
      const r1 = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-lww",
          body: {
            ops: [
              {
                table: "routine_entries",
                op: "insert" as const,
                row: {
                  id: idA,
                  user_id: "u-lww",
                  name: "newer",
                  completed_at: newer,
                },
                client_ts: newer,
                idempotency_key: "lww-newer",
              },
            ],
          },
        }),
        r1,
      );
      expect((r1.body as { accepted: number }).accepted).toBe(1);

      // 2) Старіша версія тієї ж row — повинна бути reject-нута.
      const r2 = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-lww",
          body: {
            ops: [
              {
                table: "routine_entries",
                op: "update" as const,
                row: {
                  id: idA,
                  user_id: "u-lww",
                  name: "older",
                  completed_at: older,
                },
                client_ts: older,
                idempotency_key: "lww-older",
              },
            ],
          },
        }),
        r2,
      );
      const r2Body = r2.body as {
        accepted: number;
        results: Array<{ status: string; reason?: string }>;
      };
      expect(r2Body.accepted).toBe(0);
      expect(r2Body!.results[0]!.status).toBe("rejected");
      expect(r2Body!.results[0]!.reason).toBe("lww_conflict");

      // У БД — все ще "newer".
      const row = await testPool.query<{ name: string }>(
        `SELECT name FROM routine_entries WHERE id = $1`,
        [idA],
      );
      expect(row!.rows[0]!.name).toBe("newer");
    },
    TIMEOUT_MS,
  );

  it(
    "replay safety — pull-апплай-репуш дедуплікується по idempotency_key",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-replay");

      const ts = isoNow();
      const ops = [
        {
          table: "routine_entries",
          op: "insert" as const,
          row: {
            id: "cccccccc-cccc-cccc-cccc-cccccccccccc",
            user_id: "u-replay",
            name: "first",
            completed_at: ts,
          },
          client_ts: ts,
          idempotency_key: "replay-1",
        },
      ];

      // Спочатку — запис з пристрою А.
      const r1 = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-replay",
          body: { ops },
          headers: { "x-origin-device-id": "device-A" },
        }),
        r1,
      );
      expect((r1.body as { accepted: number }).accepted).toBe(1);

      // Pull з пристрою B.
      const pull = makeRes();
      await syncV2Pull(
        makeReq({
          userId: "u-replay",
          query: { since: 0 },
          headers: { "x-origin-device-id": "device-B" },
        }),
        pull,
      );
      const pullBody = pull.body as {
        ops: Array<{
          table: string;
          op: "insert" | "update" | "delete";
          row: Record<string, unknown>;
          client_ts: string;
        }>;
      };
      expect(pullBody.ops).toHaveLength(1);

      // Пристрій B апплаїть локально, потім по помилці пуш-репеат із
      // тим самим idempotency_key, який зберігся у локальному op-log-у.
      const replayOps = pullBody.ops.map((o) => ({
        table: o.table,
        op: o.op,
        row: o.row,
        client_ts: o.client_ts,
        idempotency_key: "replay-1",
      }));
      const r3 = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-replay",
          body: { ops: replayOps },
          headers: { "x-origin-device-id": "device-B" },
        }),
        r3,
      );
      const r3Body = r3.body as {
        accepted: number;
        results: Array<{ status: string }>;
      };
      // Повертаємо кешований applied — клієнту байдуже, що це "duplicate"
      // в semantic-смислі; перевіряємо що БД не отримала second insert.
      expect(r3Body!.results[0]!.status).toBe("applied");

      const count = await testPool.query<{ c: string }>(
        `SELECT COUNT(*)::text AS c FROM sync_op_log WHERE user_id = $1`,
        ["u-replay"],
      );
      expect(Number(count!.rows[0]!.c)).toBe(1);
    },
    TIMEOUT_MS,
  );

  it(
    "max ops — > 200 ops у push повертає 400 invalid",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-cap");

      const ts = isoNow();
      const tooMany = Array.from({ length: 201 }, (_, i) => ({
        table: "routine_entries",
        op: "insert" as const,
        row: { id: `00000000-0000-0000-0000-${String(i).padStart(12, "0")}` },
        client_ts: ts,
        idempotency_key: `cap-${i}`,
      }));

      // parseBody кидає ValidationError (status 400) — у production її
      // конвертує центральний errorHandler; при прямому виклику handler-а
      // асертимо саме rejection, а не res.statusCode.
      const res = makeRes();
      await expect(
        syncV2Push(makeReq({ userId: "u-cap", body: { ops: tooMany } }), res),
      ).rejects.toMatchObject({ status: 400 });
    },
    TIMEOUT_MS,
  );

  it(
    "table not in whitelist — rejected with table_not_allowed",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-wl");

      const ts = isoNow();
      const res = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-wl",
          body: {
            ops: [
              {
                table: "module_data",
                op: "insert" as const,
                row: { id: "x" },
                client_ts: ts,
                idempotency_key: "wl-1",
              },
            ],
          },
        }),
        res,
      );
      const body = res.body as {
        accepted: number;
        results: Array<{ status: string; reason?: string }>;
      };
      expect(body.accepted).toBe(0);
      expect(body!.results[0]!.status).toBe("rejected");
      expect(body!.results[0]!.reason).toBe("table_not_allowed");
    },
    TIMEOUT_MS,
  );

  it(
    "pull pagination — limit поверне next_cursor, наступний pull продовжить з нього",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-page");

      const ts = isoNow();
      const ops = Array.from({ length: 5 }, (_, i) => ({
        table: "routine_entries",
        op: "insert" as const,
        row: {
          id: `dddddddd-dddd-dddd-dddd-${String(i).padStart(12, "0")}`,
          user_id: "u-page",
          name: `entry-${i}`,
          completed_at: ts,
        },
        client_ts: ts,
        idempotency_key: `page-${i}`,
      }));
      const push = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-page",
          body: { ops },
          headers: { "x-origin-device-id": "device-A" },
        }),
        push,
      );
      expect((push.body as { accepted: number }).accepted).toBe(5);

      const page1 = makeRes();
      await syncV2Pull(
        makeReq({
          userId: "u-page",
          query: { since: 0, limit: 2 },
          headers: { "x-origin-device-id": "device-B" },
        }),
        page1,
      );
      const page1Body = page1.body as {
        ops: Array<{ id: number }>;
        next_cursor: number | null;
      };
      expect(page1Body.ops).toHaveLength(2);
      expect(page1Body.next_cursor).not.toBeNull();

      const page2 = makeRes();
      await syncV2Pull(
        makeReq({
          userId: "u-page",
          query: { since: page1Body.next_cursor!, limit: 2 },
          headers: { "x-origin-device-id": "device-B" },
        }),
        page2,
      );
      const page2Body = page2.body as {
        ops: Array<{ id: number }>;
        next_cursor: number | null;
      };
      expect(page2Body.ops).toHaveLength(2);
      expect(page2Body.next_cursor).not.toBeNull();

      const page3 = makeRes();
      await syncV2Pull(
        makeReq({
          userId: "u-page",
          query: { since: page2Body.next_cursor!, limit: 2 },
          headers: { "x-origin-device-id": "device-B" },
        }),
        page3,
      );
      const page3Body = page3.body as {
        ops: Array<{ id: number }>;
        next_cursor: number | null;
      };
      expect(page3Body.ops).toHaveLength(1);
      expect(page3Body.next_cursor).toBeNull();
    },
    TIMEOUT_MS,
  );

  it(
    "delete op — soft-deletes routine_entries row",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-del");

      const id = "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee";
      const t1 = isoNow(-1_000);
      const t2 = isoNow();

      const r1 = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-del",
          body: {
            ops: [
              {
                table: "routine_entries",
                op: "insert" as const,
                row: {
                  id,
                  user_id: "u-del",
                  name: "to-delete",
                  completed_at: t1,
                },
                client_ts: t1,
                idempotency_key: "del-1",
              },
            ],
          },
        }),
        r1,
      );
      expect((r1.body as { accepted: number }).accepted).toBe(1);

      const r2 = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-del",
          body: {
            ops: [
              {
                table: "routine_entries",
                op: "delete" as const,
                row: { id, user_id: "u-del" },
                client_ts: t2,
                idempotency_key: "del-2",
              },
            ],
          },
        }),
        r2,
      );
      expect((r2.body as { accepted: number }).accepted).toBe(1);

      const row = await testPool.query<{ deleted_at: Date | null }>(
        `SELECT deleted_at FROM routine_entries WHERE id = $1`,
        [id],
      );
      expect(row!.rows[0]!.deleted_at).not.toBeNull();
    },
    TIMEOUT_MS,
  );

  it(
    "routine_streaks upsert — agreggate-таблиця приймає insert/update",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-streak");

      const t1 = isoNow(-1_000);
      const t2 = isoNow();

      const r1 = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-streak",
          body: {
            ops: [
              {
                table: "routine_streaks",
                op: "insert" as const,
                row: {
                  user_id: "u-streak",
                  current_streak: 1,
                  longest_streak: 1,
                  last_completed_at: t1,
                },
                client_ts: t1,
                idempotency_key: "streak-1",
              },
            ],
          },
        }),
        r1,
      );
      expect((r1.body as { accepted: number }).accepted).toBe(1);

      const r2 = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-streak",
          body: {
            ops: [
              {
                table: "routine_streaks",
                op: "update" as const,
                row: {
                  user_id: "u-streak",
                  current_streak: 5,
                  longest_streak: 5,
                  last_completed_at: t2,
                },
                client_ts: t2,
                idempotency_key: "streak-2",
              },
            ],
          },
        }),
        r2,
      );
      expect((r2.body as { accepted: number }).accepted).toBe(1);

      const row = await testPool.query<{ current_streak: number }>(
        `SELECT current_streak FROM routine_streaks WHERE user_id = $1`,
        ["u-streak"],
      );
      expect(row!.rows[0]!.current_streak).toBe(5);
    },
    TIMEOUT_MS,
  );

  it(
    "clock skew — client_ts поза допуском (+2 год) дає retry / clock_skew без журналу",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-skew");

      const farFuture = isoNow(2 * 60 * 60 * 1000); // +2h
      const res = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-skew",
          body: {
            ops: [
              {
                table: "routine_entries",
                op: "insert" as const,
                row: {
                  id: "ffffffff-ffff-ffff-ffff-ffffffffffff",
                  user_id: "u-skew",
                  name: "future",
                },
                client_ts: farFuture,
                idempotency_key: "skew-1",
              },
            ],
          },
        }),
        res,
      );
      const body = res.body as {
        accepted: number;
        results: Array<{ status: string; reason?: string }>;
      };
      expect(body.accepted).toBe(0);
      expect(body!.results[0]!.status).toBe("retry");
      expect(body!.results[0]!.reason).toBe("clock_skew");
      // data-51: retry не пишеться в журнал, тож повтор після вирівнювання
      // годинника пройде apply, а не отримає кешовану відмову.
      const log = await testPool.query<{ c: string }>(
        `SELECT COUNT(*)::text AS c FROM sync_op_log WHERE user_id = $1`,
        ["u-skew"],
      );
      expect(Number(log.rows[0]!.c)).toBe(0);
    },
    TIMEOUT_MS,
  );

  it(
    "data-51: пристрій, що поспішає (у межах допуску), не замикає рядок проти пізнішої правки з правильного годинника",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-skew-lock");
      const id = "eeeeeeee-1111-4111-8111-eeeeeeeeeeee";

      const pushEntry = async (key: string, name: string, ts: string) => {
        const res = makeRes();
        await syncV2Push(
          makeReq({
            userId: "u-skew-lock",
            body: {
              ops: [
                {
                  table: "routine_entries",
                  op: "insert" as const,
                  row: { id, user_id: "u-skew-lock", name },
                  client_ts: ts,
                  idempotency_key: key,
                },
              ],
            },
          }),
          res,
        );
        return res.body as {
          results: Array<{ status: string; reason?: string }>;
        };
      };

      const before = Date.now();
      const fast = await pushEntry("skew-lock-fast", "fast", isoNow(90_000));
      expect(fast.results[0]!.status).toBe("applied");

      // updated_at обрізано до годинника сервера, а не +90 с пристрою; та
      // сама мітка в журналі (з неї пишуть рядок pull / SSE інших пристроїв).
      const stored = await testPool.query<{ updated_at: Date }>(
        `SELECT updated_at FROM routine_entries WHERE id = $1`,
        [id],
      );
      expect(stored.rows[0]!.updated_at.getTime()).toBeLessThanOrEqual(
        Date.now(),
      );
      expect(stored.rows[0]!.updated_at.getTime()).toBeGreaterThanOrEqual(
        before,
      );
      const logged = await testPool.query<{ client_ts: Date }>(
        `SELECT client_ts FROM sync_op_log WHERE user_id = $1`,
        ["u-skew-lock"],
      );
      expect(logged.rows[0]!.client_ts.getTime()).toBe(
        stored.rows[0]!.updated_at.getTime(),
      );

      // Правильний годинник, трохи пізніше. Доти: lww_conflict на 90 с.
      await new Promise((r) => setTimeout(r, 5));
      const honest = await pushEntry("skew-lock-honest", "honest", isoNow());
      expect(honest.results[0]!.status).toBe("applied");
      const row = await testPool.query<{ name: string }>(
        `SELECT name FROM routine_entries WHERE id = $1`,
        [id],
      );
      expect(row.rows[0]!.name).toBe("honest");
    },
    TIMEOUT_MS,
  );
});

// ---------------------------------------------------------------------
// W1-ROUTINE-APPEND, СТАДІЯ 1 — append-only журнал відміток.
//
// Тест ганяє ТУ САМУ форму op-а, яку клієнтський write-path кладе в
// `sync_op_outbox` (`appendCompletionEvent` у
// `apps/{web,mobile}/.../sqliteWriter/adapter.completionEvents.ts`):
// детермінований TEXT-`id`, `state`, сирі `occurred_at` / `tz_offset_min`
// / `day_anchor`. Тобто перевіряється весь шлях push → OP_LOG_TABLE_REGISTRY
// → apply → рядок у PG → pull на інший пристрій, а не «хендлер викликався».
//
// ЧЕСНЕ ОБМЕЖЕННЯ: реальний drain клієнтського outbox сюди не входить —
// він живе у web/mobile і в цьому лейні недосяжний. Якщо drain мовчить
// (відома знахідка по finyk: 4 операції висять у черзі), цей тест усе одно
// зелений, а події до сервера не доїдуть. Мультидевайсна збіжність журналу
// потребує окремої ЖИВОЇ перевірки, а не лише цього лейну.
// ---------------------------------------------------------------------
describe("syncV2Push: routine_completion_events (W1-ROUTINE-APPEND стадія 1)", () => {
  const EVENT_ID = "hab_x1|2026-07-20|2026-07-20T09:00:00.000Z|done|device-A";

  function clientShapedRow(
    overrides: Record<string, unknown> = {},
  ): Record<string, unknown> {
    return {
      id: EVENT_ID,
      user_id: "u-events",
      habit_id: "hab_x1",
      date_key: "2026-07-20",
      state: "done",
      occurred_at: "2026-07-20T09:00:00.000Z",
      tz_offset_min: 180,
      day_anchor: "device-local",
      source: "ui",
      device_id: "device-A",
      created_at: "2026-07-20T09:00:00.000Z",
      ...overrides,
    };
  }

  it(
    "insert проходить push → apply → PG-рядок → pull на іншому пристрої",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-events");

      const pushRes = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-events",
          body: {
            ops: [
              {
                table: "routine_completion_events",
                op: "insert" as const,
                row: clientShapedRow(),
                client_ts: isoNow(),
                idempotency_key: "evt-1",
              },
            ],
          },
          headers: { "x-origin-device-id": "device-A" },
        }),
        pushRes,
      );

      expect(pushRes.statusCode).toBe(200);
      expect(
        (pushRes.body as { results: Array<{ status: string }> }).results[0]!
          .status,
      ).toBe("applied");

      // Рядок реально лежить у PG з тим самим TEXT-id (не UUID!).
      const rows = await testPool.query(
        `SELECT id, habit_id, date_key, state, tz_offset_min, day_anchor,
                source, device_id
           FROM routine_completion_events WHERE user_id = $1`,
        ["u-events"],
      );
      expect(rows.rows).toHaveLength(1);
      expect(rows.rows[0]).toMatchObject({
        id: EVENT_ID,
        habit_id: "hab_x1",
        date_key: "2026-07-20",
        state: "done",
        tz_offset_min: 180,
        day_anchor: "device-local",
        source: "ui",
        device_id: "device-A",
      });

      // Інший пристрій бачить подію у pull.
      const pullRes = makeRes();
      await syncV2Pull(
        makeReq({
          userId: "u-events",
          query: { since: 0 },
          headers: { "x-origin-device-id": "device-B" },
        }),
        pullRes,
      );
      const pulled = (
        pullRes.body as {
          ops: Array<{ table: string; row: Record<string, unknown> }>;
        }
      ).ops;
      expect(pulled).toHaveLength(1);
      expect(pulled[0]!.table).toBe("routine_completion_events");
      expect(pulled[0]!.row["id"]).toBe(EVENT_ID);
    },
    TIMEOUT_MS,
  );

  it(
    "повторний push тієї самої події (новий idempotency_key) не дублює рядок",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-events");

      for (const key of ["evt-dup-1", "evt-dup-2"]) {
        const res = makeRes();
        await syncV2Push(
          makeReq({
            userId: "u-events",
            body: {
              ops: [
                {
                  table: "routine_completion_events",
                  op: "insert" as const,
                  row: clientShapedRow(),
                  client_ts: isoNow(),
                  idempotency_key: key,
                },
              ],
            },
            headers: { "x-origin-device-id": "device-A" },
          }),
          res,
        );
        expect(
          (res.body as { results: Array<{ status: string }> }).results[0]!
            .status,
        ).toBe("applied");
      }

      const count = await testPool.query(
        `SELECT COUNT(*)::int AS n FROM routine_completion_events
          WHERE user_id = $1`,
        ["u-events"],
      );
      expect(count.rows[0]!.n).toBe(1);
    },
    TIMEOUT_MS,
  );

  it(
    "update / delete відхиляються з append_only_violation і не міняють рядок",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-events");

      const seed = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-events",
          body: {
            ops: [
              {
                table: "routine_completion_events",
                op: "insert" as const,
                row: clientShapedRow(),
                client_ts: isoNow(),
                idempotency_key: "evt-seed",
              },
            ],
          },
          headers: { "x-origin-device-id": "device-A" },
        }),
        seed,
      );

      for (const [i, mutating] of (["update", "delete"] as const).entries()) {
        const res = makeRes();
        await syncV2Push(
          makeReq({
            userId: "u-events",
            body: {
              ops: [
                {
                  table: "routine_completion_events",
                  op: mutating,
                  row: clientShapedRow({ state: "undone" }),
                  client_ts: isoNow(1000 + i),
                  idempotency_key: `evt-mutate-${mutating}`,
                },
              ],
            },
            headers: { "x-origin-device-id": "device-A" },
          }),
          res,
        );
        const result = (
          res.body as {
            results: Array<{ status: string; reason?: string }>;
          }
        ).results[0]!;
        expect(result.status).toBe("rejected");
        expect(result.reason).toBe("append_only_violation");
      }

      const rows = await testPool.query(
        `SELECT state FROM routine_completion_events WHERE user_id = $1`,
        ["u-events"],
      );
      expect(rows.rows).toHaveLength(1);
      expect(rows.rows[0]!.state).toBe("done");
    },
    TIMEOUT_MS,
  );
});

// ---------------------------------------------------------------------
// nutrition_pantry_events — append-only ledger комори
// (W1-PANTRY-APPEND, СТАДІЯ 1).
//
// Що доводить цей лейн: новий op проходить увесь серверний шлях —
// push → registry → apply → рядок у PG → pull на іншому пристрої, з
// КЛІЄНТСЬКИМИ id-рядками (`home`, `home::0::молоко`), а не з
// синтетичними UUID-ами. Саме на UUID-ах маскується баг PK-типу, через
// який реальний push комори падає на 22P02.
//
// Тут же — кейс E-7: consume з телефону і replenish з десктопу в тому
// самому вікні. За старим шляхом (`applyNutritionPantryItems`, per-row
// LWW по `qty`) одна з операцій отримувала `lww_conflict` і гинула. Тут
// обидві мусять бути `applied`.
//
// ЧЕСНЕ ОБМЕЖЕННЯ (те саме, що в routine-лейні вище): реальний drain
// клієнтського outbox сюди НЕ входить — він живе у web/mobile. Відома
// знахідка по finyk (клієнт не шле жодного запиту, 4 операції висять у
// черзі) стосується СПІЛЬНОГО рушія, тож цей тест лишається зеленим
// навіть якщо на клієнті push мовчить. Отже: цей PR доводить, що СЕРВЕР
// готовий прийняти події; він НЕ доводить, що E-7 полагоджено для
// користувача. Це станеться лише коли (а) стадія 2 навчить клієнт
// емітити події і (б) drain outbox буде підтверджено живим.
// ---------------------------------------------------------------------
describe("syncV2Push: nutrition_pantry_events (W1-PANTRY-APPEND стадія 1)", () => {
  // Клієнтські id, а не UUID — саме вони ламають стару таблицю комори.
  const PANTRY_ID = "home";
  const ITEM_ID = "home::0::молоко";
  const EVENT_ID = `${ITEM_ID}|consume|2026-07-25T07:00:00.000Z`;

  function clientShapedRow(
    overrides: Record<string, unknown> = {},
  ): Record<string, unknown> {
    return {
      id: EVENT_ID,
      user_id: "u-pantry-events",
      pantry_id: PANTRY_ID,
      item_id: ITEM_ID,
      item_key: "молоко",
      kind: "consume",
      delta_qty: -250,
      abs_qty: null,
      unit: "г",
      source: "meal_log",
      meal_id: null,
      occurred_at: "2026-07-25T07:00:00.000Z",
      created_at: "2026-07-25T07:00:00.000Z",
      ...overrides,
    };
  }

  it(
    "insert проходить push → apply → PG-рядок → pull на іншому пристрої",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-pantry-events");

      const pushRes = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-pantry-events",
          body: {
            ops: [
              {
                table: "nutrition_pantry_events",
                op: "insert" as const,
                row: clientShapedRow(),
                client_ts: isoNow(),
                idempotency_key: "pantry-evt-1",
              },
            ],
          },
          headers: { "x-origin-device-id": "device-A" },
        }),
        pushRes,
      );

      expect(pushRes.statusCode).toBe(200);
      expect(
        (pushRes.body as { results: Array<{ status: string }> }).results[0]!
          .status,
      ).toBe("applied");

      // Рядок лежить у PG з клієнтськими TEXT-id (не UUID!).
      const rows = await testPool.query(
        `SELECT id, pantry_id, item_id, item_key, kind, delta_qty, abs_qty,
                unit, source, deleted_at
           FROM nutrition_pantry_events WHERE user_id = $1`,
        ["u-pantry-events"],
      );
      expect(rows.rows).toHaveLength(1);
      expect(rows.rows[0]).toMatchObject({
        id: EVENT_ID,
        pantry_id: PANTRY_ID,
        item_id: ITEM_ID,
        item_key: "молоко",
        kind: "consume",
        delta_qty: -250,
        abs_qty: null,
        unit: "г",
        source: "meal_log",
        deleted_at: null,
      });

      // Інший пристрій бачить подію у pull.
      const pullRes = makeRes();
      await syncV2Pull(
        makeReq({
          userId: "u-pantry-events",
          query: { since: 0 },
          headers: { "x-origin-device-id": "device-B" },
        }),
        pullRes,
      );
      const pulled = (
        pullRes.body as {
          ops: Array<{ table: string; row: Record<string, unknown> }>;
        }
      ).ops;
      expect(pulled).toHaveLength(1);
      expect(pulled[0]!.table).toBe("nutrition_pantry_events");
      expect(pulled[0]!.row["id"]).toBe(EVENT_ID);
    },
    TIMEOUT_MS,
  );

  it(
    "E-7: consume з телефону і replenish з десктопу — обидві applied, без lww_conflict",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-pantry-events");

      const devices = [
        {
          device: "device-phone",
          row: clientShapedRow({
            id: `${ITEM_ID}|consume|phone`,
            kind: "consume",
            delta_qty: -250,
            source: "meal_log",
          }),
        },
        {
          device: "device-desktop",
          row: clientShapedRow({
            id: `${ITEM_ID}|replenish|desktop`,
            kind: "replenish",
            delta_qty: 1000,
            source: "parse_pantry",
          }),
        },
      ];

      for (const [i, { device, row }] of devices.entries()) {
        const res = makeRes();
        await syncV2Push(
          makeReq({
            userId: "u-pantry-events",
            body: {
              ops: [
                {
                  table: "nutrition_pantry_events",
                  op: "insert" as const,
                  // Той самий client_ts на обох пристроях — на старому
                  // LWW-шляху це і був сценарій втрати операції.
                  row,
                  client_ts: isoNow(i),
                  idempotency_key: `pantry-e7-${device}`,
                },
              ],
            },
            headers: { "x-origin-device-id": device },
          }),
          res,
        );
        const result = (
          res.body as { results: Array<{ status: string; reason?: string }> }
        ).results[0]!;
        expect(result.status).toBe("applied");
        expect(result.reason).toBeUndefined();
      }

      // Обидві події живі; згортка (derivePantryQty) дала б -250 + 1000.
      const rows = await testPool.query<{ kind: string; delta_qty: number }>(
        `SELECT kind, delta_qty FROM nutrition_pantry_events
          WHERE user_id = $1 AND deleted_at IS NULL
          ORDER BY delta_qty`,
        ["u-pantry-events"],
      );
      expect(rows.rows.map((r) => r.kind)).toEqual(["consume", "replenish"]);
      const sum = rows.rows.reduce((acc, r) => acc + Number(r.delta_qty), 0);
      expect(sum).toBe(750);
    },
    TIMEOUT_MS,
  );

  it(
    "повторний push тієї самої події (новий idempotency_key) не дублює списання",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-pantry-events");

      for (const key of ["pantry-dup-1", "pantry-dup-2"]) {
        const res = makeRes();
        await syncV2Push(
          makeReq({
            userId: "u-pantry-events",
            body: {
              ops: [
                {
                  table: "nutrition_pantry_events",
                  op: "insert" as const,
                  row: clientShapedRow(),
                  client_ts: isoNow(),
                  idempotency_key: key,
                },
              ],
            },
            headers: { "x-origin-device-id": "device-A" },
          }),
          res,
        );
        expect(
          (res.body as { results: Array<{ status: string }> }).results[0]!
            .status,
        ).toBe("applied");
      }

      const count = await testPool.query<{ n: number }>(
        `SELECT COUNT(*)::int AS n FROM nutrition_pantry_events
          WHERE user_id = $1`,
        ["u-pantry-events"],
      );
      expect(count.rows[0]!.n).toBe(1);
    },
    TIMEOUT_MS,
  );

  it(
    "update відхиляється; delete лише ретрагує (тіло події не переписується)",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-pantry-events");

      const seed = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-pantry-events",
          body: {
            ops: [
              {
                table: "nutrition_pantry_events",
                op: "insert" as const,
                row: clientShapedRow(),
                client_ts: isoNow(),
                idempotency_key: "pantry-seed",
              },
            ],
          },
          headers: { "x-origin-device-id": "device-A" },
        }),
        seed,
      );

      // update — переписування історії, заборонено.
      const updateRes = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-pantry-events",
          body: {
            ops: [
              {
                table: "nutrition_pantry_events",
                op: "update" as const,
                row: clientShapedRow({ delta_qty: -999 }),
                client_ts: isoNow(1000),
                idempotency_key: "pantry-update",
              },
            ],
          },
          headers: { "x-origin-device-id": "device-A" },
        }),
        updateRes,
      );
      const updateResult = (
        updateRes.body as {
          results: Array<{ status: string; reason?: string }>;
        }
      ).results[0]!;
      expect(updateResult.status).toBe("rejected");
      expect(updateResult.reason).toBe("append_only_violation");

      // delete — ретракція: рядок лишається, змінюється лише deleted_at.
      const deleteRes = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-pantry-events",
          body: {
            ops: [
              {
                table: "nutrition_pantry_events",
                op: "delete" as const,
                row: clientShapedRow(),
                client_ts: isoNow(2000),
                idempotency_key: "pantry-retract",
              },
            ],
          },
          headers: { "x-origin-device-id": "device-A" },
        }),
        deleteRes,
      );
      expect(
        (deleteRes.body as { results: Array<{ status: string }> }).results[0]!
          .status,
      ).toBe("applied");

      const rows = await testPool.query<{
        delta_qty: number;
        deleted_at: Date | null;
      }>(
        `SELECT delta_qty, deleted_at FROM nutrition_pantry_events
          WHERE user_id = $1`,
        ["u-pantry-events"],
      );
      expect(rows.rows).toHaveLength(1);
      // Тіло НЕ переписане `update`-ом, і рядок НЕ видалений `delete`-ом.
      expect(Number(rows.rows[0]!.delta_qty)).toBe(-250);
      expect(rows.rows[0]!.deleted_at).not.toBeNull();
    },
    TIMEOUT_MS,
  );

  it(
    "подія без delta_qty і без abs_qty у журнал не потрапляє",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-pantry-events");

      const res = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-pantry-events",
          body: {
            ops: [
              {
                table: "nutrition_pantry_events",
                op: "insert" as const,
                row: clientShapedRow({
                  id: `${ITEM_ID}|broken`,
                  delta_qty: null,
                  abs_qty: null,
                }),
                client_ts: isoNow(),
                idempotency_key: "pantry-broken",
              },
            ],
          },
          headers: { "x-origin-device-id": "device-A" },
        }),
        res,
      );

      const result = (
        res.body as { results: Array<{ status: string; reason?: string }> }
      ).results[0]!;
      expect(result.status).toBe("rejected");
      expect(result.reason).toBe("missing_delta_or_abs");

      const count = await testPool.query<{ n: number }>(
        `SELECT COUNT(*)::int AS n FROM nutrition_pantry_events
          WHERE user_id = $1`,
        ["u-pantry-events"],
      );
      expect(count.rows[0]!.n).toBe(0);
    },
    TIMEOUT_MS,
  );
});

// ---------------------------------------------------------------------
// Fizruk apply-функції — Stage 4 PR #029.
//
// Покриваємо найважливіші інваріанти:
//   1. Per-row UPSERT для `fizruk_workouts` працює (insert → update).
//   2. LWW guard на `fizruk_workouts` — старіший client_ts відкидається.
//   3. Soft-delete (op="delete") пише `deleted_at` замість DELETE row-у.
//   4. FK-звʼязок `fizruk_workout_items.workout_id` коректно застосовує
//      child після parent (один батч, один push).
//   5. `applyFizrukMeasurements` — валідує `measured_at` як required.
//
// Решту 5-х apply-фн (sets / custom_exercises) покриває та сама
// shape — UUID PK, user-ownership, LWW, soft-delete — тому окремі
// e2e не потрібні: при регресії `fizruk_workouts` тести впадуть першими.
// ---------------------------------------------------------------------
describe("syncV2Push: fizruk apply-функції (PR #029)", () => {
  it(
    "fizruk_workouts: insert → update (новіший client_ts перезаписує)",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-fz-w");

      const workoutId = "00000000-0000-4000-8000-000000000001";
      const t1 = isoNow(-2_000);
      const t2 = isoNow();

      const r1 = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-fz-w",
          body: {
            ops: [
              {
                table: "fizruk_workouts",
                op: "insert" as const,
                row: {
                  id: workoutId,
                  user_id: "u-fz-w",
                  started_at: t1,
                  ended_at: null,
                  note: "leg day",
                  groups_json: [],
                },
                client_ts: t1,
                idempotency_key: "fz-w-insert",
              },
            ],
          },
        }),
        r1,
      );
      expect((r1.body as { accepted: number }).accepted).toBe(1);

      const r2 = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-fz-w",
          body: {
            ops: [
              {
                table: "fizruk_workouts",
                op: "update" as const,
                row: {
                  id: workoutId,
                  user_id: "u-fz-w",
                  started_at: t1,
                  ended_at: t2,
                  note: "leg day — done",
                  groups_json: [],
                },
                client_ts: t2,
                idempotency_key: "fz-w-update",
              },
            ],
          },
        }),
        r2,
      );
      expect((r2.body as { accepted: number }).accepted).toBe(1);

      const row = await testPool.query<{
        note: string;
        ended_at: Date | null;
      }>(`SELECT note, ended_at FROM fizruk_workouts WHERE id = $1`, [
        workoutId,
      ]);
      expect(row.rows).toHaveLength(1);
      expect(row!.rows[0]!.note).toBe("leg day — done");
      expect(row!.rows[0]!.ended_at).not.toBeNull();
    },
    TIMEOUT_MS,
  );

  it(
    "fizruk_workouts: старіший client_ts після свіжішого reject-нуто (LWW)",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-fz-lww");

      const workoutId = "00000000-0000-4000-8000-000000000002";
      const newer = isoNow();
      const older = isoNow(-5_000);

      const r1 = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-fz-lww",
          body: {
            ops: [
              {
                table: "fizruk_workouts",
                op: "insert" as const,
                row: {
                  id: workoutId,
                  user_id: "u-fz-lww",
                  started_at: newer,
                  note: "newer",
                },
                client_ts: newer,
                idempotency_key: "fz-lww-newer",
              },
            ],
          },
        }),
        r1,
      );
      expect((r1.body as { accepted: number }).accepted).toBe(1);

      const r2 = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-fz-lww",
          body: {
            ops: [
              {
                table: "fizruk_workouts",
                op: "update" as const,
                row: {
                  id: workoutId,
                  user_id: "u-fz-lww",
                  started_at: older,
                  note: "older",
                },
                client_ts: older,
                idempotency_key: "fz-lww-older",
              },
            ],
          },
        }),
        r2,
      );
      const r2Body = r2.body as {
        accepted: number;
        results: Array<{ status: string; reason?: string }>;
      };
      expect(r2Body.accepted).toBe(0);
      expect(r2Body!.results[0]!.status).toBe("rejected");
      expect(r2Body!.results[0]!.reason).toBe("lww_conflict");

      const row = await testPool.query<{ note: string }>(
        `SELECT note FROM fizruk_workouts WHERE id = $1`,
        [workoutId],
      );
      expect(row!.rows[0]!.note).toBe("newer");
    },
    TIMEOUT_MS,
  );

  it(
    "fizruk_workouts: op='delete' — soft-delete, рядок лишається з deleted_at",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-fz-del");

      const workoutId = "00000000-0000-4000-8000-000000000003";
      const t1 = isoNow(-2_000);
      const t2 = isoNow();

      const r1 = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-fz-del",
          body: {
            ops: [
              {
                table: "fizruk_workouts",
                op: "insert" as const,
                row: {
                  id: workoutId,
                  user_id: "u-fz-del",
                  started_at: t1,
                },
                client_ts: t1,
                idempotency_key: "fz-del-insert",
              },
            ],
          },
        }),
        r1,
      );
      expect((r1.body as { accepted: number }).accepted).toBe(1);

      const r2 = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-fz-del",
          body: {
            ops: [
              {
                table: "fizruk_workouts",
                op: "delete" as const,
                row: { id: workoutId, user_id: "u-fz-del" },
                client_ts: t2,
                idempotency_key: "fz-del-delete",
              },
            ],
          },
        }),
        r2,
      );
      expect((r2.body as { accepted: number }).accepted).toBe(1);

      const row = await testPool.query<{ deleted_at: Date | null }>(
        `SELECT deleted_at FROM fizruk_workouts WHERE id = $1`,
        [workoutId],
      );
      expect(row.rows).toHaveLength(1);
      expect(row!.rows[0]!.deleted_at).not.toBeNull();
    },
    TIMEOUT_MS,
  );

  it(
    "fizruk_workout_items: parent-then-child в одному батчі застосовуються коректно",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-fz-fk");

      const workoutId = "00000000-0000-4000-8000-000000000010";
      const itemId = "00000000-0000-4000-8000-000000000011";
      const ts = isoNow();

      const res = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-fz-fk",
          body: {
            ops: [
              {
                table: "fizruk_workouts",
                op: "insert" as const,
                row: {
                  id: workoutId,
                  user_id: "u-fz-fk",
                  started_at: ts,
                },
                client_ts: ts,
                idempotency_key: "fz-fk-w",
              },
              {
                table: "fizruk_workout_items",
                op: "insert" as const,
                row: {
                  id: itemId,
                  workout_id: workoutId,
                  user_id: "u-fz-fk",
                  exercise_id: "ex-1",
                  name_uk: "Присідання",
                  primary_group: "legs",
                  type: "strength",
                  sort_order: 0,
                },
                client_ts: ts,
                idempotency_key: "fz-fk-i",
              },
            ],
          },
        }),
        res,
      );
      expect((res.body as { accepted: number }).accepted).toBe(2);

      const row = await testPool.query<{ workout_id: string }>(
        `SELECT workout_id FROM fizruk_workout_items WHERE id = $1`,
        [itemId],
      );
      expect(row!.rows[0]!.workout_id).toBe(workoutId);
    },
    TIMEOUT_MS,
  );

  it(
    "fizruk_measurements: insert з measured_at працює коректно",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-fz-m-ok");

      const id = "00000000-0000-4000-8000-000000000021";
      const ts = isoNow();

      const res = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-fz-m-ok",
          body: {
            ops: [
              {
                table: "fizruk_measurements",
                op: "insert" as const,
                row: {
                  id,
                  user_id: "u-fz-m-ok",
                  measured_at: ts,
                  weight_kg: 80,
                },
                client_ts: ts,
                idempotency_key: "fz-m-ok",
              },
            ],
          },
        }),
        res,
      );
      expect((res.body as { accepted: number }).accepted).toBe(1);
    },
    TIMEOUT_MS,
  );

  it(
    "fizruk_measurements: insert без measured_at reject-ається з invalid_measured_at",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-fz-m");

      const id = "00000000-0000-4000-8000-000000000020";
      const ts = isoNow();

      const res = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-fz-m",
          body: {
            ops: [
              {
                table: "fizruk_measurements",
                op: "insert" as const,
                row: {
                  id,
                  user_id: "u-fz-m",
                  weight_kg: 80,
                },
                client_ts: ts,
                idempotency_key: "fz-m-bad",
              },
            ],
          },
        }),
        res,
      );
      const body = res.body as {
        accepted: number;
        results: Array<{ status: string; reason?: string }>;
      };
      expect(body.accepted).toBe(0);
      expect(body!.results[0]!.reason).toBe("invalid_measured_at");
    },
    TIMEOUT_MS,
  );
});

// ---------------------------------------------------------------------
// Nutrition apply-функції — Stage 4 PR #031.
//
// Покриваємо:
//   1. nutrition_meals: insert → update, LWW reject, soft-delete.
//   2. nutrition_pantries: insert → update.
//   3. nutrition_pantry_items: parent-then-child в одному батчі.
//   4. nutrition_prefs: singleton upsert, delete rejected.
//   5. nutrition_recipes: insert → soft-delete.
// ---------------------------------------------------------------------
describe("syncV2Push: nutrition apply-функції (PR #031)", () => {
  it(
    "nutrition_meals: insert → update (новіший client_ts перезаписує)",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-nm");

      const mealId = "10000000-0000-4000-8000-000000000001";
      const t1 = isoNow(-2_000);
      const t2 = isoNow();

      const r1 = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-nm",
          body: {
            ops: [
              {
                table: "nutrition_meals",
                op: "insert" as const,
                row: {
                  id: mealId,
                  user_id: "u-nm",
                  eaten_at: t1,
                  meal_type: "lunch",
                  name: "borshch",
                  kcal: 350,
                  protein_g: 12.5,
                },
                client_ts: t1,
                idempotency_key: "nm-insert",
              },
            ],
          },
        }),
        r1,
      );
      expect((r1.body as { accepted: number }).accepted).toBe(1);

      const r2 = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-nm",
          body: {
            ops: [
              {
                table: "nutrition_meals",
                op: "update" as const,
                row: {
                  id: mealId,
                  user_id: "u-nm",
                  eaten_at: t1,
                  meal_type: "lunch",
                  name: "borshch — updated",
                  kcal: 400,
                  protein_g: 15,
                },
                client_ts: t2,
                idempotency_key: "nm-update",
              },
            ],
          },
        }),
        r2,
      );
      expect((r2.body as { accepted: number }).accepted).toBe(1);

      const row = await testPool.query<{ name: string; kcal: number }>(
        `SELECT name, kcal FROM nutrition_meals WHERE id = $1`,
        [mealId],
      );
      expect(row!.rows[0]!.name).toBe("borshch — updated");
      expect(row!.rows[0]!.kcal).toBe(400);
    },
    TIMEOUT_MS,
  );

  it(
    "nutrition_meals: старіший client_ts reject-нуто (LWW)",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-nm-lww");

      const mealId = "10000000-0000-4000-8000-000000000002";
      const newer = isoNow();
      const older = isoNow(-5_000);

      const r1 = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-nm-lww",
          body: {
            ops: [
              {
                table: "nutrition_meals",
                op: "insert" as const,
                row: {
                  id: mealId,
                  user_id: "u-nm-lww",
                  eaten_at: newer,
                  name: "newer",
                },
                client_ts: newer,
                idempotency_key: "nm-lww-newer",
              },
            ],
          },
        }),
        r1,
      );
      expect((r1.body as { accepted: number }).accepted).toBe(1);

      const r2 = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-nm-lww",
          body: {
            ops: [
              {
                table: "nutrition_meals",
                op: "update" as const,
                row: {
                  id: mealId,
                  user_id: "u-nm-lww",
                  eaten_at: older,
                  name: "older",
                },
                client_ts: older,
                idempotency_key: "nm-lww-older",
              },
            ],
          },
        }),
        r2,
      );
      const r2Body = r2.body as {
        accepted: number;
        results: Array<{ status: string; reason?: string }>;
      };
      expect(r2Body.accepted).toBe(0);
      expect(r2Body!.results[0]!.reason).toBe("lww_conflict");
    },
    TIMEOUT_MS,
  );

  it(
    "nutrition_meals: op='delete' — soft-delete",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-nm-del");

      const mealId = "10000000-0000-4000-8000-000000000003";
      const t1 = isoNow(-2_000);
      const t2 = isoNow();

      const r1 = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-nm-del",
          body: {
            ops: [
              {
                table: "nutrition_meals",
                op: "insert" as const,
                row: {
                  id: mealId,
                  user_id: "u-nm-del",
                  eaten_at: t1,
                  name: "to-delete",
                },
                client_ts: t1,
                idempotency_key: "nm-del-insert",
              },
            ],
          },
        }),
        r1,
      );
      expect((r1.body as { accepted: number }).accepted).toBe(1);

      const r2 = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-nm-del",
          body: {
            ops: [
              {
                table: "nutrition_meals",
                op: "delete" as const,
                row: { id: mealId, user_id: "u-nm-del" },
                client_ts: t2,
                idempotency_key: "nm-del-delete",
              },
            ],
          },
        }),
        r2,
      );
      expect((r2.body as { accepted: number }).accepted).toBe(1);

      const row = await testPool.query<{ deleted_at: Date | null }>(
        `SELECT deleted_at FROM nutrition_meals WHERE id = $1`,
        [mealId],
      );
      expect(row!.rows[0]!.deleted_at).not.toBeNull();
    },
    TIMEOUT_MS,
  );

  it(
    "nutrition_meals: insert без eaten_at reject-ається",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-nm-bad");

      const res = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-nm-bad",
          body: {
            ops: [
              {
                table: "nutrition_meals",
                op: "insert" as const,
                row: {
                  id: "10000000-0000-4000-8000-000000000004",
                  user_id: "u-nm-bad",
                  name: "no-eaten-at",
                },
                client_ts: isoNow(),
                idempotency_key: "nm-bad-1",
              },
            ],
          },
        }),
        res,
      );
      const body = res.body as {
        accepted: number;
        results: Array<{ status: string; reason?: string }>;
      };
      expect(body.accepted).toBe(0);
      expect(body!.results[0]!.reason).toBe("invalid_eaten_at");
    },
    TIMEOUT_MS,
  );

  // G-set CRDT (PR #043) — tombstone-и монотонні; жоден insert/update після
  // delete-у не воскрешає ряд. Покриває multi-device race: offline-edit на
  // одному девайсі НЕ повинен перевизначити delete з іншого девайсу.
  it(
    "nutrition_meals: G-set — після soft-delete update із новішим client_ts воскрешає рядок",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-nm-gset-tombstoned");

      const mealId = "10000000-0000-4000-8000-000000000010";
      const tInsert = isoNow(-10_000);
      const tDelete = isoNow(-5_000);
      const tEdit = isoNow();

      // Insert.
      await syncV2Push(
        makeReq({
          userId: "u-nm-gset-tombstoned",
          body: {
            ops: [
              {
                table: "nutrition_meals",
                op: "insert" as const,
                row: {
                  id: mealId,
                  user_id: "u-nm-gset-tombstoned",
                  eaten_at: tInsert,
                  name: "before-delete",
                  kcal: 100,
                },
                client_ts: tInsert,
                idempotency_key: "nm-gset-tombstoned-insert",
              },
            ],
          },
        }),
        makeRes(),
      );

      // Delete.
      await syncV2Push(
        makeReq({
          userId: "u-nm-gset-tombstoned",
          body: {
            ops: [
              {
                table: "nutrition_meals",
                op: "delete" as const,
                row: { id: mealId, user_id: "u-nm-gset-tombstoned" },
                client_ts: tDelete,
                idempotency_key: "nm-gset-tombstoned-delete",
              },
            ],
          },
        }),
        makeRes(),
      );

      // Inflight offline-edit з іншого девайсу із новішим client_ts —
      // raw LWW дозволив би це апплаїти, але G-set інваріант його блокує.
      const r3 = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-nm-gset-tombstoned",
          body: {
            ops: [
              {
                table: "nutrition_meals",
                op: "update" as const,
                row: {
                  id: mealId,
                  user_id: "u-nm-gset-tombstoned",
                  eaten_at: tInsert,
                  name: "resurrected",
                  kcal: 999,
                },
                client_ts: tEdit,
                idempotency_key: "nm-gset-tombstoned-resurrect",
              },
            ],
          },
        }),
        r3,
      );
      const r3Body = r3.body as {
        accepted: number;
        results: Array<{ status: string; reason?: string }>;
      };
      expect(r3Body.accepted).toBe(1);
      expect(r3Body!.results[0]!.status).toBe("applied");

      // Стан у БД: мітку видалення знято, поля перезаписані вхідним рядком.
      const finalRow = await testPool.query<{
        deleted_at: Date | null;
        name: string;
        kcal: number;
      }>(`SELECT deleted_at, name, kcal FROM nutrition_meals WHERE id = $1`, [
        mealId,
      ]);
      expect(finalRow!.rows[0]!.deleted_at).toBeNull();
      expect(finalRow!.rows[0]!.name).toBe("resurrected");
      expect(finalRow!.rows[0]!.kcal).toBe(999);
    },
    TIMEOUT_MS,
  );

  it(
    "nutrition_meals: G-set — повторний delete із новішим client_ts re-stamp-ить tombstone",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-nm-gset-redel");

      const mealId = "10000000-0000-4000-8000-000000000011";
      const tInsert = isoNow(-10_000);
      const tDel1 = isoNow(-5_000);
      const tDel2 = isoNow();

      await syncV2Push(
        makeReq({
          userId: "u-nm-gset-redel",
          body: {
            ops: [
              {
                table: "nutrition_meals",
                op: "insert" as const,
                row: {
                  id: mealId,
                  user_id: "u-nm-gset-redel",
                  eaten_at: tInsert,
                  name: "to-double-delete",
                },
                client_ts: tInsert,
                idempotency_key: "nm-gset-redel-insert",
              },
            ],
          },
        }),
        makeRes(),
      );
      await syncV2Push(
        makeReq({
          userId: "u-nm-gset-redel",
          body: {
            ops: [
              {
                table: "nutrition_meals",
                op: "delete" as const,
                row: { id: mealId, user_id: "u-nm-gset-redel" },
                client_ts: tDel1,
                idempotency_key: "nm-gset-redel-del1",
              },
            ],
          },
        }),
        makeRes(),
      );

      // Другий delete із новішим client_ts. Idempotency-ключ інший
      // (з іншого девайсу), тому це не duplicate; ряд уже soft-deleted,
      // але delete-шлях має пройти й оновити deleted_at.
      const r3 = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-nm-gset-redel",
          body: {
            ops: [
              {
                table: "nutrition_meals",
                op: "delete" as const,
                row: { id: mealId, user_id: "u-nm-gset-redel" },
                client_ts: tDel2,
                idempotency_key: "nm-gset-redel-del2",
              },
            ],
          },
        }),
        r3,
      );
      expect((r3.body as { accepted: number }).accepted).toBe(1);

      const finalRow = await testPool.query<{ deleted_at: Date | null }>(
        `SELECT deleted_at FROM nutrition_meals WHERE id = $1`,
        [mealId],
      );
      expect(finalRow!.rows[0]!.deleted_at).not.toBeNull();
      // deleted_at має бути ≈ tDel2, не tDel1.
      expect(finalRow!.rows[0]!.deleted_at!.getTime()).toBeGreaterThan(
        new Date(tDel1).getTime(),
      );
    },
    TIMEOUT_MS,
  );

  it(
    "nutrition_meals: G-set — конкурентні insert-и з різними id з обох девайсів обʼєднуються",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-nm-gset-merge");

      const mealA = "10000000-0000-4000-8000-000000000012";
      const mealB = "10000000-0000-4000-8000-000000000013";
      const ts = isoNow();

      // Device A
      await syncV2Push(
        makeReq({
          userId: "u-nm-gset-merge",
          body: {
            ops: [
              {
                table: "nutrition_meals",
                op: "insert" as const,
                row: {
                  id: mealA,
                  user_id: "u-nm-gset-merge",
                  eaten_at: ts,
                  name: "device-a",
                  kcal: 200,
                },
                client_ts: ts,
                idempotency_key: "nm-gset-merge-a",
              },
            ],
          },
        }),
        makeRes(),
      );
      // Device B (паралельно)
      await syncV2Push(
        makeReq({
          userId: "u-nm-gset-merge",
          body: {
            ops: [
              {
                table: "nutrition_meals",
                op: "insert" as const,
                row: {
                  id: mealB,
                  user_id: "u-nm-gset-merge",
                  eaten_at: ts,
                  name: "device-b",
                  kcal: 300,
                },
                client_ts: ts,
                idempotency_key: "nm-gset-merge-b",
              },
            ],
          },
        }),
        makeRes(),
      );

      const rows = await testPool.query<{ id: string; name: string }>(
        `SELECT id, name FROM nutrition_meals
          WHERE user_id = $1 AND deleted_at IS NULL
          ORDER BY name`,
        ["u-nm-gset-merge"],
      );
      expect(rows.rows).toHaveLength(2);
      expect(rows.rows.map((r) => r.name)).toEqual(["device-a", "device-b"]);
    },
    TIMEOUT_MS,
  );

  it(
    "nutrition_pantries + nutrition_pantry_items: parent-then-child в одному батчі",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-np");

      const pantryId = "20000000-0000-4000-8000-000000000001";
      const itemId = "20000000-0000-4000-8000-000000000002";
      const ts = isoNow();

      const res = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-np",
          body: {
            ops: [
              {
                table: "nutrition_pantries",
                op: "insert" as const,
                row: {
                  id: pantryId,
                  user_id: "u-np",
                  name: "Холодильник",
                  text: "",
                },
                client_ts: ts,
                idempotency_key: "np-pantry",
              },
              {
                table: "nutrition_pantry_items",
                op: "insert" as const,
                row: {
                  id: itemId,
                  pantry_id: pantryId,
                  user_id: "u-np",
                  name: "Молоко",
                  qty: 1,
                  unit: "л",
                  sort_order: 0,
                },
                client_ts: ts,
                idempotency_key: "np-item",
              },
            ],
          },
        }),
        res,
      );
      expect((res.body as { accepted: number }).accepted).toBe(2);

      const pantryRow = await testPool.query<{ name: string }>(
        `SELECT name FROM nutrition_pantries WHERE id = $1`,
        [pantryId],
      );
      expect(pantryRow!.rows[0]!.name).toBe("Холодильник");

      const itemRow = await testPool.query<{
        pantry_id: string;
        name: string;
        qty: number;
      }>(
        `SELECT pantry_id, name, qty FROM nutrition_pantry_items WHERE id = $1`,
        [itemId],
      );
      expect(itemRow!.rows[0]!.pantry_id).toBe(pantryId);
      expect(itemRow!.rows[0]!.name).toBe("Молоко");
    },
    TIMEOUT_MS,
  );

  it(
    "nutrition_prefs: singleton upsert — insert потім update",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-nprefs");

      const t1 = isoNow(-2_000);
      const t2 = isoNow();
      const pantryId = "30000000-0000-4000-8000-000000000001";

      const r1 = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-nprefs",
          body: {
            ops: [
              {
                table: "nutrition_prefs",
                op: "insert" as const,
                row: {
                  user_id: "u-nprefs",
                  prefs_json: { kcal_target: 2000 },
                  active_pantry_id: null,
                },
                client_ts: t1,
                idempotency_key: "nprefs-1",
              },
            ],
          },
        }),
        r1,
      );
      expect((r1.body as { accepted: number }).accepted).toBe(1);

      const r2 = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-nprefs",
          body: {
            ops: [
              {
                table: "nutrition_prefs",
                op: "update" as const,
                row: {
                  user_id: "u-nprefs",
                  prefs_json: { kcal_target: 2500 },
                  active_pantry_id: pantryId,
                },
                client_ts: t2,
                idempotency_key: "nprefs-2",
              },
            ],
          },
        }),
        r2,
      );
      expect((r2.body as { accepted: number }).accepted).toBe(1);

      const row = await testPool.query<{
        prefs_json: { kcal_target: number };
        active_pantry_id: string | null;
      }>(
        `SELECT prefs_json, active_pantry_id FROM nutrition_prefs WHERE user_id = $1`,
        ["u-nprefs"],
      );
      expect(row!.rows[0]!.prefs_json).toEqual({ kcal_target: 2500 });
      expect(row!.rows[0]!.active_pantry_id).toBe(pantryId);
    },
    TIMEOUT_MS,
  );

  it(
    "nutrition_prefs: delete op rejected",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-nprefs-del");

      const res = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-nprefs-del",
          body: {
            ops: [
              {
                table: "nutrition_prefs",
                op: "delete" as const,
                row: { user_id: "u-nprefs-del" },
                client_ts: isoNow(),
                idempotency_key: "nprefs-del-1",
              },
            ],
          },
        }),
        res,
      );
      const body = res.body as {
        accepted: number;
        results: Array<{ status: string; reason?: string }>;
      };
      expect(body.accepted).toBe(0);
      expect(body!.results[0]!.reason).toBe("delete_not_supported");
    },
    TIMEOUT_MS,
  );

  it(
    "nutrition_recipes: insert → soft-delete",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-nr");

      const recipeId = "40000000-0000-4000-8000-000000000001";
      const t1 = isoNow(-2_000);
      const t2 = isoNow();

      const r1 = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-nr",
          body: {
            ops: [
              {
                table: "nutrition_recipes",
                op: "insert" as const,
                row: {
                  id: recipeId,
                  user_id: "u-nr",
                  name: "Борщ",
                  data_json: { servings: 4, ingredients: [] },
                },
                client_ts: t1,
                idempotency_key: "nr-insert",
              },
            ],
          },
        }),
        r1,
      );
      expect((r1.body as { accepted: number }).accepted).toBe(1);

      const r2 = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-nr",
          body: {
            ops: [
              {
                table: "nutrition_recipes",
                op: "delete" as const,
                row: { id: recipeId, user_id: "u-nr" },
                client_ts: t2,
                idempotency_key: "nr-delete",
              },
            ],
          },
        }),
        r2,
      );
      expect((r2.body as { accepted: number }).accepted).toBe(1);

      const row = await testPool.query<{
        name: string;
        deleted_at: Date | null;
      }>(`SELECT name, deleted_at FROM nutrition_recipes WHERE id = $1`, [
        recipeId,
      ]);
      expect(row!.rows[0]!.name).toBe("Борщ");
      expect(row!.rows[0]!.deleted_at).not.toBeNull();
    },
    TIMEOUT_MS,
  );
});

// ---------------------------------------------------------------------
// Finyk apply-функції — Stage 4 PR #035.
//
// Один integration-тест на shape (5 shapes у total, див. коментар в
// `apps/server/src/migrations/039_finyk_tables.sql` — composite-PK
// tombstone, per-row+JSONB, per-tx mapping, time-series, singleton
// prefs). Фокус — на унікальній логіці кожного shape, а не на
// повторюванні стандартної LWW-перевірки (її вже покривають nutrition
// інтеграційні тести вище — apply-фн поділяє ту саму інфраструктуру).
// ---------------------------------------------------------------------
describe("syncV2Push: finyk apply-функції (PR #035)", () => {
  it(
    "finyk_hidden_accounts: insert → soft-delete (composite-PK tombstone shape)",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-fha");

      const t1 = isoNow(-2_000);
      const t2 = isoNow();

      const r1 = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-fha",
          body: {
            ops: [
              {
                table: "finyk_hidden_accounts",
                op: "insert" as const,
                row: {
                  user_id: "u-fha",
                  account_id: "mono-acc-42",
                },
                client_ts: t1,
                idempotency_key: "fha-insert",
              },
            ],
          },
        }),
        r1,
      );
      expect((r1.body as { accepted: number }).accepted).toBe(1);

      const r2 = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-fha",
          body: {
            ops: [
              {
                table: "finyk_hidden_accounts",
                op: "delete" as const,
                row: { user_id: "u-fha", account_id: "mono-acc-42" },
                client_ts: t2,
                idempotency_key: "fha-delete",
              },
            ],
          },
        }),
        r2,
      );
      expect((r2.body as { accepted: number }).accepted).toBe(1);

      const row = await testPool.query<{ deleted_at: Date | null }>(
        `SELECT deleted_at FROM finyk_hidden_accounts
         WHERE user_id = $1 AND account_id = $2`,
        ["u-fha", "mono-acc-42"],
      );
      expect(row.rows).toHaveLength(1);
      expect(row!.rows[0]!.deleted_at).not.toBeNull();
    },
    TIMEOUT_MS,
  );

  it(
    "finyk_budgets: insert → update (per-row + JSONB blob shape, LWW honoured)",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-fb");

      const budgetId = "50000000-0000-4000-8000-000000000001";
      const t1 = isoNow(-2_000);
      const t2 = isoNow();

      const r1 = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-fb",
          body: {
            ops: [
              {
                table: "finyk_budgets",
                op: "insert" as const,
                row: {
                  id: budgetId,
                  user_id: "u-fb",
                  data_json: { categoryId: "food", limit: 1000 },
                },
                client_ts: t1,
                idempotency_key: "fb-insert",
              },
            ],
          },
        }),
        r1,
      );
      expect((r1.body as { accepted: number }).accepted).toBe(1);

      const r2 = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-fb",
          body: {
            ops: [
              {
                table: "finyk_budgets",
                op: "update" as const,
                row: {
                  id: budgetId,
                  user_id: "u-fb",
                  data_json: { categoryId: "food", limit: 1500 },
                },
                client_ts: t2,
                idempotency_key: "fb-update",
              },
            ],
          },
        }),
        r2,
      );
      expect((r2.body as { accepted: number }).accepted).toBe(1);

      const row = await testPool.query<{ data_json: { limit: number } }>(
        `SELECT data_json FROM finyk_budgets WHERE id = $1`,
        [budgetId],
      );
      expect(row!.rows[0]!.data_json.limit).toBe(1500);

      // Stale (t1) update must lose to the t2 row already on disk.
      const r3 = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-fb",
          body: {
            ops: [
              {
                table: "finyk_budgets",
                op: "update" as const,
                row: {
                  id: budgetId,
                  user_id: "u-fb",
                  data_json: { categoryId: "food", limit: 9999 },
                },
                client_ts: t1,
                idempotency_key: "fb-stale",
              },
            ],
          },
        }),
        r3,
      );
      const body3 = r3.body as {
        accepted: number;
        results: Array<{ status: string; reason?: string }>;
      };
      expect(body3.accepted).toBe(0);
      expect(body3!.results[0]!.reason).toBe("lww_conflict");
    },
    TIMEOUT_MS,
  );

  it(
    "finyk_tx_categories: insert → delete leaves a soft-delete tombstone (migration 156)",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-ftc");

      const t1 = isoNow(-2_000);
      const t2 = isoNow();

      const r1 = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-ftc",
          body: {
            ops: [
              {
                table: "finyk_tx_categories",
                op: "insert" as const,
                row: {
                  user_id: "u-ftc",
                  transaction_id: "mono-tx-1",
                  category_id: "groceries",
                },
                client_ts: t1,
                idempotency_key: "ftc-insert",
              },
            ],
          },
        }),
        r1,
      );
      expect((r1.body as { accepted: number }).accepted).toBe(1);

      const r2 = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-ftc",
          body: {
            ops: [
              {
                table: "finyk_tx_categories",
                op: "delete" as const,
                row: { user_id: "u-ftc", transaction_id: "mono-tx-1" },
                client_ts: t2,
                idempotency_key: "ftc-delete",
              },
            ],
          },
        }),
        r2,
      );
      expect((r2.body as { accepted: number }).accepted).toBe(1);

      const rows = await testPool.query<{ deleted_at: Date | null }>(
        `SELECT deleted_at FROM finyk_tx_categories
           WHERE user_id = $1 AND transaction_id = $2`,
        ["u-ftc", "mono-tx-1"],
      );
      // data-15: рядок лишається як tombstone, а не зникає фізично.
      expect(rows.rows).toHaveLength(1);
      expect(rows.rows[0]!.deleted_at).not.toBeNull();
    },
    TIMEOUT_MS,
  );

  it(
    "finyk_networth_history: monthly upsert keeps month TEXT (composite (user_id, month) PK)",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-fnh");

      const t1 = isoNow(-2_000);
      const t2 = isoNow();

      const r1 = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-fnh",
          body: {
            ops: [
              {
                table: "finyk_networth_history",
                op: "insert" as const,
                row: {
                  user_id: "u-fnh",
                  month: "2026-04",
                  networth: 1234.5,
                },
                client_ts: t1,
                idempotency_key: "fnh-insert",
              },
            ],
          },
        }),
        r1,
      );
      expect((r1.body as { accepted: number }).accepted).toBe(1);

      const r2 = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-fnh",
          body: {
            ops: [
              {
                table: "finyk_networth_history",
                op: "update" as const,
                row: {
                  user_id: "u-fnh",
                  month: "2026-04",
                  networth: 1500,
                },
                client_ts: t2,
                idempotency_key: "fnh-update",
              },
            ],
          },
        }),
        r2,
      );
      expect((r2.body as { accepted: number }).accepted).toBe(1);

      const row = await testPool.query<{ networth: number; month: string }>(
        `SELECT month, networth FROM finyk_networth_history
           WHERE user_id = $1 AND month = $2`,
        ["u-fnh", "2026-04"],
      );
      expect(row!.rows[0]!.month).toBe("2026-04");
      expect(row!.rows[0]!.networth).toBeCloseTo(1500, 5);
    },
    TIMEOUT_MS,
  );

  it(
    "finyk_networth_history: invalid month string is rejected",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-fnh-bad");

      const r = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-fnh-bad",
          body: {
            ops: [
              {
                table: "finyk_networth_history",
                op: "insert" as const,
                row: {
                  user_id: "u-fnh-bad",
                  month: "April 2026",
                  networth: 1,
                },
                client_ts: isoNow(),
                idempotency_key: "fnh-bad",
              },
            ],
          },
        }),
        r,
      );
      const body = r.body as {
        accepted: number;
        results: Array<{ status: string; reason?: string }>;
      };
      expect(body.accepted).toBe(0);
      expect(body!.results[0]!.reason).toBe("invalid_month");
    },
    TIMEOUT_MS,
  );

  it(
    "finyk_tx_notes: пуш з пристрою A доїздить на B, LWW і soft-delete (data-27)",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-ftn");

      const push = async (
        key: string,
        op: "insert" | "update" | "delete",
        note: string | null,
        clientTs: string,
        device: string,
      ) => {
        const res = makeRes();
        await syncV2Push(
          makeReq({
            userId: "u-ftn",
            headers: { "x-origin-device-id": device },
            body: {
              ops: [
                {
                  table: "finyk_tx_notes",
                  op,
                  row: {
                    user_id: "u-ftn",
                    transaction_id: "mono-tx-1",
                    ...(note === null ? {} : { note }),
                  },
                  client_ts: clientTs,
                  idempotency_key: key,
                },
              ],
            },
          }),
          res,
        );
        return (
          res.body as {
            results: Array<{ status: string; reason?: string }>;
          }
        ).results[0]!;
      };
      const readRow = async () =>
        (
          await testPool!.query<{ note: string; deleted_at: Date | null }>(
            `SELECT note, deleted_at FROM finyk_tx_notes
               WHERE user_id = $1 AND transaction_id = $2`,
            ["u-ftn", "mono-tx-1"],
          )
        ).rows[0];

      const t1 = isoNow(-6_000);
      const t2 = isoNow(-4_000);
      const t3 = isoNow(-2_000);

      // A пише нотатку, B її тягне.
      expect(
        (await push("ftn-1", "insert", "оренда", t2, "device-A")).status,
      ).toBe("applied");
      const pullRes = makeRes();
      await syncV2Pull(
        makeReq({
          userId: "u-ftn",
          query: { since: 0 },
          headers: { "x-origin-device-id": "device-B" },
        }),
        pullRes,
      );
      const pulled = (
        pullRes.body as {
          ops: Array<{ table: string; row: { note: string } }>;
        }
      ).ops;
      expect(pulled.map((o) => [o.table, o.row.note])).toEqual([
        ["finyk_tx_notes", "оренда"],
      ]);

      // LWW: старіша правка з B відхиляється, нотатка A лишається.
      const stale = await push("ftn-2", "update", "стара", t1, "device-B");
      expect(stale.status).toBe("rejected");
      expect(stale.reason).toBe("lww_conflict");
      expect((await readRow())!.note).toBe("оренда");

      // Новіша правка з B перемагає.
      expect(
        (await push("ftn-3", "update", "оренда 2", t3, "device-B")).status,
      ).toBe("applied");
      expect((await readRow())!.note).toBe("оренда 2");

      // Видалення = soft-delete, рядок лишається з tombstone.
      expect(
        (await push("ftn-4", "delete", null, isoNow(-1_000), "device-A"))
          .status,
      ).toBe("applied");
      expect((await readRow())!.deleted_at).not.toBeNull();

      // Новіший запис воскрешає tombstone (чистий LWW).
      expect(
        (await push("ftn-5", "insert", "знову", isoNow(), "device-B")).status,
      ).toBe("applied");
      const revived = (await readRow())!;
      expect(revived.note).toBe("знову");
      expect(revived.deleted_at).toBeNull();

      // Межа довжини: перевищення відхиляється, рядок не змінюється.
      const tooLong = await push(
        "ftn-6",
        "update",
        "x".repeat(1001),
        isoNow(1_000),
        "device-A",
      );
      expect(tooLong.reason).toBe("text_too_long");
      expect((await readRow())!.note).toBe("знову");
    },
    TIMEOUT_MS,
  );

  it(
    "finyk_tx_tags: теги доїздять на інший пристрій, видалення - tombstone без воскресіння старим записом",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-ftt");

      const push = async (
        key: string,
        op: "insert" | "update" | "delete",
        tags: string[] | null,
        clientTs: string,
        device: string,
      ) => {
        const res = makeRes();
        await syncV2Push(
          makeReq({
            userId: "u-ftt",
            headers: { "x-origin-device-id": device },
            body: {
              ops: [
                {
                  table: "finyk_tx_tags",
                  op,
                  row: {
                    user_id: "u-ftt",
                    transaction_id: "mono-tx-1",
                    ...(tags === null
                      ? {}
                      : { tags_json: JSON.stringify(tags) }),
                  },
                  client_ts: clientTs,
                  idempotency_key: key,
                },
              ],
            },
          }),
          res,
        );
        return (
          res.body as {
            results: Array<{ status: string; reason?: string }>;
          }
        ).results[0]!;
      };
      const readRow = async () =>
        (
          await testPool!.query<{
            tags_json: string[];
            deleted_at: Date | null;
          }>(
            `SELECT tags_json, deleted_at FROM finyk_tx_tags
               WHERE user_id = $1 AND transaction_id = $2`,
            ["u-ftt", "mono-tx-1"],
          )
        ).rows[0];

      expect(
        (
          await push(
            "ftt-1",
            "insert",
            ["Відпустка", "ремонт"],
            isoNow(-6_000),
            "device-A",
          )
        ).status,
      ).toBe("applied");
      expect((await readRow())!.tags_json).toEqual(["Відпустка", "ремонт"]);

      expect(
        (await push("ftt-2", "delete", null, isoNow(-2_000), "device-A"))
          .status,
      ).toBe("applied");
      expect((await readRow())!.deleted_at).not.toBeNull();

      const stale = await push(
        "ftt-3",
        "update",
        ["ремонт"],
        isoNow(-4_000),
        "device-B",
      );
      expect(stale.reason).toBe("lww_conflict");
      expect((await readRow())!.deleted_at).not.toBeNull();
    },
    TIMEOUT_MS,
  );

  it(
    "finyk_prefs: singleton upsert — insert then update; delete rejected",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-fp");

      const t1 = isoNow(-2_000);
      const t2 = isoNow();
      const t3 = isoNow(2_000);

      const r1 = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-fp",
          body: {
            ops: [
              {
                table: "finyk_prefs",
                op: "insert" as const,
                row: {
                  user_id: "u-fp",
                  prefs_json: { defaultCurrency: "UAH" },
                  monthly_plan_json: { income: "50000", expense: "30000" },
                  show_balance: true,
                },
                client_ts: t1,
                idempotency_key: "fp-insert",
              },
            ],
          },
        }),
        r1,
      );
      expect((r1.body as { accepted: number }).accepted).toBe(1);

      const r2 = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-fp",
          body: {
            ops: [
              {
                table: "finyk_prefs",
                op: "update" as const,
                row: {
                  user_id: "u-fp",
                  prefs_json: { defaultCurrency: "USD" },
                  monthly_plan_json: { income: "60000", expense: "30000" },
                  show_balance: false,
                },
                client_ts: t2,
                idempotency_key: "fp-update",
              },
            ],
          },
        }),
        r2,
      );
      expect((r2.body as { accepted: number }).accepted).toBe(1);

      const row = await testPool.query<{
        prefs_json: { defaultCurrency: string };
        show_balance: boolean;
      }>(
        `SELECT prefs_json, show_balance FROM finyk_prefs WHERE user_id = $1`,
        ["u-fp"],
      );
      expect(row!.rows[0]!.prefs_json.defaultCurrency).toBe("USD");
      expect(row!.rows[0]!.show_balance).toBe(false);

      const r3 = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-fp",
          body: {
            ops: [
              {
                table: "finyk_prefs",
                op: "delete" as const,
                row: { user_id: "u-fp" },
                client_ts: t3,
                idempotency_key: "fp-delete",
              },
            ],
          },
        }),
        r3,
      );
      const body3 = r3.body as {
        accepted: number;
        results: Array<{ status: string; reason?: string }>;
      };
      expect(body3.accepted).toBe(0);
      expect(body3!.results[0]!.reason).toBe("delete_not_supported");
    },
    TIMEOUT_MS,
  );

  it(
    "finyk_prefs: після запису v2-дельтою повний рядок без дельти відхиляється client_outdated, решта батча їде",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-fp-old");

      const push = async (ops: unknown[]) => {
        const res = makeRes();
        await syncV2Push(makeReq({ userId: "u-fp-old", body: { ops } }), res);
        return res.body as {
          accepted: number;
          results: Array<{ status: string; reason?: string }>;
        };
      };
      const readPrefs = async () =>
        (
          await testPool!.query<{ prefs_json: unknown; updated_at: Date }>(
            `SELECT prefs_json, updated_at FROM finyk_prefs WHERE user_id = $1`,
            ["u-fp-old"],
          )
        ).rows[0]!;

      // Новий клієнт пише дельтою: у рядку зʼявляються мітки `_sync`.
      const first = await push([
        {
          table: "finyk_prefs",
          op: "update" as const,
          row: {
            user_id: "u-fp-old",
            prefs_delta: { v: 2, excluded: { add: ["tx-1"], remove: [] } },
          },
          client_ts: isoNow(-2_000),
          idempotency_key: "fp-old-delta",
        },
      ]);
      expect(first.accepted).toBe(1);
      const before = await readPrefs();
      expect(JSON.stringify(before.prefs_json)).toContain("_sync");

      // Мішаний батч: стара вкладка (повний рядок) + сусідня таблиця.
      const mixed = await push([
        {
          table: "finyk_prefs",
          op: "update" as const,
          row: { user_id: "u-fp-old", prefs_json: { defaultCurrency: "USD" } },
          client_ts: isoNow(),
          idempotency_key: "fp-old-legacy",
        },
        {
          table: "finyk_hidden_accounts",
          op: "insert" as const,
          row: { user_id: "u-fp-old", account_id: "acc-1" },
          client_ts: isoNow(),
          idempotency_key: "fp-old-sibling",
        },
      ]);
      expect(mixed.results[0]).toMatchObject({
        status: "rejected",
        reason: "client_outdated",
      });
      expect(mixed.results[1]!.status).toBe("applied");

      // Відхилений оп нічого не змінив у рядку.
      const after = await readPrefs();
      expect(after.prefs_json).toEqual(before.prefs_json);
      expect(after.updated_at.getTime()).toBe(before.updated_at.getTime());
    },
    TIMEOUT_MS,
  );
});

// ---------------------------------------------------------------------
// Tombstone resurrection — семантика ПІСЛЯ зняття правила `tombstoned`
// (регресія SERGEANT-WEB-T). Стосується таблиць з ВИПАДКОВИМ UUID-PK:
// 5 fizruk_* таблиць + nutrition_meals.
//
// Кожен тест проганяє послідовність insert(t1) → delete(t2) →
// update(t3, t3 > t2). Раніше третій крок відхилявся з
// `reason='tombstoned'`; тепер він проходить за звичайним LWW і знімає
// мітку видалення — саме так undo після видалення доїжджає на сервер.
// Повне обґрунтування — в `guardUuidPkApply` (`applySync-helpers.ts`).
//
// Захист НЕ послаблено: запис, СТАРІШИЙ за видалення, усе одно програє —
// просто вже на LWW-перевірці (`lww_conflict`), і це кодифікує окремий
// stale-тест нижче. `routine_entries` (audit E-1) з детермінованим PK
// поводився так завжди — тепер решта таблиць має ту саму семантику.
// ---------------------------------------------------------------------
describe("syncV2Push: tombstone resurrection — новіший запис виграє (LWW)", () => {
  it(
    "routine_entries: update після soft-delete із новішим client_ts воскрешає рядок",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-rt-tomb");

      const id = "30000000-0000-4000-8000-000000000001";
      const t1 = isoNow(-10_000);
      const t2 = isoNow(-5_000);
      const t3 = isoNow();

      await syncV2Push(
        makeReq({
          userId: "u-rt-tomb",
          body: {
            ops: [
              {
                table: "routine_entries",
                op: "insert" as const,
                row: {
                  id,
                  user_id: "u-rt-tomb",
                  name: "before-delete",
                  completed_at: t1,
                },
                client_ts: t1,
                idempotency_key: "rt-tomb-insert",
              },
            ],
          },
        }),
        makeRes(),
      );

      await syncV2Push(
        makeReq({
          userId: "u-rt-tomb",
          body: {
            ops: [
              {
                table: "routine_entries",
                op: "delete" as const,
                row: { id, user_id: "u-rt-tomb" },
                client_ts: t2,
                idempotency_key: "rt-tomb-delete",
              },
            ],
          },
        }),
        makeRes(),
      );

      const r3 = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-rt-tomb",
          body: {
            ops: [
              {
                table: "routine_entries",
                op: "update" as const,
                row: {
                  id,
                  user_id: "u-rt-tomb",
                  name: "resurrected",
                  completed_at: t3,
                  deleted_at: null,
                },
                client_ts: t3,
                idempotency_key: "rt-tomb-resurrect",
              },
            ],
          },
        }),
        r3,
      );
      const body = r3.body as {
        accepted: number;
        results: Array<{ status: string; reason?: string }>;
      };
      expect(body.accepted).toBe(1);
      expect(body!.results[0]!.status).toBe("applied");

      const finalRow = await testPool.query<{
        deleted_at: Date | null;
        name: string;
      }>(`SELECT deleted_at, name FROM routine_entries WHERE id = $1`, [id]);
      expect(finalRow!.rows[0]!.deleted_at).toBeNull();
      expect(finalRow!.rows[0]!.name).toBe("resurrected");
    },
    TIMEOUT_MS,
  );

  // Контр-кейс: stale-edit проти tombstone-у і далі ріжеться LWW-guard-ом.
  it(
    "routine_entries: update після soft-delete зі СТАРІШИМ client_ts відхилено як lww_conflict",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-rt-stale");

      const id = "30000000-0000-4000-8000-000000000002";
      const t1 = isoNow(-10_000);
      const t2 = isoNow();
      const tStale = isoNow(-5_000);

      await syncV2Push(
        makeReq({
          userId: "u-rt-stale",
          body: {
            ops: [
              {
                table: "routine_entries",
                op: "insert" as const,
                row: {
                  id,
                  user_id: "u-rt-stale",
                  name: "before-delete",
                  completed_at: t1,
                },
                client_ts: t1,
                idempotency_key: "rt-stale-insert",
              },
            ],
          },
        }),
        makeRes(),
      );

      await syncV2Push(
        makeReq({
          userId: "u-rt-stale",
          body: {
            ops: [
              {
                table: "routine_entries",
                op: "delete" as const,
                row: { id, user_id: "u-rt-stale" },
                client_ts: t2,
                idempotency_key: "rt-stale-delete",
              },
            ],
          },
        }),
        makeRes(),
      );

      const rStale = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-rt-stale",
          body: {
            ops: [
              {
                table: "routine_entries",
                op: "update" as const,
                row: {
                  id,
                  user_id: "u-rt-stale",
                  name: "stale-edit",
                  completed_at: tStale,
                  deleted_at: null,
                },
                client_ts: tStale,
                idempotency_key: "rt-stale-resurrect",
              },
            ],
          },
        }),
        rStale,
      );
      const staleBody = rStale.body as {
        accepted: number;
        results: Array<{ status: string; reason?: string }>;
      };
      expect(staleBody.accepted).toBe(0);
      expect(staleBody!.results[0]!.reason).toBe("lww_conflict");

      const finalRow = await testPool.query<{
        deleted_at: Date | null;
        name: string;
      }>(`SELECT deleted_at, name FROM routine_entries WHERE id = $1`, [id]);
      expect(finalRow!.rows[0]!.deleted_at).not.toBeNull();
      expect(finalRow!.rows[0]!.name).toBe("before-delete");
    },
    TIMEOUT_MS,
  );

  it(
    "fizruk_workouts: update після soft-delete воскрешає рядок (LWW)",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-fz-w-tomb");

      const id = "30000000-0000-4000-8000-000000000010";
      const t1 = isoNow(-10_000);
      const t2 = isoNow(-5_000);
      const t3 = isoNow();

      await syncV2Push(
        makeReq({
          userId: "u-fz-w-tomb",
          body: {
            ops: [
              {
                table: "fizruk_workouts",
                op: "insert" as const,
                row: {
                  id,
                  user_id: "u-fz-w-tomb",
                  started_at: t1,
                  note: "before-delete",
                },
                client_ts: t1,
                idempotency_key: "fz-w-tomb-insert",
              },
            ],
          },
        }),
        makeRes(),
      );

      await syncV2Push(
        makeReq({
          userId: "u-fz-w-tomb",
          body: {
            ops: [
              {
                table: "fizruk_workouts",
                op: "delete" as const,
                row: { id, user_id: "u-fz-w-tomb" },
                client_ts: t2,
                idempotency_key: "fz-w-tomb-delete",
              },
            ],
          },
        }),
        makeRes(),
      );

      const r3 = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-fz-w-tomb",
          body: {
            ops: [
              {
                table: "fizruk_workouts",
                op: "update" as const,
                row: {
                  id,
                  user_id: "u-fz-w-tomb",
                  started_at: t1,
                  note: "resurrected",
                },
                client_ts: t3,
                idempotency_key: "fz-w-tomb-resurrect",
              },
            ],
          },
        }),
        r3,
      );
      const body = r3.body as {
        accepted: number;
        results: Array<{ status: string; reason?: string }>;
      };
      expect(body.accepted).toBe(1);
      expect(body!.results[0]!.status).toBe("applied");

      const finalRow = await testPool.query<{
        deleted_at: Date | null;
        note: string;
      }>(`SELECT deleted_at, note FROM fizruk_workouts WHERE id = $1`, [id]);
      expect(finalRow!.rows[0]!.deleted_at).toBeNull();
      expect(finalRow!.rows[0]!.note).toBe("resurrected");
    },
    TIMEOUT_MS,
  );

  it(
    "fizruk_workout_items: update після soft-delete воскрешає рядок (LWW)",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-fz-i-tomb");

      const workoutId = "30000000-0000-4000-8000-000000000020";
      const itemId = "30000000-0000-4000-8000-000000000021";
      const t1 = isoNow(-10_000);
      const t2 = isoNow(-5_000);
      const t3 = isoNow();

      await syncV2Push(
        makeReq({
          userId: "u-fz-i-tomb",
          body: {
            ops: [
              {
                table: "fizruk_workouts",
                op: "insert" as const,
                row: {
                  id: workoutId,
                  user_id: "u-fz-i-tomb",
                  started_at: t1,
                },
                client_ts: t1,
                idempotency_key: "fz-i-tomb-w",
              },
              {
                table: "fizruk_workout_items",
                op: "insert" as const,
                row: {
                  id: itemId,
                  workout_id: workoutId,
                  user_id: "u-fz-i-tomb",
                  exercise_id: "ex-1",
                  name_uk: "Присідання",
                  primary_group: "legs",
                  type: "strength",
                  sort_order: 0,
                },
                client_ts: t1,
                idempotency_key: "fz-i-tomb-insert",
              },
            ],
          },
        }),
        makeRes(),
      );

      await syncV2Push(
        makeReq({
          userId: "u-fz-i-tomb",
          body: {
            ops: [
              {
                table: "fizruk_workout_items",
                op: "delete" as const,
                row: { id: itemId, user_id: "u-fz-i-tomb" },
                client_ts: t2,
                idempotency_key: "fz-i-tomb-delete",
              },
            ],
          },
        }),
        makeRes(),
      );

      const r3 = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-fz-i-tomb",
          body: {
            ops: [
              {
                table: "fizruk_workout_items",
                op: "update" as const,
                row: {
                  id: itemId,
                  workout_id: workoutId,
                  user_id: "u-fz-i-tomb",
                  exercise_id: "ex-1",
                  name_uk: "Resurrected",
                  primary_group: "legs",
                  type: "strength",
                  sort_order: 0,
                },
                client_ts: t3,
                idempotency_key: "fz-i-tomb-resurrect",
              },
            ],
          },
        }),
        r3,
      );
      const body = r3.body as {
        accepted: number;
        results: Array<{ status: string; reason?: string }>;
      };
      expect(body.accepted).toBe(1);
      expect(body!.results[0]!.status).toBe("applied");

      const finalRow = await testPool.query<{
        deleted_at: Date | null;
        name_uk: string;
      }>(`SELECT deleted_at, name_uk FROM fizruk_workout_items WHERE id = $1`, [
        itemId,
      ]);
      expect(finalRow!.rows[0]!.deleted_at).toBeNull();
      expect(finalRow!.rows[0]!.name_uk).toBe("Resurrected");
    },
    TIMEOUT_MS,
  );

  it(
    "fizruk_workout_sets: update після soft-delete воскрешає рядок (LWW)",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-fz-s-tomb");

      const workoutId = "30000000-0000-4000-8000-000000000030";
      const itemId = "30000000-0000-4000-8000-000000000031";
      const setId = "30000000-0000-4000-8000-000000000032";
      const t1 = isoNow(-10_000);
      const t2 = isoNow(-5_000);
      const t3 = isoNow();

      await syncV2Push(
        makeReq({
          userId: "u-fz-s-tomb",
          body: {
            ops: [
              {
                table: "fizruk_workouts",
                op: "insert" as const,
                row: {
                  id: workoutId,
                  user_id: "u-fz-s-tomb",
                  started_at: t1,
                },
                client_ts: t1,
                idempotency_key: "fz-s-tomb-w",
              },
              {
                table: "fizruk_workout_items",
                op: "insert" as const,
                row: {
                  id: itemId,
                  workout_id: workoutId,
                  user_id: "u-fz-s-tomb",
                  exercise_id: "ex-1",
                  name_uk: "Присідання",
                  primary_group: "legs",
                  type: "strength",
                  sort_order: 0,
                },
                client_ts: t1,
                idempotency_key: "fz-s-tomb-i",
              },
              {
                table: "fizruk_workout_sets",
                op: "insert" as const,
                row: {
                  id: setId,
                  workout_item_id: itemId,
                  user_id: "u-fz-s-tomb",
                  weight_kg: 80,
                  reps: 5,
                  sort_order: 0,
                },
                client_ts: t1,
                idempotency_key: "fz-s-tomb-insert",
              },
            ],
          },
        }),
        makeRes(),
      );

      await syncV2Push(
        makeReq({
          userId: "u-fz-s-tomb",
          body: {
            ops: [
              {
                table: "fizruk_workout_sets",
                op: "delete" as const,
                row: { id: setId, user_id: "u-fz-s-tomb" },
                client_ts: t2,
                idempotency_key: "fz-s-tomb-delete",
              },
            ],
          },
        }),
        makeRes(),
      );

      const r3 = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-fz-s-tomb",
          body: {
            ops: [
              {
                table: "fizruk_workout_sets",
                op: "update" as const,
                row: {
                  id: setId,
                  workout_item_id: itemId,
                  user_id: "u-fz-s-tomb",
                  weight_kg: 999,
                  reps: 1,
                  sort_order: 0,
                },
                client_ts: t3,
                idempotency_key: "fz-s-tomb-resurrect",
              },
            ],
          },
        }),
        r3,
      );
      const body = r3.body as {
        accepted: number;
        results: Array<{ status: string; reason?: string }>;
      };
      expect(body.accepted).toBe(1);
      expect(body!.results[0]!.status).toBe("applied");

      const finalRow = await testPool.query<{
        deleted_at: Date | null;
        weight_kg: number;
      }>(
        `SELECT deleted_at, weight_kg FROM fizruk_workout_sets WHERE id = $1`,
        [setId],
      );
      expect(finalRow!.rows[0]!.deleted_at).toBeNull();
      expect(Number(finalRow!.rows[0]!.weight_kg)).toBe(999);
    },
    TIMEOUT_MS,
  );

  it(
    "fizruk_custom_exercises: update після soft-delete воскрешає рядок (LWW)",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-fz-ce-tomb");

      const id = "30000000-0000-4000-8000-000000000040";
      const t1 = isoNow(-10_000);
      const t2 = isoNow(-5_000);
      const t3 = isoNow();

      await syncV2Push(
        makeReq({
          userId: "u-fz-ce-tomb",
          body: {
            ops: [
              {
                table: "fizruk_custom_exercises",
                op: "insert" as const,
                row: {
                  id,
                  user_id: "u-fz-ce-tomb",
                  data_json: { name: "before-delete" },
                },
                client_ts: t1,
                idempotency_key: "fz-ce-tomb-insert",
              },
            ],
          },
        }),
        makeRes(),
      );

      await syncV2Push(
        makeReq({
          userId: "u-fz-ce-tomb",
          body: {
            ops: [
              {
                table: "fizruk_custom_exercises",
                op: "delete" as const,
                row: { id, user_id: "u-fz-ce-tomb" },
                client_ts: t2,
                idempotency_key: "fz-ce-tomb-delete",
              },
            ],
          },
        }),
        makeRes(),
      );

      const r3 = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-fz-ce-tomb",
          body: {
            ops: [
              {
                table: "fizruk_custom_exercises",
                op: "update" as const,
                row: {
                  id,
                  user_id: "u-fz-ce-tomb",
                  data_json: { name: "resurrected" },
                },
                client_ts: t3,
                idempotency_key: "fz-ce-tomb-resurrect",
              },
            ],
          },
        }),
        r3,
      );
      const body = r3.body as {
        accepted: number;
        results: Array<{ status: string; reason?: string }>;
      };
      expect(body.accepted).toBe(1);
      expect(body!.results[0]!.status).toBe("applied");

      const finalRow = await testPool.query<{
        deleted_at: Date | null;
        data_json: { name: string };
      }>(
        `SELECT deleted_at, data_json FROM fizruk_custom_exercises WHERE id = $1`,
        [id],
      );
      expect(finalRow!.rows[0]!.deleted_at).toBeNull();
      expect(finalRow!.rows[0]!.data_json.name).toBe("resurrected");
    },
    TIMEOUT_MS,
  );

  it(
    "fizruk_measurements: update після soft-delete воскрешає рядок (LWW)",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-fz-m-tomb");

      const id = "30000000-0000-4000-8000-000000000050";
      const t1 = isoNow(-10_000);
      const t2 = isoNow(-5_000);
      const t3 = isoNow();

      await syncV2Push(
        makeReq({
          userId: "u-fz-m-tomb",
          body: {
            ops: [
              {
                table: "fizruk_measurements",
                op: "insert" as const,
                row: {
                  id,
                  user_id: "u-fz-m-tomb",
                  measured_at: t1,
                  weight_kg: 80,
                },
                client_ts: t1,
                idempotency_key: "fz-m-tomb-insert",
              },
            ],
          },
        }),
        makeRes(),
      );

      await syncV2Push(
        makeReq({
          userId: "u-fz-m-tomb",
          body: {
            ops: [
              {
                table: "fizruk_measurements",
                op: "delete" as const,
                row: { id, user_id: "u-fz-m-tomb" },
                client_ts: t2,
                idempotency_key: "fz-m-tomb-delete",
              },
            ],
          },
        }),
        makeRes(),
      );

      const r3 = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-fz-m-tomb",
          body: {
            ops: [
              {
                table: "fizruk_measurements",
                op: "update" as const,
                row: {
                  id,
                  user_id: "u-fz-m-tomb",
                  measured_at: t1,
                  weight_kg: 120,
                },
                client_ts: t3,
                idempotency_key: "fz-m-tomb-resurrect",
              },
            ],
          },
        }),
        r3,
      );
      const body = r3.body as {
        accepted: number;
        results: Array<{ status: string; reason?: string }>;
      };
      expect(body.accepted).toBe(1);
      expect(body!.results[0]!.status).toBe("applied");

      const finalRow = await testPool.query<{
        deleted_at: Date | null;
        weight_kg: number;
      }>(
        `SELECT deleted_at, weight_kg FROM fizruk_measurements WHERE id = $1`,
        [id],
      );
      expect(finalRow!.rows[0]!.deleted_at).toBeNull();
      expect(Number(finalRow!.rows[0]!.weight_kg)).toBe(120);
    },
    TIMEOUT_MS,
  );
});

// ---------------------------------------------------------------------
// Tombstone resurrection для nutrition non-meals + finyk soft-delete
// shapes. Дзеркалить семантику з блоку вище на 3 nutrition apply-фн і 2
// finyk хелпери, які покривають усі 10 finyk soft-delete таблиць
// (`applyFinykTombstone` — 2 composite-PK, `applyFinykPerRowBlob` — 8
// per-row+JSONB).
// Інваріант: після soft-delete `op='insert'/'update'` із новішим
// `client_ts` ВОСКРЕШАЄ рядок (`deleted_at` знято). `op='delete'`
// лишається ідемпотентним (re-stamp).
// ---------------------------------------------------------------------
describe("syncV2Push: nutrition + finyk tombstone resurrection (LWW)", () => {
  it(
    "nutrition_pantries: update після soft-delete із новішим client_ts воскрешає рядок (LWW)",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-np-tomb");

      const id = "60000000-0000-4000-8000-000000000001";
      const t1 = isoNow(-10_000);
      const t2 = isoNow(-5_000);
      const t3 = isoNow();

      await syncV2Push(
        makeReq({
          userId: "u-np-tomb",
          body: {
            ops: [
              {
                table: "nutrition_pantries",
                op: "insert" as const,
                row: {
                  id,
                  user_id: "u-np-tomb",
                  name: "before-delete",
                  text: "v1",
                },
                client_ts: t1,
                idempotency_key: "np-tomb-insert",
              },
            ],
          },
        }),
        makeRes(),
      );

      await syncV2Push(
        makeReq({
          userId: "u-np-tomb",
          body: {
            ops: [
              {
                table: "nutrition_pantries",
                op: "delete" as const,
                row: { id, user_id: "u-np-tomb" },
                client_ts: t2,
                idempotency_key: "np-tomb-delete",
              },
            ],
          },
        }),
        makeRes(),
      );

      const r3 = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-np-tomb",
          body: {
            ops: [
              {
                table: "nutrition_pantries",
                op: "update" as const,
                row: {
                  id,
                  user_id: "u-np-tomb",
                  name: "resurrected",
                  text: "v2",
                },
                client_ts: t3,
                idempotency_key: "np-tomb-resurrect",
              },
            ],
          },
        }),
        r3,
      );
      const body = r3.body as {
        accepted: number;
        results: Array<{ status: string; reason?: string }>;
      };
      expect(body.accepted).toBe(1);
      expect(body!.results[0]!.status).toBe("applied");

      const finalRow = await testPool.query<{
        deleted_at: Date | null;
        name: string;
        text: string;
      }>(
        `SELECT deleted_at, name, text FROM nutrition_pantries WHERE id = $1`,
        [id],
      );
      expect(finalRow!.rows[0]!.deleted_at).toBeNull();
      expect(finalRow!.rows[0]!.name).toBe("resurrected");
      expect(finalRow!.rows[0]!.text).toBe("v2");
    },
    TIMEOUT_MS,
  );

  it(
    "nutrition_pantry_items: update після soft-delete воскрешає рядок (LWW)",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-npi-tomb");

      const pantryId = "60000000-0000-4000-8000-000000000010";
      const itemId = "60000000-0000-4000-8000-000000000011";
      const t0 = isoNow(-15_000);
      const t1 = isoNow(-10_000);
      const t2 = isoNow(-5_000);
      const t3 = isoNow();

      await syncV2Push(
        makeReq({
          userId: "u-npi-tomb",
          body: {
            ops: [
              {
                table: "nutrition_pantries",
                op: "insert" as const,
                row: {
                  id: pantryId,
                  user_id: "u-npi-tomb",
                  name: "parent",
                  text: "",
                },
                client_ts: t0,
                idempotency_key: "npi-tomb-pantry",
              },
            ],
          },
        }),
        makeRes(),
      );

      await syncV2Push(
        makeReq({
          userId: "u-npi-tomb",
          body: {
            ops: [
              {
                table: "nutrition_pantry_items",
                op: "insert" as const,
                row: {
                  id: itemId,
                  user_id: "u-npi-tomb",
                  pantry_id: pantryId,
                  name: "milk",
                  qty: 1,
                },
                client_ts: t1,
                idempotency_key: "npi-tomb-insert",
              },
            ],
          },
        }),
        makeRes(),
      );

      await syncV2Push(
        makeReq({
          userId: "u-npi-tomb",
          body: {
            ops: [
              {
                table: "nutrition_pantry_items",
                op: "delete" as const,
                row: { id: itemId, user_id: "u-npi-tomb" },
                client_ts: t2,
                idempotency_key: "npi-tomb-delete",
              },
            ],
          },
        }),
        makeRes(),
      );

      const r3 = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-npi-tomb",
          body: {
            ops: [
              {
                table: "nutrition_pantry_items",
                op: "update" as const,
                row: {
                  id: itemId,
                  user_id: "u-npi-tomb",
                  pantry_id: pantryId,
                  name: "resurrected",
                  qty: 99,
                },
                client_ts: t3,
                idempotency_key: "npi-tomb-resurrect",
              },
            ],
          },
        }),
        r3,
      );
      const body = r3.body as {
        accepted: number;
        results: Array<{ status: string; reason?: string }>;
      };
      expect(body.accepted).toBe(1);
      expect(body!.results[0]!.status).toBe("applied");

      const finalRow = await testPool.query<{
        deleted_at: Date | null;
        name: string;
      }>(`SELECT deleted_at, name FROM nutrition_pantry_items WHERE id = $1`, [
        itemId,
      ]);
      expect(finalRow!.rows[0]!.deleted_at).toBeNull();
      expect(finalRow!.rows[0]!.name).toBe("resurrected");
    },
    TIMEOUT_MS,
  );

  it(
    "nutrition_recipes: update після soft-delete воскрешає рядок (LWW)",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-nr-tomb");

      const id = "60000000-0000-4000-8000-000000000020";
      const t1 = isoNow(-10_000);
      const t2 = isoNow(-5_000);
      const t3 = isoNow();

      await syncV2Push(
        makeReq({
          userId: "u-nr-tomb",
          body: {
            ops: [
              {
                table: "nutrition_recipes",
                op: "insert" as const,
                row: {
                  id,
                  user_id: "u-nr-tomb",
                  name: "Борщ",
                  data_json: { servings: 4, ingredients: [] },
                },
                client_ts: t1,
                idempotency_key: "nr-tomb-insert",
              },
            ],
          },
        }),
        makeRes(),
      );

      await syncV2Push(
        makeReq({
          userId: "u-nr-tomb",
          body: {
            ops: [
              {
                table: "nutrition_recipes",
                op: "delete" as const,
                row: { id, user_id: "u-nr-tomb" },
                client_ts: t2,
                idempotency_key: "nr-tomb-delete",
              },
            ],
          },
        }),
        makeRes(),
      );

      const r3 = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-nr-tomb",
          body: {
            ops: [
              {
                table: "nutrition_recipes",
                op: "update" as const,
                row: {
                  id,
                  user_id: "u-nr-tomb",
                  name: "resurrected",
                  data_json: { servings: 8, ingredients: [] },
                },
                client_ts: t3,
                idempotency_key: "nr-tomb-resurrect",
              },
            ],
          },
        }),
        r3,
      );
      const body = r3.body as {
        accepted: number;
        results: Array<{ status: string; reason?: string }>;
      };
      expect(body.accepted).toBe(1);
      expect(body!.results[0]!.status).toBe("applied");

      const finalRow = await testPool.query<{
        deleted_at: Date | null;
        name: string;
        data_json: { servings: number };
      }>(
        `SELECT deleted_at, name, data_json FROM nutrition_recipes WHERE id = $1`,
        [id],
      );
      expect(finalRow!.rows[0]!.deleted_at).toBeNull();
      expect(finalRow!.rows[0]!.name).toBe("resurrected");
      expect(finalRow!.rows[0]!.data_json.servings).toBe(8);
    },
    TIMEOUT_MS,
  );

  it(
    "finyk_hidden_accounts: update після soft-delete воскрешає рядок (LWW) (applyFinykTombstone shape)",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-fha-tomb");

      const accountId = "mono-acc-tomb-1";
      const t1 = isoNow(-10_000);
      const t2 = isoNow(-5_000);
      const t3 = isoNow();

      await syncV2Push(
        makeReq({
          userId: "u-fha-tomb",
          body: {
            ops: [
              {
                table: "finyk_hidden_accounts",
                op: "insert" as const,
                row: { user_id: "u-fha-tomb", account_id: accountId },
                client_ts: t1,
                idempotency_key: "fha-tomb-insert",
              },
            ],
          },
        }),
        makeRes(),
      );

      await syncV2Push(
        makeReq({
          userId: "u-fha-tomb",
          body: {
            ops: [
              {
                table: "finyk_hidden_accounts",
                op: "delete" as const,
                row: { user_id: "u-fha-tomb", account_id: accountId },
                client_ts: t2,
                idempotency_key: "fha-tomb-delete",
              },
            ],
          },
        }),
        makeRes(),
      );

      const r3 = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-fha-tomb",
          body: {
            ops: [
              {
                table: "finyk_hidden_accounts",
                op: "update" as const,
                row: { user_id: "u-fha-tomb", account_id: accountId },
                client_ts: t3,
                idempotency_key: "fha-tomb-resurrect",
              },
            ],
          },
        }),
        r3,
      );
      const body = r3.body as {
        accepted: number;
        results: Array<{ status: string; reason?: string }>;
      };
      expect(body.accepted).toBe(1);
      expect(body!.results[0]!.status).toBe("applied");

      const finalRow = await testPool.query<{ deleted_at: Date | null }>(
        `SELECT deleted_at FROM finyk_hidden_accounts
           WHERE user_id = $1 AND account_id = $2`,
        ["u-fha-tomb", accountId],
      );
      expect(finalRow!.rows[0]!.deleted_at).toBeNull();
    },
    TIMEOUT_MS,
  );

  it(
    "finyk_hidden_transactions: update після soft-delete воскрешає рядок (LWW) (applyFinykTombstone shape)",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-fht-tomb");

      const txId = "mono-tx-tomb-1";
      const t1 = isoNow(-10_000);
      const t2 = isoNow(-5_000);
      const t3 = isoNow();

      await syncV2Push(
        makeReq({
          userId: "u-fht-tomb",
          body: {
            ops: [
              {
                table: "finyk_hidden_transactions",
                op: "insert" as const,
                row: {
                  user_id: "u-fht-tomb",
                  transaction_id: txId,
                },
                client_ts: t1,
                idempotency_key: "fht-tomb-insert",
              },
            ],
          },
        }),
        makeRes(),
      );

      await syncV2Push(
        makeReq({
          userId: "u-fht-tomb",
          body: {
            ops: [
              {
                table: "finyk_hidden_transactions",
                op: "delete" as const,
                row: {
                  user_id: "u-fht-tomb",
                  transaction_id: txId,
                },
                client_ts: t2,
                idempotency_key: "fht-tomb-delete",
              },
            ],
          },
        }),
        makeRes(),
      );

      const r3 = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-fht-tomb",
          body: {
            ops: [
              {
                table: "finyk_hidden_transactions",
                op: "update" as const,
                row: {
                  user_id: "u-fht-tomb",
                  transaction_id: txId,
                },
                client_ts: t3,
                idempotency_key: "fht-tomb-resurrect",
              },
            ],
          },
        }),
        r3,
      );
      const body = r3.body as {
        accepted: number;
        results: Array<{ status: string; reason?: string }>;
      };
      expect(body.accepted).toBe(1);
      expect(body!.results[0]!.status).toBe("applied");

      const finalRow = await testPool.query<{ deleted_at: Date | null }>(
        `SELECT deleted_at FROM finyk_hidden_transactions
           WHERE user_id = $1 AND transaction_id = $2`,
        ["u-fht-tomb", txId],
      );
      expect(finalRow!.rows[0]!.deleted_at).toBeNull();
    },
    TIMEOUT_MS,
  );

  it(
    "finyk_budgets: update після soft-delete воскрешає рядок (LWW) (applyFinykPerRowBlob shape)",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-fb-tomb");

      const id = "70000000-0000-4000-8000-000000000001";
      const t1 = isoNow(-10_000);
      const t2 = isoNow(-5_000);
      const t3 = isoNow();

      await syncV2Push(
        makeReq({
          userId: "u-fb-tomb",
          body: {
            ops: [
              {
                table: "finyk_budgets",
                op: "insert" as const,
                row: {
                  id,
                  user_id: "u-fb-tomb",
                  data_json: { categoryId: "food", limit: 1000 },
                },
                client_ts: t1,
                idempotency_key: "fb-tomb-insert",
              },
            ],
          },
        }),
        makeRes(),
      );

      await syncV2Push(
        makeReq({
          userId: "u-fb-tomb",
          body: {
            ops: [
              {
                table: "finyk_budgets",
                op: "delete" as const,
                row: { id, user_id: "u-fb-tomb" },
                client_ts: t2,
                idempotency_key: "fb-tomb-delete",
              },
            ],
          },
        }),
        makeRes(),
      );

      const r3 = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-fb-tomb",
          body: {
            ops: [
              {
                table: "finyk_budgets",
                op: "update" as const,
                row: {
                  id,
                  user_id: "u-fb-tomb",
                  data_json: { categoryId: "food", limit: 9999 },
                },
                client_ts: t3,
                idempotency_key: "fb-tomb-resurrect",
              },
            ],
          },
        }),
        r3,
      );
      const body = r3.body as {
        accepted: number;
        results: Array<{ status: string; reason?: string }>;
      };
      expect(body.accepted).toBe(1);
      expect(body!.results[0]!.status).toBe("applied");

      const finalRow = await testPool.query<{
        deleted_at: Date | null;
        data_json: { limit: number };
      }>(`SELECT deleted_at, data_json FROM finyk_budgets WHERE id = $1`, [id]);
      expect(finalRow!.rows[0]!.deleted_at).toBeNull();
      expect(finalRow!.rows[0]!.data_json.limit).toBe(9999);
    },
    TIMEOUT_MS,
  );

  it(
    "finyk_subscriptions: update після soft-delete воскрешає рядок (LWW) (applyFinykPerRowBlob shape, інша таблиця)",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-fs-tomb");

      const id = "70000000-0000-4000-8000-000000000002";
      const t1 = isoNow(-10_000);
      const t2 = isoNow(-5_000);
      const t3 = isoNow();

      await syncV2Push(
        makeReq({
          userId: "u-fs-tomb",
          body: {
            ops: [
              {
                table: "finyk_subscriptions",
                op: "insert" as const,
                row: {
                  id,
                  user_id: "u-fs-tomb",
                  data_json: { name: "Spotify", monthly: 199 },
                },
                client_ts: t1,
                idempotency_key: "fs-tomb-insert",
              },
            ],
          },
        }),
        makeRes(),
      );

      await syncV2Push(
        makeReq({
          userId: "u-fs-tomb",
          body: {
            ops: [
              {
                table: "finyk_subscriptions",
                op: "delete" as const,
                row: { id, user_id: "u-fs-tomb" },
                client_ts: t2,
                idempotency_key: "fs-tomb-delete",
              },
            ],
          },
        }),
        makeRes(),
      );

      const r3 = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-fs-tomb",
          body: {
            ops: [
              {
                table: "finyk_subscriptions",
                op: "update" as const,
                row: {
                  id,
                  user_id: "u-fs-tomb",
                  data_json: { name: "Spotify", monthly: 999 },
                },
                client_ts: t3,
                idempotency_key: "fs-tomb-resurrect",
              },
            ],
          },
        }),
        r3,
      );
      const body = r3.body as {
        accepted: number;
        results: Array<{ status: string; reason?: string }>;
      };
      expect(body.accepted).toBe(1);
      expect(body!.results[0]!.status).toBe("applied");

      const finalRow = await testPool.query<{
        deleted_at: Date | null;
        data_json: { monthly: number };
      }>(
        `SELECT deleted_at, data_json FROM finyk_subscriptions WHERE id = $1`,
        [id],
      );
      expect(finalRow!.rows[0]!.deleted_at).toBeNull();
      expect(finalRow!.rows[0]!.data_json.monthly).toBe(999);
    },
    TIMEOUT_MS,
  );
});

describe("syncV2Push: op='increment' engine-level gate (PR #042a)", () => {
  // Stage 5 / PR #042a: engine-level gate відхиляє `op='increment'` для
  // таблиць поза `INCREMENT_OP_SUPPORTED_TABLES` із
  // `reason='op_not_supported'` ще до apply-fn-у. PR #042b опт-інив
  // `routine_streaks` у whitelist, тому регресійний тест gate-у тепер
  // тримається на `routine_entries` — kind для неї так і лишається
  // protocol-only (per-row LWW семантично несумісна з PN-counter-ом).

  it(
    "відхиляє op='increment' для не-whitelisted таблиці з engine-level reason='op_not_supported'",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-incr-1");

      // Засіваємо існуючий routine_entries ряд щоб переконатися, що
      // engine-gate спрацьовує до DML — soft-delete-ний deleted_at
      // після push має лишитись NULL, а не оновитись.
      const ts = isoNow();
      const id = "44444444-4444-4444-4444-444444444444";
      await testPool.query(
        `INSERT INTO routine_entries
           (id, user_id, name, completed_at)
         VALUES ($1, $2, $3, $4)`,
        [id, "u-incr-1", "stretch", ts],
      );

      const pushRes = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-incr-1",
          body: {
            ops: [
              {
                table: "routine_entries",
                op: "increment",
                row: {
                  id,
                  user_id: "u-incr-1",
                  delta: 1,
                },
                client_ts: ts,
                idempotency_key: "incr-1",
              },
            ],
          },
        }),
        pushRes,
      );

      expect(pushRes.statusCode).toBe(200);
      const body = pushRes.body as {
        accepted: number;
        results: Array<{ status: string; reason?: string }>;
      };
      // Накопичений counter не зайшов: gate спрацював до apply-fn-у.
      expect(body.accepted).toBe(0);
      expect(body!.results[0]!.status).toBe("rejected");
      expect(body!.results[0]!.reason).toBe("op_not_supported");

      // Рядок не торкнули.
      const row = await testPool.query<{ deleted_at: Date | null }>(
        `SELECT deleted_at FROM routine_entries WHERE id = $1`,
        [id],
      );
      expect(row!.rows[0]!.deleted_at).toBeNull();

      // sync_op_log запис створено зі status='rejected' +
      // reject_reason='op_not_supported' — щоб RED-dashboard бачив
      // protocol-level reject окремою категорією.
      const log = await testPool.query<{
        status: string;
        reject_reason: string | null;
        op: string;
      }>(
        `SELECT status, reject_reason, op FROM sync_op_log
          WHERE user_id = $1 AND idempotency_key = $2`,
        ["u-incr-1", "incr-1"],
      );
      expect(log.rows.length).toBe(1);
      expect(log!.rows[0]!.status).toBe("rejected");
      expect(log!.rows[0]!.reject_reason).toBe("op_not_supported");
      expect(log!.rows[0]!.op).toBe("increment");
    },
    TIMEOUT_MS,
  );

  it(
    "не регресить supported op-kinds (insert/update/delete) на тій самій таблиці",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-incr-2");

      // LWW-guard для routine_streaks порівнює `MAX(client_ts) >= clientTs`
      // (tie → lww_conflict; та сама семантика була і в монолітному движку
      // до декомпозиції). Update тому МУСИТЬ нести строго новіший
      // client_ts за insert — перший реальний прогін suite (audit
      // 2026-06-11 ws-04) зловив, що тест слав однаковий ts і другий op
      // коректно відкидався движком.
      const ts = isoNow();
      const tsLater = isoNow(1_000);
      const pushRes = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-incr-2",
          body: {
            ops: [
              {
                table: "routine_streaks",
                op: "insert",
                row: {
                  user_id: "u-incr-2",
                  current_streak: 0,
                  longest_streak: 0,
                  last_completed_at: ts,
                },
                client_ts: ts,
                idempotency_key: "incr-2-insert",
              },
              {
                table: "routine_streaks",
                op: "update",
                row: {
                  user_id: "u-incr-2",
                  current_streak: 1,
                  longest_streak: 1,
                  last_completed_at: tsLater,
                },
                client_ts: tsLater,
                idempotency_key: "incr-2-update",
              },
            ],
          },
        }),
        pushRes,
      );

      const body = pushRes.body as {
        accepted: number;
        results: Array<{ status: string; reason?: string }>;
      };
      expect(body.accepted).toBe(2);
      expect(body.results.map((r) => r.status)).toEqual(["applied", "applied"]);
    },
    TIMEOUT_MS,
  );
});

describe("syncV2Push: routine_streaks PN-counter apply-fn (PR #042b)", () => {
  // Stage 5 / PR #042b: `routine_streaks` опт-іниться у
  // `INCREMENT_OP_SUPPORTED_TABLES`, apply-fn консумує `delta`-payload
  // через атомарний `INSERT … ON CONFLICT DO UPDATE SET current_streak
  // = current_streak + delta` (з clamp-ом до MAX(0, …) + monotonic
  // longest_streak GREATEST). Тести фіксують CRDT-семантику: дві
  // конкурентні toggle-ops від різних пристроїв накопичуються
  // деtermіністично, а не перетирають одна одну (LWW-проблема, яка
  // мотивувала PR #042 у roadmap).

  it(
    "increment з порожньої таблиці створює рядок із current_streak = max(0, delta)",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-pn-empty");

      const ts = isoNow();
      const pushRes = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-pn-empty",
          body: {
            ops: [
              {
                table: "routine_streaks",
                op: "increment",
                row: { user_id: "u-pn-empty", delta: 1 },
                client_ts: ts,
                idempotency_key: "pn-empty-1",
              },
            ],
          },
        }),
        pushRes,
      );

      const body = pushRes.body as {
        accepted: number;
        results: Array<{ status: string; reason?: string }>;
      };
      expect(body.accepted).toBe(1);
      expect(body!.results[0]!.status).toBe("applied");

      const row = await testPool.query<{
        current_streak: number;
        longest_streak: number;
      }>(
        `SELECT current_streak, longest_streak FROM routine_streaks
          WHERE user_id = $1`,
        ["u-pn-empty"],
      );
      expect(row.rows.length).toBe(1);
      expect(row!.rows[0]!.current_streak).toBe(1);
      expect(row!.rows[0]!.longest_streak).toBe(1);
    },
    TIMEOUT_MS,
  );

  it(
    "два конкурентні increment-и (delta=+1 кожен) накопичуються до 2 — CRDT, без LWW-перетирання",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-pn-concur");

      // Симуляція: пристрій A і пристрій B обидва зробили toggle на
      // одному й тому ж таймстемпі (clock-collision), кожен надсилає
      // власну ор-ку. Під старим LWW-протоколом одна перетерла б іншу
      // (insert update update would lose toggle), під PN-counter
      // обидві durably накопичуються.
      const ts = isoNow();
      const pushRes = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-pn-concur",
          body: {
            ops: [
              {
                table: "routine_streaks",
                op: "increment",
                row: { user_id: "u-pn-concur", delta: 1 },
                client_ts: ts,
                idempotency_key: "pn-concur-A",
              },
              {
                table: "routine_streaks",
                op: "increment",
                row: { user_id: "u-pn-concur", delta: 1 },
                client_ts: ts,
                idempotency_key: "pn-concur-B",
              },
            ],
          },
        }),
        pushRes,
      );

      const body = pushRes.body as {
        accepted: number;
        results: Array<{ status: string; reason?: string }>;
      };
      expect(body.accepted).toBe(2);
      expect(body.results.map((r) => r.status)).toEqual(["applied", "applied"]);

      const row = await testPool.query<{
        current_streak: number;
        longest_streak: number;
      }>(
        `SELECT current_streak, longest_streak FROM routine_streaks
          WHERE user_id = $1`,
        ["u-pn-concur"],
      );
      expect(row!.rows[0]!.current_streak).toBe(2);
      expect(row!.rows[0]!.longest_streak).toBe(2);
    },
    TIMEOUT_MS,
  );

  it(
    "decrement (delta=-1) на counter > 0 зменшує current_streak, але longest_streak лишається max",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-pn-dec");

      // Засіюємо існуючий рядок: current=5, longest=5.
      await testPool.query(
        `INSERT INTO routine_streaks (user_id, current_streak, longest_streak)
         VALUES ($1, 5, 5)`,
        ["u-pn-dec"],
      );

      const ts = isoNow();
      const pushRes = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-pn-dec",
          body: {
            ops: [
              {
                table: "routine_streaks",
                op: "increment",
                row: { user_id: "u-pn-dec", delta: -1 },
                client_ts: ts,
                idempotency_key: "pn-dec-1",
              },
            ],
          },
        }),
        pushRes,
      );

      expect((pushRes.body as { accepted: number }).accepted).toBe(1);
      const row = await testPool.query<{
        current_streak: number;
        longest_streak: number;
      }>(
        `SELECT current_streak, longest_streak FROM routine_streaks
          WHERE user_id = $1`,
        ["u-pn-dec"],
      );
      expect(row!.rows[0]!.current_streak).toBe(4);
      // longest_streak — monotonic max, не зменшується разом із current.
      expect(row!.rows[0]!.longest_streak).toBe(5);
    },
    TIMEOUT_MS,
  );

  it(
    "decrement, що пхає current_streak < 0, clamp-иться до 0 (домен-інваріант non-negative)",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-pn-clamp");

      // current=1, longest=3 — щоб упевнитись, що longest зберігається.
      await testPool.query(
        `INSERT INTO routine_streaks (user_id, current_streak, longest_streak)
         VALUES ($1, 1, 3)`,
        ["u-pn-clamp"],
      );

      const ts = isoNow();
      const pushRes = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-pn-clamp",
          body: {
            ops: [
              {
                table: "routine_streaks",
                op: "increment",
                row: { user_id: "u-pn-clamp", delta: -5 },
                client_ts: ts,
                idempotency_key: "pn-clamp-1",
              },
            ],
          },
        }),
        pushRes,
      );

      expect((pushRes.body as { accepted: number }).accepted).toBe(1);
      const row = await testPool.query<{
        current_streak: number;
        longest_streak: number;
      }>(
        `SELECT current_streak, longest_streak FROM routine_streaks
          WHERE user_id = $1`,
        ["u-pn-clamp"],
      );
      // 1 + (-5) = -4 → clamped to 0; UI завжди бачить non-negative streak.
      expect(row!.rows[0]!.current_streak).toBe(0);
      expect(row!.rows[0]!.longest_streak).toBe(3);
    },
    TIMEOUT_MS,
  );

  it(
    "missing delta → reason='missing_delta'",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-pn-missing");

      const ts = isoNow();
      const pushRes = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-pn-missing",
          body: {
            ops: [
              {
                table: "routine_streaks",
                op: "increment",
                row: { user_id: "u-pn-missing" },
                client_ts: ts,
                idempotency_key: "pn-missing-1",
              },
            ],
          },
        }),
        pushRes,
      );

      const body = pushRes.body as {
        accepted: number;
        results: Array<{ status: string; reason?: string }>;
      };
      expect(body.accepted).toBe(0);
      expect(body!.results[0]!.status).toBe("rejected");
      expect(body!.results[0]!.reason).toBe("missing_delta");
    },
    TIMEOUT_MS,
  );

  it(
    "invalid delta (non-integer / non-finite / >MAX_ABS) → reason='invalid_delta'",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-pn-invalid");

      const ts = isoNow();
      const pushRes = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-pn-invalid",
          body: {
            ops: [
              {
                table: "routine_streaks",
                op: "increment",
                row: { user_id: "u-pn-invalid", delta: 1.5 },
                client_ts: ts,
                idempotency_key: "pn-invalid-fraction",
              },
              {
                table: "routine_streaks",
                op: "increment",
                row: { user_id: "u-pn-invalid", delta: "1" },
                client_ts: ts,
                idempotency_key: "pn-invalid-string",
              },
              {
                table: "routine_streaks",
                op: "increment",
                row: { user_id: "u-pn-invalid", delta: 100_000 },
                client_ts: ts,
                idempotency_key: "pn-invalid-toolarge",
              },
            ],
          },
        }),
        pushRes,
      );

      const body = pushRes.body as {
        accepted: number;
        results: Array<{ status: string; reason?: string }>;
      };
      expect(body.accepted).toBe(0);
      expect(body.results.map((r) => r.reason)).toEqual([
        "invalid_delta",
        "invalid_delta",
        "invalid_delta",
      ]);

      // Жоден поганий push не створив рядка.
      const row = await testPool.query<{ count: string }>(
        `SELECT COUNT(*)::text AS count FROM routine_streaks WHERE user_id = $1`,
        ["u-pn-invalid"],
      );
      expect(Number(row!.rows[0]!.count)).toBe(0);
    },
    TIMEOUT_MS,
  );

  it(
    "increment не блокується LWW-guard-ом проти попереднього insert із вищим client_ts",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-pn-lww");

      // Спершу insert з ts1, потім increment з ts0 (раніше за ts1).
      // Insert/update LWW-guard відкинув би старіший update, але
      // increment-у LWW не стосується (він чіпає тільки `op<>'increment'`
      // суб-сет op-log-у). Це фіксує семантику: PN-counter durably
      // накопичує, навіть якщо клієнт замість insert-а зразу шле
      // increment з clock skew.
      const ts1 = isoNow();
      const ts0 = isoNow(-60_000);

      const pushIns = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-pn-lww",
          body: {
            ops: [
              {
                table: "routine_streaks",
                op: "insert",
                row: {
                  user_id: "u-pn-lww",
                  current_streak: 3,
                  longest_streak: 3,
                  last_completed_at: ts1,
                },
                client_ts: ts1,
                idempotency_key: "pn-lww-ins",
              },
            ],
          },
        }),
        pushIns,
      );
      expect((pushIns.body as { accepted: number }).accepted).toBe(1);

      const pushInc = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-pn-lww",
          body: {
            ops: [
              {
                table: "routine_streaks",
                op: "increment",
                row: { user_id: "u-pn-lww", delta: 1 },
                client_ts: ts0,
                idempotency_key: "pn-lww-inc",
              },
            ],
          },
        }),
        pushInc,
      );
      const incBody = pushInc.body as {
        accepted: number;
        results: Array<{ status: string; reason?: string }>;
      };
      expect(incBody.accepted).toBe(1);
      expect(incBody!.results[0]!.status).toBe("applied");

      const row = await testPool.query<{ current_streak: number }>(
        `SELECT current_streak FROM routine_streaks WHERE user_id = $1`,
        ["u-pn-lww"],
      );
      expect(row!.rows[0]!.current_streak).toBe(4);
    },
    TIMEOUT_MS,
  );

  it(
    "increment з payload-у іншого юзера (user_id mismatch) reject-нуто з 'user_id_mismatch'",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-pn-mismatch");

      const ts = isoNow();
      const pushRes = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-pn-mismatch",
          body: {
            ops: [
              {
                table: "routine_streaks",
                op: "increment",
                row: { user_id: "someone-else", delta: 1 },
                client_ts: ts,
                idempotency_key: "pn-mismatch-1",
              },
            ],
          },
        }),
        pushRes,
      );

      const body = pushRes.body as {
        accepted: number;
        results: Array<{ status: string; reason?: string }>;
      };
      expect(body.accepted).toBe(0);
      expect(body!.results[0]!.reason).toBe("user_id_mismatch");
    },
    TIMEOUT_MS,
  );
});

describe("cross-user isolation — PR-T07", () => {
  it(
    "user B pull (since=0) does NOT return user A's ops",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-cu-isol-a");
      await ensureUser("u-cu-isol-b");

      const ts = isoNow();
      // User A pushes a routine_entry.
      const pushRes = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-cu-isol-a",
          body: {
            ops: [
              {
                table: "routine_entries",
                op: "insert" as const,
                row: {
                  id: "c0000001-0001-0001-0001-000000000001",
                  user_id: "u-cu-isol-a",
                  name: "user A exclusive habit",
                  completed_at: ts,
                },
                client_ts: ts,
                idempotency_key: "cu-isol-a-push-1",
              },
            ],
          },
        }),
        pushRes,
      );
      expect((pushRes.body as { accepted: number }).accepted).toBe(1);

      // User B pulls from the beginning — must see zero ops.
      const pullRes = makeRes();
      await syncV2Pull(
        makeReq({ userId: "u-cu-isol-b", query: { since: 0 } }),
        pullRes,
      );

      expect(pullRes.statusCode).toBe(200);
      const pullBody = pullRes.body as {
        ops: unknown[];
        next_cursor: number | null;
      };
      expect(pullBody.ops).toHaveLength(0);
      expect(pullBody.next_cursor).toBeNull();
    },
    TIMEOUT_MS,
  );

  it(
    "two devices same user — push device1, pull device2 sees ops",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-cu-twodev");

      const ts = isoNow();
      const pushRes = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-cu-twodev",
          body: {
            ops: [
              {
                table: "routine_entries",
                op: "insert" as const,
                row: {
                  id: "c0000002-0002-0002-0002-000000000002",
                  user_id: "u-cu-twodev",
                  name: "cross-device habit",
                  completed_at: ts,
                },
                client_ts: ts,
                idempotency_key: "cu-twodev-push-1",
              },
            ],
          },
          headers: { "x-origin-device-id": "dev-alpha" },
        }),
        pushRes,
      );
      expect((pushRes.body as { accepted: number }).accepted).toBe(1);

      // Pull from a different device — ops from dev-alpha must be visible.
      const pullRes = makeRes();
      await syncV2Pull(
        makeReq({
          userId: "u-cu-twodev",
          query: { since: 0 },
          headers: { "x-origin-device-id": "dev-beta" },
        }),
        pullRes,
      );

      expect(pullRes.statusCode).toBe(200);
      const pullBody = pullRes.body as {
        ops: Array<{ id: number; row: { name: string } }>;
        next_cursor: number | null;
      };
      expect(pullBody.ops).toHaveLength(1);
      expect(pullBody.ops[0]!.row.name).toBe("cross-device habit");
      // Hard Rule #1 — bigint coerced to number.
      expect(typeof pullBody.ops[0]!.id).toBe("number");
    },
    TIMEOUT_MS,
  );

  it(
    "replay after truncate op-log only — LWW guard prevents duplicate row even without idempotency state",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-cu-replay");

      const ts = isoNow();
      const op = {
        table: "routine_entries",
        op: "insert" as const,
        row: {
          id: "c0000003-0003-0003-0003-000000000003",
          user_id: "u-cu-replay",
          name: "replay test habit",
          completed_at: ts,
        },
        client_ts: ts,
        idempotency_key: "cu-replay-key-1",
      };

      // First push — must apply cleanly.
      const r1 = makeRes();
      await syncV2Push(
        makeReq({ userId: "u-cu-replay", body: { ops: [op] } }),
        r1,
      );
      expect((r1.body as { accepted: number }).accepted).toBe(1);

      // Confirm the routine_entry row exists.
      const before = await testPool.query<{ c: string }>(
        `SELECT COUNT(*)::text AS c FROM routine_entries WHERE user_id = $1`,
        ["u-cu-replay"],
      );
      expect(Number(before!.rows[0]!.c)).toBe(1);

      // Simulate op-log loss (e.g. manual TRUNCATE or disaster recovery).
      // routine_entries is intentionally NOT truncated — only the op-log.
      await testPool.query(
        `TRUNCATE sync_op_log, sync_audit_log RESTART IDENTITY CASCADE`,
      );

      // Replay: same op, same client_ts. The idempotency_key is no longer in
      // the log, so the engine proceeds to applyFn. applyFn finds the existing
      // row with updated_at == clientTs → LWW guard rejects with lww_conflict.
      const r2 = makeRes();
      await syncV2Push(
        makeReq({ userId: "u-cu-replay", body: { ops: [op] } }),
        r2,
      );
      const r2Body = r2.body as {
        accepted: number;
        results: Array<{ status: string; reason?: string }>;
      };
      expect(r2Body.accepted).toBe(0);
      expect(r2Body!.results[0]!.reason).toBe("lww_conflict");

      // Data is intact — still exactly one row, no phantom duplicate.
      const after = await testPool.query<{ c: string }>(
        `SELECT COUNT(*)::text AS c FROM routine_entries WHERE user_id = $1`,
        ["u-cu-replay"],
      );
      expect(Number(after!.rows[0]!.c)).toBe(1);
    },
    TIMEOUT_MS,
  );

  it(
    "push op with row.user_id ≠ session user → rejected for routine_entries (not only increment)",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-cu-xuser-sess");
      await ensureUser("u-cu-xuser-other");

      const ts = isoNow();
      const pushRes = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-cu-xuser-sess",
          body: {
            ops: [
              {
                table: "routine_entries",
                op: "insert" as const,
                row: {
                  id: "c0000004-0004-0004-0004-000000000004",
                  user_id: "u-cu-xuser-other",
                  name: "should be rejected",
                  completed_at: ts,
                },
                client_ts: ts,
                idempotency_key: "cu-xuser-1",
              },
            ],
          },
        }),
        pushRes,
      );

      const body = pushRes.body as {
        accepted: number;
        results: Array<{ status: string; reason?: string }>;
      };
      expect(body.accepted).toBe(0);
      expect(body!.results[0]!.status).toBe("rejected");
      expect(body!.results[0]!.reason).toBe("user_id_mismatch");

      // Confirm no phantom row was written for the other user.
      const count = await testPool.query<{ c: string }>(
        `SELECT COUNT(*)::text AS c FROM routine_entries WHERE user_id = $1`,
        ["u-cu-xuser-other"],
      );
      expect(Number(count!.rows[0]!.c)).toBe(0);
    },
    TIMEOUT_MS,
  );
});

// ---------------------------------------------------------------------
// nutrition_goal_periods — append-only журнал цілей КБЖВ
// (W1-KBJU-APPEND, СТАДІЯ 1).
//
// Що доводить цей лейн: `goal-period-insert` реально проходить УВЕСЬ
// серверний шлях — push → OP_LOG_TABLE_REGISTRY → apply → рядок у PG →
// pull на іншому пристрої. Не «хендлер викликається», а «сходинка
// доїжджає». Плюс два інваріанти, які легко втратити рефакторингом:
// повторна доставка не подвоює сходинку, а дві зміни цілі з двох
// пристроїв дають ДВІ сходинки, а не «останній виграв».
//
// ЧЕСНЕ ОБМЕЖЕННЯ (те саме, що в routine- і pantry-лейнах вище): drain
// клієнтського outbox сюди НЕ входить — він живе у web/mobile. Відома
// знахідка по finyk (клієнт не шле жодного запиту, 4 операції висять у
// черзі) стосується СПІЛЬНОГО рушія, тож цей тест лишається зеленим,
// навіть якщо на клієнті push мовчить. Отже: цей PR доводить, що СЕРВЕР
// готовий приймати сходинки; він НЕ доводить, що крос-девайсова
// збіжність історії цілей уже працює у користувача.
//
// Стадія 1 від цього не залежить за побудовою: клієнт пише в локальний
// SQLite і читає звідти, серверна таблиця — дзеркало для крос-девайсу і
// бекапу, а цілі на екранах і далі беруться з `nutrition_prefs`.
// ---------------------------------------------------------------------
describe("syncV2Push: nutrition_goal_periods (W1-KBJU-APPEND стадія 1)", () => {
  // Детермінований клієнтський id — не UUID. Саме він робить повторну
  // доставку no-op-ом замість другої сходинки з тими самими числами.
  const PERIOD_ID = "gp::2026-07-25::1800:140:55:180:2500::device-A";

  function clientShapedRow(
    overrides: Record<string, unknown> = {},
  ): Record<string, unknown> {
    return {
      id: PERIOD_ID,
      user_id: "u-goal-periods",
      effective_from: "2026-07-25",
      kcal: 1800,
      protein_g: 140,
      fat_g: 55,
      carbs_g: 180,
      water_ml: 2500,
      origin: "manual",
      created_at: "2026-07-25T07:00:00.000Z",
      ...overrides,
    };
  }

  it(
    "insert проходить push → apply → PG-рядок → pull на іншому пристрої",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-goal-periods");

      const pushRes = makeRes();
      await syncV2Push(
        makeReq({
          userId: "u-goal-periods",
          body: {
            ops: [
              {
                table: "nutrition_goal_periods",
                op: "insert" as const,
                row: clientShapedRow(),
                client_ts: isoNow(),
                idempotency_key: "goal-period-1",
              },
            ],
          },
          headers: { "x-origin-device-id": "device-A" },
        }),
        pushRes,
      );

      expect(pushRes.statusCode).toBe(200);
      expect(
        (pushRes.body as { results: Array<{ status: string }> }).results[0]!
          .status,
      ).toBe("applied");

      const rows = await testPool.query(
        `SELECT id, effective_from, kcal, protein_g, fat_g, carbs_g,
                water_ml, origin, deleted_at
           FROM nutrition_goal_periods WHERE user_id = $1`,
        ["u-goal-periods"],
      );
      expect(rows.rows).toHaveLength(1);
      expect(rows.rows[0]).toMatchObject({
        id: PERIOD_ID,
        effective_from: "2026-07-25",
        kcal: 1800,
        water_ml: 2500,
        origin: "manual",
        deleted_at: null,
      });
      // Hard Rule #1: INTEGER/REAL приїжджають як `number`, не як рядок.
      expect(typeof rows.rows[0]!.kcal).toBe("number");
      expect(typeof rows.rows[0]!.protein_g).toBe("number");

      const pullRes = makeRes();
      await syncV2Pull(
        makeReq({
          userId: "u-goal-periods",
          query: { since: 0 },
          headers: { "x-origin-device-id": "device-B" },
        }),
        pullRes,
      );
      const pulled = (
        pullRes.body as {
          ops: Array<{ table: string; row: Record<string, unknown> }>;
        }
      ).ops;
      expect(pulled).toHaveLength(1);
      expect(pulled[0]!.table).toBe("nutrition_goal_periods");
      expect(pulled[0]!.row["id"]).toBe(PERIOD_ID);
    },
    TIMEOUT_MS,
  );

  it(
    "дві зміни цілі з двох пристроїв дають ДВІ сходинки, не lww_conflict",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-goal-periods");

      // Телефон у вівторок 2200, ноутбук у четвер 1800 — це історія, а
      // не конфлікт. Сусідній `nutrition_prefs` тут залишив би одну.
      const devices = [
        {
          device: "device-phone",
          row: clientShapedRow({
            id: "gp::2026-07-21::2200",
            effective_from: "2026-07-21",
            kcal: 2200,
          }),
        },
        {
          device: "device-desktop",
          row: clientShapedRow({
            id: "gp::2026-07-23::1800",
            effective_from: "2026-07-23",
            kcal: 1800,
          }),
        },
      ];

      for (const [i, d] of devices.entries()) {
        const res = makeRes();
        await syncV2Push(
          makeReq({
            userId: "u-goal-periods",
            body: {
              ops: [
                {
                  table: "nutrition_goal_periods",
                  op: "insert" as const,
                  row: d.row,
                  client_ts: isoNow(),
                  idempotency_key: `goal-race-${i}`,
                },
              ],
            },
            headers: { "x-origin-device-id": d.device },
          }),
          res,
        );
        const result = (
          res.body as { results: Array<{ status: string; reason?: string }> }
        ).results[0]!;
        expect(result.status).toBe("applied");
        expect(result.reason).toBeUndefined();
      }

      const rows = await testPool.query<{ effective_from: string }>(
        `SELECT effective_from FROM nutrition_goal_periods
          WHERE user_id = $1 ORDER BY effective_from`,
        ["u-goal-periods"],
      );
      expect(rows.rows.map((r) => r.effective_from)).toEqual([
        "2026-07-21",
        "2026-07-23",
      ]);
    },
    TIMEOUT_MS,
  );

  it(
    "повторна доставка того самого push-а НЕ подвоює сходинку",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-goal-periods");

      for (const key of ["goal-dup-a", "goal-dup-b"]) {
        const res = makeRes();
        await syncV2Push(
          makeReq({
            userId: "u-goal-periods",
            body: {
              ops: [
                {
                  table: "nutrition_goal_periods",
                  op: "insert" as const,
                  row: clientShapedRow(),
                  client_ts: isoNow(),
                  // РІЗНІ idempotency-ключі: дедуплікацію робить саме
                  // детермінований `id` + ON CONFLICT, а не op-log.
                  idempotency_key: key,
                },
              ],
            },
            headers: { "x-origin-device-id": "device-A" },
          }),
          res,
        );
        expect(
          (res.body as { results: Array<{ status: string }> }).results[0]!
            .status,
        ).toBe("applied");
      }

      const count = await testPool.query<{ c: string }>(
        `SELECT COUNT(*)::text AS c FROM nutrition_goal_periods
          WHERE user_id = $1`,
        ["u-goal-periods"],
      );
      expect(Number(count.rows[0]!.c)).toBe(1);
    },
    TIMEOUT_MS,
  );

  it(
    "op='update' відхиляється, сходинка лишається недоторканою",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-goal-periods");

      const ops: Array<{ op: "insert" | "update"; kcal: number }> = [
        { op: "insert", kcal: 1800 },
        { op: "update", kcal: 240 },
      ];
      const expected = ["applied", "rejected"];

      for (const [i, o] of ops.entries()) {
        const res = makeRes();
        await syncV2Push(
          makeReq({
            userId: "u-goal-periods",
            body: {
              ops: [
                {
                  table: "nutrition_goal_periods",
                  op: o.op,
                  row: clientShapedRow({ kcal: o.kcal }),
                  client_ts: isoNow(),
                  idempotency_key: `goal-append-${i}`,
                },
              ],
            },
            headers: { "x-origin-device-id": "device-A" },
          }),
          res,
        );
        const result = (
          res.body as { results: Array<{ status: string; reason?: string }> }
        ).results[0]!;
        expect(result.status).toBe(expected[i]);
        if (o.op === "update") {
          expect(result.reason).toBe("append_only_violation");
        }
      }

      // Тіло сходинки не переписане — 1800, а не помилкові 240.
      const rows = await testPool.query<{ kcal: number }>(
        `SELECT kcal FROM nutrition_goal_periods WHERE user_id = $1`,
        ["u-goal-periods"],
      );
      expect(rows.rows).toHaveLength(1);
      expect(rows.rows[0]!.kcal).toBe(1800);
    },
    TIMEOUT_MS,
  );
});

// ── Вотермарк транзакцій (міграція 147) ─────────────────────────────────────
//
// `id` — BIGSERIAL: видається на INSERT, видимий на COMMIT. Довга транзакція
// (імпорт виписки) бере менший `id`, коротка push-транзакція більший і
// комітиться першою. Без вотермарку pull віддавав короткий оп, клієнт
// просував курсор за нього, і оп довгої транзакції після COMMIT під
// `id > курсор` не потрапляв уже ніколи.
describe("syncV2Pull — вотермарк транзакцій (міграція 147)", () => {
  it(
    "не дає курсору перескочити оп довгої транзакції, закоміченої пізніше",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser("u-watermark");

      const pull = async (since: number) => {
        const res = makeRes();
        await syncV2Pull(
          makeReq({
            userId: "u-watermark",
            query: { since },
            headers: { "x-origin-device-id": "device-B" },
          }),
          res,
        );
        expect(res.statusCode).toBe(200);
        const body = res.body as {
          ops: Array<{ id: number }>;
          held_back?: boolean;
        };
        return { ids: body.ops.map((o) => o.id), heldBack: body.held_back };
      };

      const long = await testPool.connect();
      try {
        await long.query("BEGIN");
        const inserted = await long.query<{ id: string }>(
          `INSERT INTO sync_op_log
             (user_id, idempotency_key, table_name, op, row, client_ts,
              status, origin_device_id)
           VALUES ('u-watermark', 'import-1', 'routine_entries', 'insert',
                   '{}'::jsonb, NOW(), 'applied', 'server')
           RETURNING id`,
        );
        const longId = Number(inserted.rows[0]!.id);

        const ts = isoNow();
        const pushRes = makeRes();
        await syncV2Push(
          makeReq({
            userId: "u-watermark",
            body: {
              ops: [
                {
                  table: "routine_entries",
                  op: "insert" as const,
                  row: {
                    id: "44444444-4444-4444-4444-444444444444",
                    user_id: "u-watermark",
                    name: "phone push",
                    completed_at: ts,
                  },
                  client_ts: ts,
                  idempotency_key: "phone-1",
                },
              ],
            },
            headers: { "x-origin-device-id": "device-A" },
          }),
          pushRes,
        );
        expect(pushRes.statusCode).toBe(200);
        const shortId = (pushRes.body as { last_op_id: number }).last_op_id;
        expect(shortId).toBeGreaterThan(longId);

        // Довга транзакція ще відкрита: короткий оп вже закомічений, але
        // pull його не віддає, бо він новіший за найстарішу активну.
        const first = await pull(0);
        expect(first.ids).not.toContain(shortId);
        expect(first.heldBack).toBe(true);
        const cursor = Math.max(0, ...first.ids);

        await long.query("COMMIT");

        // Клієнт тягне від свого курсора, як справжній: мусить отримати обидва.
        const second = await pull(cursor);
        expect(second.ids).toEqual([longId, shortId]);
        expect(second.heldBack).toBeUndefined();
      } finally {
        await long.query("ROLLBACK").catch(() => {});
        long.release();
      }
    },
    TIMEOUT_MS,
  );
});

// ── Advisory-лок оп-логу (аудит data-12) ────────────────────────────────────
//
// Вотермарк `tx_id < xmin` не закриває зворотний випадок: транзакція зі
// СТАРШИМ xid комітиться першою, поки молодша (з меншим `id`) ще відкрита.
// Рядки старшої видимі, курсор = max(id) стрибає, оп-и молодшої не
// повертаються ніколи. Лок на користувача не дає id чергуватись.
describe("sync_op_log — per-user advisory lock (data-12)", () => {
  const USER = "u-oplock";

  const op = (key: string) => ({
    idempotencyKey: key,
    op: "insert" as const,
    row: { id: key, user_id: USER },
    clientTs: new Date(),
  });

  const pullIds = async (since: number): Promise<number[]> => {
    const res = makeRes();
    await syncV2Pull(
      makeReq({
        userId: USER,
        query: { since },
        headers: { "x-origin-device-id": "device-reader" },
      }),
      res,
    );
    expect(res.statusCode).toBe(200);
    return (res.body as { ops: Array<{ id: number }> }).ops.map((o) => o.id);
  };

  /** Є бекенд, що чекає на advisory-лок. */
  const advisoryWaiters = async (): Promise<number> => {
    const r = await testPool!.query<{ n: string }>(
      `SELECT count(*) AS n FROM pg_stat_activity
        WHERE datname = current_database()
          AND wait_event_type = 'Lock' AND wait_event = 'advisory'`,
    );
    return Number(r.rows[0]!.n);
  };

  it(
    "старший xid комітиться першим, молодший з меншим id ще відкритий: читач не губить оп молодшого",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser(USER);

      const a = await testPool.connect();
      const b = await testPool.connect();
      try {
        // A бере xid ПЕРШОЮ (старший), але пише в журнал пізніше за B.
        await a.query("BEGIN");
        await a.query("SELECT pg_current_xact_id()");

        await b.query("BEGIN");
        await lockUserSyncOpLog(b, USER);
        await emitServerSyncOps(b, USER, "routine_entries", [op("b-op")]);

        let aDone = false;
        const aRun = (async () => {
          await lockUserSyncOpLog(a, USER);
          await emitServerSyncOps(a, USER, "routine_entries", [op("a-op")]);
          await a.query("COMMIT");
          aDone = true;
        })();

        // Дочекатися усталеного стану: з локом A стає в чергу за B, без
        // нього комітиться одразу (тоді читач нижче бачить лише оп A, його
        // курсор перескакує id опа B, і фінальна перевірка падає).
        await vi.waitFor(
          async () => {
            if (!aDone && (await advisoryWaiters()) === 0) {
              throw new Error("A ні не чекає на лок, ні не завершилась");
            }
          },
          { timeout: 5_000, interval: 25 },
        );

        // Читач пулить у вікні між комітами й рухає курсор.
        const seen = new Set<number>();
        let cursor = 0;
        const poll = async () => {
          for (const id of await pullIds(cursor)) seen.add(id);
          cursor = Math.max(cursor, ...seen);
        };
        await poll();

        await b.query("COMMIT");
        await aRun;
        await poll();

        const all = await testPool.query<{ id: string; k: string }>(
          `SELECT id, idempotency_key AS k FROM sync_op_log
            WHERE user_id = $1 ORDER BY id`,
          [USER],
        );
        expect(all.rows.map((r) => r.k)).toEqual(["b-op", "a-op"]);
        // Головна перевірка data-12: читач, що рухав курсор у вікні між
        // комітами, зрештою отримав ОБИДВА оп-и (оп B не втрачено).
        expect(
          [...seen].sort((x, y) => x - y),
          "оп B (молодший xid, нижчий id) втрачено: курсор перескочив його",
        ).toEqual(all.rows.map((r) => Number(r.id)));
      } finally {
        await a.query("ROLLBACK").catch(() => {});
        await b.query("ROLLBACK").catch(() => {});
        a.release();
        b.release();
      }
    },
    TIMEOUT_MS,
  );

  it(
    "syncV2Push бере лок одразу після BEGIN: чекає на відкриту транзакцію того ж користувача",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser(USER);

      const holder = await testPool.connect();
      try {
        await holder.query("BEGIN");
        await lockUserSyncOpLog(holder, USER);
        await emitServerSyncOps(holder, USER, "routine_entries", [
          op("holder-op"),
        ]);

        const ts = isoNow();
        const pushRes = makeRes();
        let pushDone = false;
        const push = syncV2Push(
          makeReq({
            userId: USER,
            body: {
              ops: [
                {
                  table: "routine_entries",
                  op: "insert" as const,
                  row: {
                    id: "55555555-5555-5555-5555-555555555555",
                    user_id: USER,
                    name: "push after holder",
                    completed_at: ts,
                  },
                  client_ts: ts,
                  idempotency_key: "push-after-holder",
                },
              ],
            },
            headers: { "x-origin-device-id": "device-A" },
          }),
          pushRes,
        ).then(() => {
          pushDone = true;
        });

        await vi.waitFor(
          async () => {
            if (!pushDone && (await advisoryWaiters()) === 0) {
              throw new Error("push ні не чекає на лок, ні не завершився");
            }
          },
          { timeout: 5_000, interval: 25 },
        );
        expect(
          pushDone,
          "push не взяв user-лок sync_op_log одразу після BEGIN",
        ).toBe(false);

        await holder.query("COMMIT");
        await push;
        expect(pushRes.statusCode).toBe(200);

        const ids = await pullIds(0);
        expect(ids).toHaveLength(2);
        expect(ids[0]).toBeLessThan(ids[1]!);
      } finally {
        await holder.query("ROLLBACK").catch(() => {});
        holder.release();
      }
    },
    TIMEOUT_MS,
  );
});

// ── Байтовий бюджет сторінки pull (ADR-0105, rel-06) ────────────────────────
//
// Бюджет рахує сам Postgres (`octet_length(row::text)` + віконна сума), тож
// мок пулу цього не покриває: потрібен реальний SQL.
describe("syncV2Pull — байтовий бюджет сторінки (ADR-0105)", () => {
  const USER = "u-pull-budget";

  const seed = async (n: number, padBytes: number) => {
    for (let i = 0; i < n; i++) {
      await testPool!.query(
        `INSERT INTO sync_op_log
           (user_id, idempotency_key, table_name, op, row, client_ts,
            status, origin_device_id)
         VALUES ($1, $2, 'routine_entries', 'insert',
                 jsonb_build_object('pad', repeat('x', $3::int)), NOW(),
                 'applied', 'server')`,
        [USER, `budget-${i}`, padBytes],
      );
    }
  };

  const pull = async (since: number) => {
    const res = makeRes();
    await syncV2Pull(
      makeReq({
        userId: USER,
        query: { since, limit: 500 },
        headers: { "x-origin-device-id": "device-reader" },
      }),
      res,
    );
    expect(res.statusCode).toBe(200);
    return res.body as {
      ops: Array<{ id: number }>;
      next_cursor: number | null;
    };
  };

  it(
    "обрізає за бюджетом, віддає next_cursor, один оп понад бюджет іде єдиним, прохід нічого не губить",
    async (ctx) => {
      if (!dockerAvailable || !testPool) return ctx.skip();
      await ensureUser(USER);
      const { env } = await import("../../env/env.js");
      const prev = env.SYNC_V2_PULL_MAX_BYTES;
      try {
        // 5 рядків по ~1000 байтів (+ службові ~10); бюджет 2500: префікс
        // перед третім ~2020 < 2500, перед четвертим ~3030 >= 2500.
        await seed(5, 1000);
        env.SYNC_V2_PULL_MAX_BYTES = 2500;
        const first = await pull(0);
        expect(first.ops).toHaveLength(3);
        expect(first.next_cursor).toBe(first.ops[2]!.id);

        const seen: number[] = [];
        let since = 0;
        for (let guard = 0; guard < 10; guard++) {
          const page = await pull(since);
          seen.push(...page.ops.map((o) => o.id));
          if (page.next_cursor === null) break;
          since = page.next_cursor;
        }
        expect(seen).toHaveLength(5);
        expect(new Set(seen).size).toBe(5);

        // Бюджет менший за один рядок: оп усе одно віддається, по одному.
        env.SYNC_V2_PULL_MAX_BYTES = 10;
        const tiny = await pull(0);
        expect(tiny.ops).toHaveLength(1);
        expect(tiny.next_cursor).toBe(tiny.ops[0]!.id);

        // Без тиску бюджету: під limit і без обрізання - кінець журналу.
        env.SYNC_V2_PULL_MAX_BYTES = 2_097_152;
        const all = await pull(0);
        expect(all.ops).toHaveLength(5);
        expect(all.next_cursor).toBeNull();
      } finally {
        env.SYNC_V2_PULL_MAX_BYTES = prev;
      }
    },
    TIMEOUT_MS,
  );
});
