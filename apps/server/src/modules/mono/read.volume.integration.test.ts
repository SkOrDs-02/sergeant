/**
 * Читання Monobank на обсязі (справжній Postgres): 50 тис. операцій
 * користувача поруч із 50 тис. чужих. Гортання курсором дає рівно засіяну
 * множину без дублів і пропусків, зокрема коли сотні операцій мають ту саму
 * секунду і межа сторінки падає всередину цієї секунди. Діапазонний запит
 * користувача йде індексом, а не seq scan.
 */
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import pg from "pg";
import {
  bootIntegrationHarness,
  getIntegrationUri,
  shutdownIntegrationHarness,
  truncateIntegrationTables,
  INTEGRATION_TIMEOUT_MS,
} from "../../test/createIntegrationApp.js";
import { statusOf, userReq } from "./stressHarness.js";

vi.mock("./jars.js", () => ({ refreshJarsFromMono: vi.fn() }));

let pool: pg.Pool;
let read: typeof import("./read.js");
let dockerAvailable = false;
const captured: { sql: string; params: unknown[] }[] = [];

const USER = "vol_user";
const OTHER = "vol_other";
const ACCOUNT = "vol_acct";
const BASE = 1_765_000_000;
const N = 50_000;
const SAME_SECOND = 450;

beforeAll(async () => {
  try {
    await bootIntegrationHarness({ app: false });
    pool = new pg.Pool({ connectionString: getIntegrationUri(), max: 6 });
    vi.doMock("../../db.js", () => ({
      query: (text: string, values?: unknown[]) => {
        if (text.includes("LEFT JOIN mono_account a")) {
          captured.push({ sql: text, params: values ?? [] });
        }
        return pool.query(text, values);
      },
      pool,
      default: pool,
    }));
    read = await import("./read.js");
    dockerAvailable = true;
  } catch (err) {
    if (process.env["CI"]) throw err;
    console.warn(`[read volume] Docker unavailable: ${String(err)}`);
  }
}, INTEGRATION_TIMEOUT_MS);

afterAll(async () => {
  await pool?.end().catch(() => {});
  await shutdownIntegrationHarness();
}, INTEGRATION_TIMEOUT_MS);

async function seedUser(userId: string): Promise<void> {
  await pool.query(
    `INSERT INTO "user" (id, email, name, "emailVerified", "createdAt", "updatedAt")
     VALUES ($1, $1 || '@vol.local', $1, true, NOW(), NOW())`,
    [userId],
  );
  await pool.query(
    `INSERT INTO mono_account (user_id, mono_account_id, currency_code, balance)
     VALUES ($1, $2, 980, 0)`,
    [userId, ACCOUNT],
  );
}

/**
 * `n` операцій: по 7 на секунду через кожні 1000 с (близько 80 діб), плюс
 * блок у ОДНУ секунду, більший за сторінку. Кожна 997-ма soft-deleted
 * (скасований холд).
 */
async function seedTransactions(userId: string, prefix: string): Promise<void> {
  await pool.query(
    `INSERT INTO mono_transaction
       (user_id, mono_account_id, mono_tx_id, time, amount, operation_amount,
        currency_code, raw, source, deleted_at)
     SELECT $1, $2, $3 || g, to_timestamp($4 - (g / 7) * 1000), -g, -g, 980,
            '{}'::jsonb, 'backfill',
            CASE WHEN g % 997 = 0 THEN NOW() ELSE NULL END
       FROM generate_series(1, $5::int) g`,
    [userId, ACCOUNT, prefix, BASE, N - SAME_SECOND],
  );
  await pool.query(
    `INSERT INTO mono_transaction
       (user_id, mono_account_id, mono_tx_id, time, amount, operation_amount,
        currency_code, raw, source)
     SELECT $1, $2, $3 || 'same' || g, to_timestamp($4 - 1000), -1, -1, 980,
            '{}'::jsonb, 'webhook'
       FROM generate_series(1, $5::int) g`,
    [userId, ACCOUNT, prefix, BASE, SAME_SECOND],
  );
}

