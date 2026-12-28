/**
 * Гонки бекфілу Monobank на справжньому Postgres: паралельні запуски одного
 * користувача, вебхук посеред бекфілу (застарілий hold-знімок виписки проти
 * свіжого settle), звірка холдів проти вебхука, видалення історії посеред
 * бекфілу. Банк підмінено фейковою випискою з «воротами»: тест сам вирішує,
 * коли відповідь банку доходить до бекфілу.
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
import { webhookSecretHash } from "./crypto.js";

vi.mock("../../obs/logger.js", () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  serializeError: vi.fn((err: unknown) => ({ message: String(err) })),
}));
vi.mock("../../obs/securityEvents.js", () => ({ emitSecurityEvent: vi.fn() }));
vi.mock("../../push/send.js", () => ({
  sendToUserQuietly: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("./monoPushGate.js", () => ({
  loadMonoPushVerdict: vi.fn().mockResolvedValue("disabled"),
}));
vi.mock("../finyk/push/limitPush.js", () => ({
  runFinykLimitPushQuietly: vi.fn(),
}));
vi.doMock("./tokenStore.js", () => ({
  monoKeyRing: () => ({ current: { version: 1, key: Buffer.alloc(32) } }),
  decryptAndLazyReencrypt: vi.fn().mockResolvedValue("fake-token"),
}));

type BankItem = {
  id: string;
  time: number;
  amount: number;
  operationAmount: number;
  currencyCode: number;
  hold?: boolean;
  balance?: number;
};

/** Фейкова виписка: найновіші першими, до 500 за запит, межі включні. */
const bank = {
  items: [] as BankItem[],
  gate: null as Promise<void> | null,
  calls: 0,
};
vi.doMock("../../lib/bankProxy.js", () => ({
  bankProxyFetch: async ({ path }: { path: string }) => {
    bank.calls += 1;
    if (bank.gate) await bank.gate;
    const [from, to] = path.split("/").slice(-2).map(Number) as [
      number,
      number,
    ];
    const page = bank.items
      .filter((t) => t.time >= from && t.time <= to)
      .sort((a, b) => b.time - a.time)
      .slice(0, 500);
    return { status: 200, body: JSON.stringify(page) };
  },
}));

let pool: pg.Pool;
let backfill: typeof import("./backfill.js");
let webhookHandler: typeof import("./webhook.js").webhookHandler;
let deleteDataHandler: typeof import("./dataDeletion.js").deleteDataHandler;
let guard: typeof import("./backfillGuard.js");
let dockerAvailable = false;

const USER = "race_user";
const SECRET = "race-secret-0000000000000000000000000";
const ACCOUNT = "race_acct";
const NOW = Math.floor(Date.now() / 1000);
const DAY = 86_400;

beforeAll(async () => {
  try {
    await bootIntegrationHarness({ app: false });
    pool = new pg.Pool({ connectionString: getIntegrationUri(), max: 20 });
    vi.doMock("../../db.js", () => ({
      query: (text: string, values?: unknown[]) => pool.query(text, values),
      pool,
      default: pool,
    }));
    backfill = await import("./backfill.js");
    webhookHandler = (await import("./webhook.js")).webhookHandler;
    deleteDataHandler = (await import("./dataDeletion.js")).deleteDataHandler;
    guard = await import("./backfillGuard.js");
    dockerAvailable = true;
  } catch (err) {
    if (process.env["CI"]) throw err;
    console.warn(`[backfill race] Docker unavailable: ${String(err)}`);
  }
}, INTEGRATION_TIMEOUT_MS);

afterAll(async () => {
  await pool?.end().catch(() => {});
  await shutdownIntegrationHarness();
}, INTEGRATION_TIMEOUT_MS);

beforeEach(async () => {
  bank.items = [];
  bank.gate = null;
  bank.calls = 0;
  if (!dockerAvailable) return;
  backfill.__setBackfillSleep(async () => {});
  guard.__resetBackfillLeases();
  backfill.__getActiveBackfills().clear();
  await truncateIntegrationTables(pool);
  await seedMonoUser(pool, USER, SECRET);
  await seedMonoAccount(pool, USER, ACCOUNT);
});

function deferred() {
  let release!: () => void;
  const promise = new Promise<void>((r) => (release = r));
  return { promise, release };
}

function startBackfill() {
  return statusOf(backfill.backfillHandler, userReq(USER));
}

async function progressStatus(): Promise<string> {
  const r = await statusOf(backfill.backfillProgressHandler, userReq(USER));
  return (r.body as { status: string }).status;
}

