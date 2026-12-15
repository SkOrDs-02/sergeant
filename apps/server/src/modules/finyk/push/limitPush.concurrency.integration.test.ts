/**
 * Перегони push Фініка на справжньому Postgres: вебхук, синк і прохід
 * нагадувань оцінюють ту саму людину одночасно. Інваріант один: поріг
 * (чи набір списань «завтра») дає рівно один push, поки в стелі є місце.
 *
 * Детерміновані сценарії ставлять процес A на паузу після N-го запису в
 * `push_reminder_log`, проганяють процес B до кінця і лише тоді
 * відпускають A: так видно проміжний стан, який під навантаженням
 * трапляється рідко, але трапляється.
 */
import { randomUUID } from "node:crypto";

import type pg from "pg";
import type { QueryResultRow } from "pg";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import {
  bootIntegrationHarness,
  INTEGRATION_TIMEOUT_MS,
  seedIntegrationUser,
  shutdownIntegrationHarness,
  truncateIntegrationTables,
} from "../../../test/createIntegrationApp.js";

const { sendToUserQuietly } = vi.hoisted(() => ({
  sendToUserQuietly: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../../../push/send.js", () => ({ sendToUserQuietly }));
vi.mock("../../../obs/logger.js", () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  serializeError: vi.fn((err: unknown) => ({ message: String(err) })),
}));

import { finykPushDbFromPool, type FinykPushDb } from "./db.js";
import { runFinykLimitPush } from "./limitPush.js";
import { runFinykPushSweep } from "./sweep.js";

let pool: pg.Pool;
let db: FinykPushDb;
let skipReason: string | null = null;

const USER = "finyk_push_race_user";
const ACCOUNT = "acct_uah";
// 2026-11-19 12:00 за Києвом: поза тихими годинами.
const NOON = new Date("2026-11-19T10:00:00.000Z");
// 09:00 за Києвом 19 листопада: час «завтра спишеться».
const NINE = new Date("2026-11-19T07:00:00.000Z");

beforeAll(async () => {
  try {
    const harness = await bootIntegrationHarness({ app: false });
    pool = harness.pool;
    db = finykPushDbFromPool(pool);
  } catch (err) {
    if (process.env["CI"]) throw err;
    skipReason = `Docker недоступний: ${String(err)}`;
  }
}, INTEGRATION_TIMEOUT_MS);

afterAll(async () => {
  await shutdownIntegrationHarness();
});

beforeEach(async (ctx) => {
  if (skipReason) {
    ctx.skip();
    return;
  }
  sendToUserQuietly.mockClear();
  await truncateIntegrationTables(pool);
  await seedIntegrationUser(pool, USER);
  await pool.query(
    `INSERT INTO push_devices (user_id, platform, token) VALUES ($1, 'ios', 'tok')`,
    [USER],
  );
  await pool.query(
    `INSERT INTO mono_account (user_id, mono_account_id, currency_code)
     VALUES ($1, $2, 980)`,
    [USER, ACCOUNT],
  );
});

async function seedLimit(limitUah: number): Promise<string> {
  const id = randomUUID();
  await pool.query(
    `INSERT INTO finyk_budgets (id, user_id, data_json) VALUES ($1, $2, $3::jsonb)`,
    [
      id,
      USER,
      JSON.stringify({
        type: "limit",
        categoryId: "food",
        categoryIds: ["food"],
        limit: limitUah,
        period: "month",
        createdAt: "2026-11-01T00:00:00.000Z",
      }),
    ],
  );
  return id;
}

async function spend(uah: number): Promise<void> {
  await pool.query(
    `INSERT INTO mono_transaction
       (user_id, mono_account_id, mono_tx_id, time, amount, operation_amount,
        currency_code, mcc, description, raw, source, category_slug)
     VALUES ($1, $2, $3, $4, $5, $5, 980, 5411, 'Сільпо', '{}'::jsonb,
             'webhook', 'food')`,
    [
      USER,
      ACCOUNT,
      randomUUID(),
      new Date(NOON.getTime() - 60_000),
      -uah * 100,
    ],
  );
}

async function setCap(cap: number): Promise<void> {
  await pool.query(
    `INSERT INTO user_preferences (user_id, push_daily_cap) VALUES ($1, $2)`,
    [USER, cap],
  );
}

async function seedSubscription(name: string): Promise<void> {
  await pool.query(
    `INSERT INTO finyk_subscriptions (id, user_id, data_json)
     VALUES ($1, $2, $3::jsonb)`,
    [
      randomUUID(),
      USER,
      JSON.stringify({
        name,
        billingDay: 20,
        expectedAmount: 29_900,
        currency: "UAH",
      }),
    ],
  );
}

async function logKeys(): Promise<string[]> {
  const { rows } = await pool.query<{ dedup_key: string }>(
    `SELECT dedup_key FROM push_reminder_log WHERE user_id = $1 ORDER BY dedup_key`,
    [USER],
  );
  return rows.map((r) => r.dedup_key);
}

/** БД процесу A: після `afterWrites`-го запису в журнал push стає на паузу. */
function pausingDb(afterWrites: number) {
  const base = finykPushDbFromPool(pool);
  let writes = 0;
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  let reached!: () => void;
  const paused = new Promise<void>((r) => (reached = r));
  const paused_db: FinykPushDb = {
    query: async <R extends QueryResultRow>(
      sql: string,
      params: unknown[],
      op?: string,
    ) => {
      const res = await base.query<R>(sql, params, op);
      if (
        /INSERT INTO push_reminder_log/.test(sql) &&
        ++writes === afterWrites
      ) {
        reached();
        await gate;
      }
      return res;
    },
  };
  return { db: paused_db, paused, release };
}

async function interleave<T>(
  afterWrites: number,
  runA: (db: FinykPushDb) => Promise<T>,
  runB: () => Promise<T>,
): Promise<[T, T]> {
  const a = pausingDb(afterWrites);
  const pendingA = runA(a.db);
  await Promise.race([a.paused, pendingA]);
  const outB = await runB();
  a.release();
  return [await pendingA, outB];
}

describe("push ліміту: перегони процесів", () => {
  it("стеля 1: процес без слота, що виграв поріг, не губить push (A зі слотом програв ключ)", async () => {
    await seedLimit(1000);
    await spend(900);
    await setCap(1);
    const outcomes = await interleave(
      1,
      (pausedDb) => runFinykLimitPush(pausedDb, USER, NOON, "mono_webhook"),
      () => runFinykLimitPush(db, USER, NOON, "sync"),
    );
    expect(outcomes.filter((o) => o === "sent")).toHaveLength(1);
    expect(sendToUserQuietly).toHaveBeenCalledTimes(1);
    expect(
      (await logKeys()).filter((k) => k.startsWith("push-budget-")),
    ).toHaveLength(1);
  });

  it("стрибок 70 % → 105 %: два процеси, що поділили ключі 80 і 100, шлють один push", async () => {
    const budgetId = await seedLimit(1000);
    await spend(1050);
    const outcomes = await interleave(
      2,
      (pausedDb) => runFinykLimitPush(pausedDb, USER, NOON, "mono_webhook"),
      () => runFinykLimitPush(db, USER, NOON, "sync"),
    );
    expect(outcomes.filter((o) => o === "sent")).toHaveLength(1);
    expect(sendToUserQuietly).toHaveBeenCalledTimes(1);
    const keys = await logKeys();
    expect(keys).toEqual(
      expect.arrayContaining([
        `finyk_limit_${budgetId}_2026-11_80`,
        `finyk_limit_${budgetId}_2026-11_100`,
      ]),
    );
    expect(keys.filter((k) => k.startsWith("push-budget-"))).toHaveLength(1);
  });

  it("20 одночасних оцінок при стелі 1: рівно один push і один слот", async () => {
    await seedLimit(1000);
    await spend(1050);
    await setCap(1);
    const outcomes = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        runFinykLimitPush(db, USER, NOON, i % 2 ? "sync" : "mono_webhook"),
      ),
    );
    expect(outcomes.filter((o) => o === "sent")).toHaveLength(1);
    expect(sendToUserQuietly).toHaveBeenCalledTimes(1);
    expect(
      (await logKeys()).filter((k) => k.startsWith("push-budget-")),
    ).toHaveLength(1);
  });
});

describe("push «завтра спишеться»: два проходи одночасно", () => {
  it("два списання, проходи поділили ключі: один push зі списком", async () => {
    await seedSubscription("Netflix");
    await seedSubscription("Spotify");
    const prev = new Date(NINE.getTime() - 60_000);
    await interleave(
      2,
      (pausedDb) => runFinykPushSweep(pool, NINE, prev, pausedDb),
      () => runFinykPushSweep(pool, NINE, prev),
    );
    expect(sendToUserQuietly).toHaveBeenCalledTimes(1);
    const keys = await logKeys();
    expect(keys.filter((k) => k.startsWith("finyk_due_"))).toHaveLength(2);
    expect(keys.filter((k) => k.startsWith("push-budget-"))).toHaveLength(1);
  });

  it("10 проходів тієї ж хвилини паралельно: один push", async () => {
    await seedSubscription("Netflix");
    await seedSubscription("Spotify");
    const prev = new Date(NINE.getTime() - 60_000);
    await Promise.all(
      Array.from({ length: 10 }, () => runFinykPushSweep(pool, NINE, prev)),
    );
    expect(sendToUserQuietly).toHaveBeenCalledTimes(1);
  });
});