interface Page {
  data: { monoTxId: string; time: string; amount: number }[];
  nextCursor: string | null;
  deletedIds?: string[];
}

async function page(query: Record<string, string>): Promise<Page> {
  const r = await statusOf(read.transactionsHandler, userReq(USER, query));
  if (r.status !== 200) {
    throw new Error(
      `status ${r.status}: ${String(r.error ?? JSON.stringify(r.body))}`,
    );
  }
  return r.body as Page;
}

describe("читання Monobank на обсязі (справжній Postgres)", () => {
  beforeAll(async () => {
    if (!dockerAvailable) return;
    await truncateIntegrationTables(pool);
    await seedUser(USER);
    await seedUser(OTHER);
    await seedTransactions(USER, "u");
    await seedTransactions(OTHER, "o");
    await pool.query("ANALYZE mono_transaction");
  }, INTEGRATION_TIMEOUT_MS);

  beforeEach(() => {
    captured.length = 0;
  });

  it("гортання курсором по 200: обʼєднання сторінок = засіяна множина, без дублів і з суворим порядком", async () => {
    if (!dockerAvailable) return;
    const expected = await pool.query<{ mono_tx_id: string }>(
      `SELECT mono_tx_id FROM mono_transaction
        WHERE user_id = $1 AND deleted_at IS NULL`,
      [USER],
    );
    const deletedExpected = await pool.query<{ mono_tx_id: string }>(
      `SELECT mono_tx_id FROM mono_transaction
        WHERE user_id = $1 AND deleted_at IS NOT NULL`,
      [USER],
    );

    const seen: Page["data"] = [];
    const tombstones: string[] = [];
    let cursor: string | null = null;
    const t0 = performance.now();
    do {
      const p: Page = await page({
        limit: "200",
        ...(cursor ? { cursor } : {}),
      });
      seen.push(...p.data);
      tombstones.push(...(p.deletedIds ?? []));
      cursor = p.nextCursor;
    } while (cursor);
    const ms = performance.now() - t0;

    const ids = seen.map((t) => t.monoTxId);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(ids)).toEqual(
      new Set(expected.rows.map((r) => r.mono_tx_id)),
    );
    for (let i = 1; i < seen.length; i++) {
      const a = seen[i - 1]!;
      const b = seen[i]!;
      const ordered =
        a.time > b.time || (a.time === b.time && a.monoTxId > b.monoTxId);
      if (!ordered)
        throw new Error(`порядок зламано між ${a.monoTxId} і ${b.monoTxId}`);
    }
    // Надгробки: кожен soft-deleted рівно раз за повне гортання.
    expect(tombstones.sort()).toEqual(
      deletedExpected.rows.map((r) => r.mono_tx_id).sort(),
    );
    expect(seen.every((t) => !t.monoTxId.startsWith("o"))).toBe(true);
    // ~250 сторінок; локально кілька секунд, стеля щедра.
    expect(ms).toBeLessThan(120_000);
  }, 180_000);

  it("межа сторінки посеред секунди з 450 операціями: жодна не губиться", async () => {
    if (!dockerAvailable) return;
    const sameIso = new Date((BASE - 1000) * 1000).toISOString();
    const got: string[] = [];
    let cursor: string | null = null;
    do {
      const p: Page = await page({
        limit: "37",
        from: sameIso,
        to: sameIso,
        ...(cursor ? { cursor } : {}),
      });
      got.push(...p.data.map((t) => t.monoTxId));
      cursor = p.nextCursor;
    } while (cursor);
    const expected = await pool.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM mono_transaction
        WHERE user_id = $1 AND time = to_timestamp($2) AND deleted_at IS NULL`,
      [USER, BASE - 1000],
    );
    expect(new Set(got).size).toBe(got.length);
    expect(got.length).toBe(expected.rows[0]!.n);
    expect(got.length).toBeGreaterThanOrEqual(SAME_SECOND);
  });

  it("діапазонний запит користувача (доба) іде індексом, а не seq scan", async () => {
    if (!dockerAvailable) return;
    await page({
      limit: "50",
      from: new Date((BASE - 3 * 86_400) * 1000).toISOString(),
      to: new Date((BASE - 2 * 86_400) * 1000).toISOString(),
    });
    const q = captured.at(-1);
    expect(q).toBeDefined();
    const plan = await pool.query<{ "QUERY PLAN": unknown }>(
      `EXPLAIN (FORMAT JSON) ${q!.sql}`,
      q!.params,
    );
    const nodes: { type: string; relation?: string }[] = [];
    const walk = (n: Record<string, unknown>): void => {
      nodes.push({
        type: String(n["Node Type"]),
        ...(typeof n["Relation Name"] === "string"
          ? { relation: n["Relation Name"] }
          : {}),
      });
      for (const c of (n["Plans"] as Record<string, unknown>[] | undefined) ??
        [])
        walk(c);
    };
    const root = (
      plan.rows[0]!["QUERY PLAN"] as { Plan: Record<string, unknown> }[]
    )[0]!;
    walk(root.Plan);
    const onTx = nodes.filter((n) => n.relation === "mono_transaction");
    expect(onTx.length).toBeGreaterThan(0);
    expect(onTx.map((n) => n.type)).not.toContain("Seq Scan");
  });

  it("рахунки і банки на обсязі: числа, не рядки, заглушки банок не серед карток", async () => {
    if (!dockerAvailable) return;
    await pool.query(
      `INSERT INTO mono_account (user_id, mono_account_id, currency_code, balance, credit_limit, is_jar)
       SELECT $1, 'acc' || g, 980, 9007199254740991 - g, g, g % 10 = 0
         FROM generate_series(1, 300) g`,
      [USER],
    );
    await pool.query(
      `INSERT INTO mono_jar (user_id, mono_jar_id, currency_code, balance, goal)
       SELECT $1, 'jar' || g, 980, g * 100, 9007199254740991
         FROM generate_series(1, 200) g`,
      [USER],
    );

    const acc = await statusOf(read.accountsHandler, userReq(USER));
    const jars = await statusOf(read.jarsHandler, userReq(USER));

    const accounts = acc.body as { balance: unknown; creditLimit: unknown }[];
    // 300 засіяних, з них 30 заглушок банок, плюс рахунок операцій.
    expect(accounts).toHaveLength(271);
    expect(accounts.every((a) => typeof a.balance === "number")).toBe(true);
    expect(accounts.some((a) => a.balance === 9007199254740990)).toBe(true);
    const jarRows = jars.body as { balance: unknown; goal: unknown }[];
    expect(jarRows).toHaveLength(200);
    expect(jarRows.every((j) => j.goal === 9007199254740991)).toBe(true);
  });
});

describe("курсор з двокрапкою в id операції", () => {
  // Схема вебхука приймає будь-який id до 64 символів; курсор = `<ISO>:<id>`.
  it("гортання по 1 проходить усі операції, навіть коли id містить «:»", async () => {
    if (!dockerAvailable) return;
    const user = "colon_user";
    await seedUser(user);
    await pool.query(
      `INSERT INTO mono_transaction
         (user_id, mono_account_id, mono_tx_id, time, amount, operation_amount,
          currency_code, raw, source)
       VALUES ($1, $2, 'a:1', to_timestamp($3), -1, -1, 980, '{}'::jsonb, 'webhook'),
              ($1, $2, 'b:2', to_timestamp($3), -1, -1, 980, '{}'::jsonb, 'webhook'),
              ($1, $2, 'c',   to_timestamp($3 - 5), -1, -1, 980, '{}'::jsonb, 'webhook')`,
      [user, ACCOUNT, BASE],
    );
    const got: string[] = [];
    let cursor: string | null = null;
    do {
      const r = await statusOf(
        read.transactionsHandler,
        userReq(user, { limit: "1", ...(cursor ? { cursor } : {}) }),
      );
      expect(r.status).toBe(200);
      const p = r.body as Page;
      got.push(...p.data.map((t) => t.monoTxId));
      cursor = p.nextCursor;
    } while (cursor && got.length < 10);
    expect(got).toEqual(["b:2", "a:1", "c"]);
  });
});