async function waitBackfillDone(): Promise<string> {
  let status = "running";
  await vi.waitFor(
    async () => {
      status = await progressStatus();
      if (status === "running") throw new Error("still running");
    },
    { timeout: 30_000, interval: 20 },
  );
  return status;
}

function deliver(item: BankItem) {
  return statusOf(
    webhookHandler,
    webhookReq(SECRET, statementEvent(ACCOUNT, item)),
  );
}

async function rows() {
  const { rows: out } = await pool.query<{
    mono_tx_id: string;
    amount: string;
    hold: boolean | null;
    deleted_at: Date | null;
  }>(
    `SELECT mono_tx_id, amount, hold, deleted_at FROM mono_transaction
      WHERE user_id = $1 ORDER BY mono_tx_id`,
    [USER],
  );
  return out;
}

const item = (
  id: string,
  time: number,
  extra: Partial<BankItem> = {},
): BankItem => ({
  id,
  time,
  amount: -1_000,
  operationAmount: -1_000,
  currencyCode: 980,
  ...extra,
});

async function balance() {
  const { rows: out } = await pool.query<{ balance: string | null }>(
    `SELECT balance FROM mono_account
      WHERE user_id = $1 AND mono_account_id = $2`,
    [USER, ACCOUNT],
  );
  return out[0]?.balance == null ? null : Number(out[0].balance);
}

async function connectedAt(sec: number) {
  await pool.query(
    `UPDATE mono_connection SET webhook_registered_at = to_timestamp($2)
      WHERE user_id = $1`,
    [USER, sec],
  );
}

describe("залишок картки після бекфілу", () => {
  it("операція, про яку вебхук не дійшов, оновлює залишок", async () => {
    if (!dockerAvailable) return;
    await connectedAt(NOW - 30 * DAY);
    const known = item("known", NOW - 2 * DAY, { balance: 50_000 });
    await deliver(known);
    expect(await balance()).toBe(50_000);

    bank.items = [
      known,
      item("missed", NOW - DAY, { hold: true, balance: 49_000 }),
    ];
    await startBackfill();
    expect(await waitBackfillDone()).toBe("completed");
    expect(await balance()).toBe(49_000);
  });

  it("за рівного часу бере перший рядок виписки", async () => {
    if (!dockerAvailable) return;
    await connectedAt(NOW - 30 * DAY);
    bank.items = [
      item("b", NOW - DAY, { balance: 48_000 }),
      item("a", NOW - DAY, { balance: 49_000 }),
    ];
    await startBackfill();
    await waitBackfillDone();
    expect(await balance()).toBe(48_000);
  });

  it("вебхук із новішою операцією посеред бекфілу не затирається", async () => {
    if (!dockerAvailable) return;
    await connectedAt(NOW - 30 * DAY);
    bank.items = [item("old", NOW - DAY, { balance: 49_000 })];
    const gate = deferred();
    bank.gate = gate.promise;
    await startBackfill();
    await vi.waitFor(() => expect(bank.calls).toBeGreaterThan(0));
    await deliver(item("fresh", NOW, { balance: 30_000 }));
    gate.release();
    await waitBackfillDone();
    expect(await balance()).toBe(30_000);
  });

  it("знімок підключення свіжіший за операції до нього", async () => {
    if (!dockerAvailable) return;
    await connectedAt(NOW - DAY);
    await pool.query(
      `UPDATE mono_account SET balance = 77_000 WHERE user_id = $1`,
      [USER],
    );
    bank.items = [item("before", NOW - 2 * DAY, { balance: 49_000 })];
    await startBackfill();
    await waitBackfillDone();
    expect(await balance()).toBe(77_000);
  });

  it("скасований холд не тримає залишок", async () => {
    if (!dockerAvailable) return;
    await connectedAt(NOW - 30 * DAY);
    const settled = item("settled", NOW - 6 * DAY, { balance: 50_000 });
    await deliver(settled);
    await deliver(
      item("cancelled", NOW - 5 * DAY, { hold: true, balance: 40_000 }),
    );
    expect(await balance()).toBe(40_000);
    bank.items = [settled];
    await startBackfill();
    await waitBackfillDone();
    expect(await balance()).toBe(50_000);
  });
});

