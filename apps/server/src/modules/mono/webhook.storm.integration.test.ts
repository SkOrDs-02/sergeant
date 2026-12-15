/**
 * Шторм вебхуків Monobank на справжньому Postgres: паралельний прихід тих
 * самих і різних подій, зворотний порядок hold/settle, кілька користувачів,
 * хибні секрети. Обробник викликається напряму (без HTTP), а паралельність
 * справжня: окремий пул на 20 зʼєднань, серіалізує лише advisory-лок
 * `lockMonoUser`.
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
import fc from "fast-check";
import pg from "pg";
import {
  bootIntegrationHarness,
  getIntegrationUri,
  shutdownIntegrationHarness,
  truncateIntegrationTables,
  INTEGRATION_TIMEOUT_MS,
} from "../../test/createIntegrationApp.js";
import {
  seedMonoAccount,
  seedMonoUser,
  seededRandom,
  shuffle,
  statementEvent,
  statusOf,
  userReq,
  webhookReq,
} from "./stressHarness.js";

vi.mock("../../obs/logger.js", () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  serializeError: vi.fn((err: unknown) => ({ message: String(err) })),
}));
vi.mock("../../obs/securityEvents.js", () => ({ emitSecurityEvent: vi.fn() }));
const sendToUserQuietly = vi.fn().mockResolvedValue(undefined);
vi.mock("../../push/send.js", () => ({
  sendToUserQuietly: (...args: unknown[]) => sendToUserQuietly(...args),
}));
vi.mock("./monoPushGate.js", () => ({
  loadMonoPushVerdict: vi.fn().mockResolvedValue("send"),
}));
vi.mock("../finyk/push/limitPush.js", () => ({
  runFinykLimitPushQuietly: vi.fn(),
}));

let pool: pg.Pool;
let webhookHandler: typeof import("./webhook.js").webhookHandler;
let dockerAvailable = false;

const SECRET_A = "storm-secret-user-a-000000000000000";
const SECRET_B = "storm-secret-user-b-000000000000000";
const SECRET_C = "storm-secret-user-c-000000000000000";
const USER_A = "storm_user_a";
const USER_B = "storm_user_b";
const USER_C = "storm_user_c";
const ACCOUNT = "storm_acct";
const T0 = 1_765_000_000;

beforeAll(async () => {
  try {
    await bootIntegrationHarness({ app: false });
    pool = new pg.Pool({ connectionString: getIntegrationUri(), max: 20 });
    vi.doMock("../../db.js", () => ({
      query: (text: string, values?: unknown[]) => pool.query(text, values),
      pool,
      default: pool,
    }));
    webhookHandler = (await import("./webhook.js")).webhookHandler;
    dockerAvailable = true;
  } catch (err) {
    if (process.env["CI"]) throw err;
    console.warn(`[webhook storm] Docker unavailable: ${String(err)}`);
  }
}, INTEGRATION_TIMEOUT_MS);

afterAll(async () => {
  await pool?.end().catch(() => {});
  await shutdownIntegrationHarness();
}, INTEGRATION_TIMEOUT_MS);

beforeEach(async () => {
  sendToUserQuietly.mockClear();
  if (!dockerAvailable) return;
  await truncateIntegrationTables(pool);
});

function deliver(secret: string, body: unknown) {
  return statusOf(webhookHandler, webhookReq(secret, body));
}

async function txRows(userId: string) {
  const { rows } = await pool.query<{
    mono_tx_id: string;
    amount: string;
    hold: boolean | null;
    deleted_at: Date | null;
  }>(
    `SELECT mono_tx_id, amount, hold, deleted_at FROM mono_transaction
      WHERE user_id = $1 ORDER BY mono_tx_id`,
    [userId],
  );
  return rows;
}

async function accountBalance(userId: string, accountId = ACCOUNT) {
  const { rows } = await pool.query<{ balance: string | null }>(
    `SELECT balance FROM mono_account WHERE user_id = $1 AND mono_account_id = $2`,
    [userId, accountId],
  );
  return rows[0] ? Number(rows[0].balance) : undefined;
}

describe("шторм вебхуків Monobank (справжній Postgres)", () => {
  it("та сама подія 50 разів паралельно: один рядок, один запис у черзі збагачення, один push", async () => {
    if (!dockerAvailable) return;
    await seedMonoUser(pool, USER_A, SECRET_A);
    await seedMonoAccount(pool, USER_A, ACCOUNT);
    const body = statementEvent(ACCOUNT, { id: "dup_tx", time: T0 });

    const results = await Promise.all(
      Array.from({ length: 50 }, () => deliver(SECRET_A, body)),
    );

    expect(results.map((r) => r.status)).toEqual(Array(50).fill(200));
    expect(await txRows(USER_A)).toHaveLength(1);
    const queue = await pool.query(
      `SELECT count(*)::int AS n FROM mono_ai_enrichment_queue WHERE user_id = $1`,
      [USER_A],
    );
    expect(queue.rows[0]!.n).toBe(1);
    // Ретраї Monobank не мають спамити людину: push лише на першу вставку.
    expect(sendToUserQuietly).toHaveBeenCalledTimes(1);
  });

  it("та сама подія на ще не відомий рахунок 30 разів паралельно: одна заглушка рахунку, один рядок", async () => {
    if (!dockerAvailable) return;
    await seedMonoUser(pool, USER_A, SECRET_A);
    const body = statementEvent("fresh_acct", { id: "first_tx", time: T0 });

    const results = await Promise.all(
      Array.from({ length: 30 }, () => deliver(SECRET_A, body)),
    );

    expect(results.every((r) => r.status === 200)).toBe(true);
    const acc = await pool.query(
      `SELECT count(*)::int AS n FROM mono_account WHERE user_id = $1`,
      [USER_A],
    );
    expect(acc.rows[0]!.n).toBe(1);
    expect(await txRows(USER_A)).toHaveLength(1);
  });

  it.each([1, 2, 3, 4, 5])(
    "hold і settle тієї самої операції вперемішку паралельно (seed %i): лишається проведена сума і її баланс",
    async (seed) => {
      if (!dockerAvailable) return;
      await seedMonoUser(pool, USER_A, SECRET_A);
      await seedMonoAccount(pool, USER_A, ACCOUNT);
      const hold = statementEvent(ACCOUNT, {
        id: "hs_tx",
        time: T0,
        hold: true,
        amount: -10_000,
        operationAmount: -10_000,
        balance: 90_000,
      });
      const settle = statementEvent(ACCOUNT, {
        id: "hs_tx",
        time: T0,
        hold: false,
        amount: -9_750,
        operationAmount: -9_750,
        balance: 90_250,
      });
      const bodies = shuffle(
        [...Array(15).fill(hold), ...Array(15).fill(settle)],
        seededRandom(seed),
      );

      const results = await Promise.all(
        bodies.map((b) => deliver(SECRET_A, b)),
      );

      expect(results.every((r) => r.status === 200)).toBe(true);
      const rows = await txRows(USER_A);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ hold: false, amount: "-9750" });
      expect(await accountBalance(USER_A)).toBe(90_250);
    },
  );

  it("settle раніше за hold (послідовно): пізній hold не повертає стару суму", async () => {
    if (!dockerAvailable) return;
    await seedMonoUser(pool, USER_A, SECRET_A);
    await seedMonoAccount(pool, USER_A, ACCOUNT);
    const base = { id: "late_hold", time: T0, amount: -500 };
    await deliver(SECRET_A, statementEvent(ACCOUNT, { ...base, balance: 10 }));
    // Без поля hold (так приходить проведена операція у Monobank).
    const late = await deliver(
      SECRET_A,
      statementEvent(ACCOUNT, {
        ...base,
        hold: true,
        amount: -700,
        operationAmount: -700,
        balance: 5,
      }),
    );

    expect(late.status).toBe(200);
    const rows = await txRows(USER_A);
    expect(rows[0]).toMatchObject({ amount: "-500" });
    expect(rows[0]!.hold).not.toBe(true);
    expect(await accountBalance(USER_A)).toBe(10);
  });

  it("500 подій одного рахунку пачками паралельно з повторами: рядків стільки, скільки унікальних id, баланс від найпізнішої за часом", async () => {
    if (!dockerAvailable) return;
    await seedMonoUser(pool, USER_A, SECRET_A);
    await seedMonoAccount(pool, USER_A, ACCOUNT);
    const rnd = seededRandom(42);
    // Унікальні моменти, щоб «найпізніша за часом» була однозначною.
    const events = Array.from({ length: 500 }, (_, i) => ({
      id: `bulk_${i}`,
      time: T0 + i * 7,
      balance: 1_000_000 - i * 13,
    }));
    const withRetries = [...events, ...events.filter(() => rnd() < 0.2)];
    const order = shuffle(withRetries, rnd);
    const batches: (typeof order)[] = [[], [], [], [], []];
    order.forEach((e, i) => batches[i % 5]!.push(e));

    const results = await Promise.all(
      batches.map(async (batch) => {
        const out: number[] = [];
        for (const e of batch) {
          out.push(
            (await deliver(SECRET_A, statementEvent(ACCOUNT, e))).status,
          );
        }
        return out;
      }),
    );

    expect(results.flat().every((s) => s === 200)).toBe(true);
    const rows = await txRows(USER_A);
    expect(rows).toHaveLength(events.length);
    expect(new Set(rows.map((r) => r.mono_tx_id))).toEqual(
      new Set(events.map((e) => e.id)),
    );
    const newest = events.reduce((a, b) => (b.time > a.time ? b : a));
    expect(await accountBalance(USER_A)).toBe(newest.balance);
    expect(sendToUserQuietly).toHaveBeenCalledTimes(events.length);
  }, 120_000);

  it("три користувачі вперемішку паралельно: жодного витоку операцій чи балансу між ними", async () => {
    if (!dockerAvailable) return;
    const users = [
      { id: USER_A, secret: SECRET_A, balanceBase: 100_000 },
      { id: USER_B, secret: SECRET_B, balanceBase: 200_000 },
      { id: USER_C, secret: SECRET_C, balanceBase: 300_000 },
    ];
    for (const u of users) {
      await seedMonoUser(pool, u.id, u.secret);
      await seedMonoAccount(pool, u.id, ACCOUNT);
    }
    // Однакові id операцій у різних користувачів: ключ (user_id, mono_tx_id).
    const deliveries = users.flatMap((u) =>
      Array.from({ length: 60 }, (_, i) => ({
        u,
        body: statementEvent(ACCOUNT, {
          id: `shared_${i}`,
          time: T0 + i,
          balance: u.balanceBase + i,
          description: `owner:${u.id}`,
        }),
      })),
    );

    const results = await Promise.all(
      shuffle(deliveries, seededRandom(7)).map((d) =>
        deliver(d.u.secret, d.body),
      ),
    );

    expect(results.every((r) => r.status === 200)).toBe(true);
    for (const u of users) {
      const { rows } = await pool.query<{ description: string }>(
        `SELECT DISTINCT description FROM mono_transaction WHERE user_id = $1`,
        [u.id],
      );
      expect(rows.map((r) => r.description)).toEqual([`owner:${u.id}`]);
      expect(await txRows(u.id)).toHaveLength(60);
      expect(await accountBalance(u.id)).toBe(u.balanceBase + 59);
    }
  }, 60_000);

  it("потік із хибними секретами паралельно з чесним: хибні дають 404 і нічого не пишуть", async () => {
    if (!dockerAvailable) return;
    await seedMonoUser(pool, USER_A, SECRET_A);
    await seedMonoAccount(pool, USER_A, ACCOUNT);
    const forged = Array.from({ length: 40 }, (_, i) =>
      deliver(
        // Префікс справжнього секрету і сам секрет зі зміненим символом.
        i % 2 === 0 ? SECRET_A.slice(0, -1) + "x" : `forged-${i}`,
        statementEvent(ACCOUNT, { id: `forged_${i}`, time: T0 + i }),
      ),
    );
    const honest = Array.from({ length: 10 }, (_, i) =>
      deliver(
        SECRET_A,
        statementEvent(ACCOUNT, { id: `honest_${i}`, time: T0 + i }),
      ),
    );

    const [forgedRes, honestRes] = await Promise.all([
      Promise.all(forged),
      Promise.all(honest),
    ]);

    expect(forgedRes.map((r) => r.status)).toEqual(Array(40).fill(404));
    expect(honestRes.map((r) => r.status)).toEqual(Array(10).fill(200));
    const rows = await txRows(USER_A);
    expect(rows.map((r) => r.mono_tx_id).sort()).toEqual(
      Array.from({ length: 10 }, (_, i) => `honest_${i}`).sort(),
    );
  });

  it("вимкнене підключення під час шторму: після disconnect жоден вебхук нічого не пише", async () => {
    if (!dockerAvailable) return;
    await seedMonoUser(pool, USER_A, SECRET_A);
    await seedMonoAccount(pool, USER_A, ACCOUNT);
    await pool.query(
      `UPDATE mono_connection SET status = 'invalid' WHERE user_id = $1`,
      [USER_A],
    );

    const results = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        deliver(
          SECRET_A,
          statementEvent(ACCOUNT, { id: `after_off_${i}`, time: T0 + i }),
        ),
      ),
    );

    expect(results.every((r) => r.status === 404)).toBe(true);
    expect(await txRows(USER_A)).toHaveLength(0);
  });
});

// Ворожий вхід: Monobank (чи той, хто вкрав URL) може прислати що завгодно.
// Інваріант: лише 200 або 400, ніколи виняток (Express дав би 500, а 5xx
// Monobank ретраїть і зрештою вимикає вебхук). Після 200 рядок у БД
// дорівнює тому, що прийшло.
const HOSTILE_STRINGS = [
  "",
  "\u0000",
  "a\u0000b",
  "\ud800",
  "x\udc00y",
  "\u{1F4B8}",
  "'; DROP TABLE mono_transaction; --",
  "x".repeat(65),
  "й".repeat(501),
];
const HOSTILE_NUMBERS = [
  0,
  -0,
  1,
  -1,
  0.5,
  Number.MAX_SAFE_INTEGER,
  Number.MIN_SAFE_INTEGER,
  2 ** 53,
  1e21,
  -1e21,
  8.64e12,
  8.64e12 + 1,
  253_402_300_800,
  4_102_444_800,
];
const hostileValue = fc.oneof(
  fc.constantFrom(...HOSTILE_STRINGS),
  fc.constantFrom(...HOSTILE_NUMBERS),
  fc.integer(),
  fc.string({ unit: "binary", maxLength: 80 }),
  fc.boolean(),
  fc.constant(null),
  fc.jsonValue({ maxDepth: 2 }),
);
const ITEM_FIELDS = [
  "id",
  "time",
  "description",
  "mcc",
  "originalMcc",
  "hold",
  "amount",
  "operationAmount",
  "currencyCode",
  "commissionRate",
  "cashbackAmount",
  "balance",
  "comment",
  "receiptId",
  "invoiceId",
  "counterEdrpou",
  "counterIban",
  "counterName",
] as const;

describe("ворожий вхід вебхука (справжній Postgres)", () => {
  it("довільний JSON замість події: 400, жодного винятку й запису", async () => {
    if (!dockerAvailable) return;
    await seedMonoUser(pool, USER_A, SECRET_A);
    await fc.assert(
      fc.asyncProperty(fc.jsonValue({ maxDepth: 4 }), async (body) => {
        const r = await deliver(SECRET_A, body);
        expect([400, 200]).toContain(r.status);
      }),
      { numRuns: 150 },
    );
    expect(await txRows(USER_A)).toHaveLength(0);
  }, 120_000);

  it("мутації валідної події: лише 200 чи 400, а після 200 рядок дорівнює вхідному", async () => {
    if (!dockerAvailable) return;
    await seedMonoUser(pool, USER_A, SECRET_A);
    await seedMonoAccount(pool, USER_A, ACCOUNT);
    let n = 0;
    await fc.assert(
      fc.asyncProperty(
        fc.dictionary(fc.constantFrom(...ITEM_FIELDS), hostileValue, {
          minKeys: 1,
          maxKeys: 4,
        }),
        async (patch) => {
          // Унікальний id на кожен прогін: інакше пізній hold над уже
          // проведеним рядком законно не перезаписує суму, і оракул бреше.
          n += 1;
          const id =
            typeof patch["id"] === "string"
              ? `${patch["id"]}#${n}`
              : "id" in patch
                ? patch["id"]
                : `mut_${n}`;
          const body = statementEvent(ACCOUNT, {
            time: T0,
            ...patch,
            id,
          } as never);
          const r = await deliver(SECRET_A, body);
          if (r.status === 500) {
            throw new Error(
              `500 на полях ${Object.keys(patch).join(",")}: ${String(r.error)}`,
            );
          }
          expect([200, 400]).toContain(r.status);
          if (r.status !== 200) return;
          const item = body.data.statementItem;
          const { rows } = await pool.query<{ amount: string; time: Date }>(
            `SELECT amount, time FROM mono_transaction
              WHERE user_id = $1 AND mono_tx_id = $2`,
            [USER_A, id],
          );
          expect(rows).toHaveLength(1);
          // `==` числом: -0 у JSON законно лягає в BIGINT як 0.
          expect(Number(rows[0]!.amount) === item.amount).toBe(true);
          expect(rows[0]!.time.getTime()).toBe((item.time as number) * 1000);
        },
      ),
      { numRuns: 250 },
    );
  }, 180_000);

  it.each([
    ["нульова сума", { amount: 0, operationAmount: 0 }],
    [
      "найбільша безпечна сума",
      {
        amount: Number.MAX_SAFE_INTEGER,
        operationAmount: Number.MAX_SAFE_INTEGER,
        balance: Number.MAX_SAFE_INTEGER,
      },
    ],
    [
      "найменша безпечна сума",
      {
        amount: Number.MIN_SAFE_INTEGER,
        operationAmount: Number.MIN_SAFE_INTEGER,
        balance: Number.MIN_SAFE_INTEGER,
      },
    ],
    ["невідомий код валюти", { currencyCode: 9_999, operationAmount: -1 }],
    ["нульовий код валюти", { currencyCode: 0 }],
  ])(
    "%s: 200 і точне число назад через /api/mono/transactions",
    async (_l, patch) => {
      if (!dockerAvailable) return;
      await seedMonoUser(pool, USER_A, SECRET_A);
      await seedMonoAccount(pool, USER_A, ACCOUNT);
      const body = statementEvent(ACCOUNT, { id: "edge", time: T0, ...patch });
      expect((await deliver(SECRET_A, body)).status).toBe(200);

      const { transactionsHandler } = await import("./read.js");
      const read = await statusOf(transactionsHandler, userReq(USER_A));
      expect(read.status).toBe(200);
      const tx = (read.body as { data: Record<string, unknown>[] }).data[0]!;
      const item = body.data.statementItem;
      expect(tx["amount"]).toBe(item.amount);
      expect(tx["operationAmount"]).toBe(item.operationAmount);
      expect(tx["currencyCode"]).toBe(item.currencyCode);
      expect(tx["balance"]).toBe(item.balance);
    },
  );
});