describe("гонки бекфілу Monobank (справжній Postgres)", () => {
  it("5 паралельних запусків одного користувача: стартує один, решта 429, банк питають за один прогін", async () => {
    if (!dockerAvailable) return;
    bank.items = [item("p1", NOW - 3_600)];

    const results = await Promise.all(Array.from({ length: 5 }, startBackfill));

    const started = results.filter((r) => r.status === 200);
    expect(started).toHaveLength(1);
    expect(started[0]!.body).toMatchObject({ status: "started" });
    expect(results.filter((r) => r.status === 429)).toHaveLength(4);
    expect(await waitBackfillDone()).toBe("completed");
    // Один рахунок, три вікна по неповній сторінці: рівно три запити.
    expect(bank.calls).toBe(3);
    // Після завершення оренда вільна: наступний запуск знову можливий.
    expect((await startBackfill()).status).toBe(200);
    await waitBackfillDone();
  });

  it("застарілий hold-знімок виписки, що доїхав після settle вебхуком, не повертає холд", async () => {
    if (!dockerAvailable) return;
    const gate = deferred();
    bank.gate = gate.promise;
    bank.items = [
      item("raced", NOW - 3_600, {
        hold: true,
        amount: -1_000,
        operationAmount: -1_000,
      }),
      item("bank_only", NOW - 7_200),
    ];

    expect((await startBackfill()).status).toBe(200);
    await vi.waitFor(() => expect(bank.calls).toBeGreaterThan(0));
    const settled = await deliver({
      ...item("raced", NOW - 3_600),
      hold: false,
      amount: -950,
      operationAmount: -950,
    });
    const fresh = await deliver(item("webhook_only", NOW - 60));
    expect([settled.status, fresh.status]).toEqual([200, 200]);
    bank.gate = null;
    gate.release();

    expect(await waitBackfillDone()).toBe("completed");
    const all = await rows();
    expect(all.map((r) => r.mono_tx_id)).toEqual([
      "bank_only",
      "raced",
      "webhook_only",
    ]);
    expect(all.find((r) => r.mono_tx_id === "raced")).toMatchObject({
      hold: false,
      amount: "-950",
      deleted_at: null,
    });
  });

  it.each([11, 12, 13])(
    "шторм вебхуків посеред бекфілу (seed %i): жодних дублів і втрат, проведене лишається проведеним",
    async (seed) => {
      if (!dockerAvailable) return;
      const rnd = seededRandom(seed);
      // Виписка знята, поки все ще в холді; вебхук тим часом проводить частину.
      bank.items = Array.from({ length: 300 }, (_, i) =>
        item(`b${i}`, NOW - 60 - i * 97, { hold: true }),
      );
      const settledIds = bank.items.filter(() => rnd() < 0.4).map((t) => t.id);
      const webhookOnly = Array.from({ length: 40 }, (_, i) =>
        item(`w${i}`, NOW - 30 - i),
      );
      const gate = deferred();
      bank.gate = gate.promise;

      expect((await startBackfill()).status).toBe(200);
      await vi.waitFor(() => expect(bank.calls).toBeGreaterThan(0));
      const deliveries = shuffle(
        [
          ...settledIds.map((id) => {
            const t = bank.items.find((b) => b.id === id)!;
            return () =>
              deliver({
                ...t,
                hold: false,
                amount: -900,
                operationAmount: -900,
              });
          }),
          ...webhookOnly.map((t) => () => deliver(t)),
        ],
        rnd,
      );
      const half = Math.floor(deliveries.length / 2);
      // Половина вебхуків до відповіді банку, половина одночасно з її записом.
      const early = await Promise.all(
        deliveries.slice(0, half).map((d) => d()),
      );
      bank.gate = null;
      gate.release();
      const late = await Promise.all(deliveries.slice(half).map((d) => d()));

      expect([...early, ...late].every((r) => r.status === 200)).toBe(true);
      expect(await waitBackfillDone()).toBe("completed");
      const all = await rows();
      expect(all).toHaveLength(bank.items.length + webhookOnly.length);
      for (const id of settledIds) {
        expect(all.find((r) => r.mono_tx_id === id)).toMatchObject({
          hold: false,
          amount: "-900",
        });
      }
      expect(all.every((r) => r.deleted_at === null)).toBe(true);
    },
    60_000,
  );

  it.each([21, 22, 23, 24])(
    "звірка холдів одночасно з settle вебхуком (seed %i): проведена операція лишається видимою",
    async (seed) => {
      if (!dockerAvailable) return;
      // Холд старший за поріг звірки, у виписці його вже немає.
      await pool.query(
        `INSERT INTO mono_transaction
           (user_id, mono_account_id, mono_tx_id, time, amount, operation_amount,
            currency_code, hold, raw, source)
         VALUES ($1, $2, 'old_hold', to_timestamp($3), -2000, -2000, 980, TRUE,
                 '{}'::jsonb, 'webhook')`,
        [USER, ACCOUNT, NOW - 5 * DAY],
      );
      bank.items = [item("other", NOW - 3 * 3_600)];
      const gate = deferred();
      bank.gate = gate.promise;
      expect((await startBackfill()).status).toBe(200);
      await vi.waitFor(() => expect(bank.calls).toBeGreaterThan(0));

      const delayMs = Math.floor(seededRandom(seed)() * 15);
      const settle = new Promise((r) => setTimeout(r, delayMs)).then(() =>
        deliver({
          ...item("old_hold", NOW - 5 * DAY),
          hold: false,
          amount: -1_900,
          operationAmount: -1_900,
        }),
      );
      bank.gate = null;
      gate.release();

      expect((await settle).status).toBe(200);
      expect(await waitBackfillDone()).toBe("completed");
      expect(
        (await rows()).find((r) => r.mono_tx_id === "old_hold"),
      ).toMatchObject({
        hold: false,
        amount: "-1900",
        deleted_at: null,
      });
    },
  );

  it("видалення історії посеред бекфілу: сторінка, що доїхала після видалення, нічого не воскрешає", async () => {
    if (!dockerAvailable) return;
    await deliver(item("before_delete", NOW - 120));
    bank.items = Array.from({ length: 50 }, (_, i) =>
      item(`late${i}`, NOW - 600 - i),
    );
    const gate = deferred();
    bank.gate = gate.promise;
    expect((await startBackfill()).status).toBe(200);
    await vi.waitFor(() => expect(bank.calls).toBeGreaterThan(0));

    // Те, що робить disconnect: скасувати бекфіл і прибрати підключення.
    guard.abortBackfill(USER);
    backfill.clearBackfillProgress(USER);
    await pool.query(`DELETE FROM mono_connection WHERE user_id = $1`, [USER]);
    const del = await statusOf(deleteDataHandler, userReq(USER));
    expect(del.status).toBe(200);
    bank.gate = null;
    gate.release();

    // Бекфіл без прогресу (його скинув disconnect): чекаємо, поки звільниться
    // оренда старого прогону і запити до банку припиняться.
    await vi.waitFor(async () => {
      const before = bank.calls;
      await new Promise((r) => setTimeout(r, 100));
      expect(bank.calls).toBe(before);
    });
    await new Promise((r) => setTimeout(r, 200));
    expect(await rows()).toEqual([]);
    const acc = await pool.query(
      `SELECT count(*)::int AS n FROM mono_account WHERE user_id = $1`,
      [USER],
    );
    expect(acc.rows[0]!.n).toBe(0);
    // Підключення немає: вебхук зі старим секретом теж нічого не пише.
    expect((await deliver(item("after_delete", NOW))).status).toBe(404);
    expect(await rows()).toEqual([]);
  });

  // Знахідка: вебхук шукає підключення за хешем секрету ДО лока, а під локом
  // перевіряє той самий хеш ще раз. Ротація секрету (`rotateSecret.ts`), що
  // закомітилась між ними, дає 200 без запису: Monobank вважає подію
  // доставленою, а в нас її немає до наступного бекфілу. Виправлення
  // вимагає рішення, як відрізнити ротацію від перепідключення (наприклад,
  // попередній хеш з вікном дії), тож лишається відкритим.
  it.fails(
    "ротація секрету між пошуком підключення і локом: 2xx лише разом із записаною подією",
    async () => {
      if (!dockerAvailable) throw new Error("docker unavailable");
      const holder = await pool.connect();
      try {
        await holder.query("BEGIN");
        await holder.query(
          "SELECT pg_advisory_xact_lock(hashtext('mono_user'), hashtext($1))",
          [USER],
        );
        const pending = deliver(item("during_rotation", NOW));
        await vi.waitFor(async () => {
          const r = await pool.query<{ n: number }>(
            `SELECT count(*)::int AS n FROM pg_locks
              WHERE locktype = 'advisory' AND NOT granted`,
          );
          expect(r.rows[0]!.n).toBeGreaterThan(0);
        });
        await pool.query(
          `UPDATE mono_connection SET webhook_secret_hash = $2 WHERE user_id = $1`,
          [USER, webhookSecretHash("rotated-secret-000000000000000000")],
        );
        await holder.query("COMMIT");
        const r = await pending;
        const written = (await rows()).some(
          (x) => x.mono_tx_id === "during_rotation",
        );
        expect(r.status !== 200 || written).toBe(true);
      } finally {
        await holder.query("ROLLBACK").catch(() => {});
        holder.release();
      }
    },
  );
});
