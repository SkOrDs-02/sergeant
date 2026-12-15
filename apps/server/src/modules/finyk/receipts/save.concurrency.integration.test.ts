/**
 * Чеки, позначка комори й ручна витрата під паралельним навантаженням на
 * справжньому Postgres: подвійний тап «Зберегти», два чеки на один
 * mono-платіж, 20 позначок комори одночасно, чужий користувач. Оракул:
 * кількість рядків у таблицях після бурі.
 *
 * Без Docker локально тест пропускається; у CI падає.
 */

import { randomUUID } from "node:crypto";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { Request, Response } from "express";
import type pg from "pg";
import {
  INTEGRATION_TIMEOUT_MS,
  bootIntegrationHarness,
  seedIntegrationUser,
  shutdownIntegrationHarness,
  truncateIntegrationTables,
} from "../../../test/createIntegrationApp.js";

let testPool: pg.Pool;
let saveReceiptHandler: typeof import("./save.js").default;
let pantryAppliedHandler: typeof import("./pantryApplied.js").default;
let getReceiptHandler: typeof import("./get.js").default;
let createManualExpense: typeof import("../manualExpenses.js").createManualExpense;
let dockerAvailable = false;

const USER_A = "finyk_stress_receipt_a";
const USER_B = "finyk_stress_receipt_b";

beforeAll(async () => {
  try {
    const harness = await bootIntegrationHarness({ app: false });
    testPool = harness.pool;
    vi.doMock("../../../db.js", () => ({
      query: (text: string, values?: unknown[]) => testPool.query(text, values),
      pool: testPool,
      default: testPool,
      ensureSchema: vi.fn().mockResolvedValue(undefined),
    }));
    // Push ліміту після витрати не стосується цих інваріантів і ходить у
    // сторонні таблиці; глушимо його, щоб не ділив пул із бурею.
    vi.doMock("../push/limitPush.js", () => ({
      runFinykLimitPushQuietly: vi.fn().mockResolvedValue(undefined),
    }));
    saveReceiptHandler = (await import("./save.js")).default;
    pantryAppliedHandler = (await import("./pantryApplied.js")).default;
    getReceiptHandler = (await import("./get.js")).default;
    createManualExpense = (await import("../manualExpenses.js"))
      .createManualExpense;
    dockerAvailable = true;
  } catch (err) {
    if (process.env["CI"]) throw err;
    console.warn(
      `[finyk/receipts concurrency integration] Skipping: Docker unavailable - ${String(err)}`,
    );
  }
}, INTEGRATION_TIMEOUT_MS);

afterAll(async () => {
  await shutdownIntegrationHarness();
}, INTEGRATION_TIMEOUT_MS);

beforeEach(async () => {
  if (!dockerAvailable) return;
  await truncateIntegrationTables(testPool);
  await seedIntegrationUser(testPool, USER_A);
  await seedIntegrationUser(testPool, USER_B);
});

function captureRes() {
  const res = {
    statusCode: 200,
    body: undefined as unknown,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      this.body = payload;
      return this;
    },
  };
  return res as typeof res & Response;
}

interface SavedReceipt {
  receipt: { id: number; link: { txKind: string; txRef: string } | null };
  alreadyExists: boolean;
}

function receiptBody(over: Record<string, unknown> = {}) {
  return {
    source: "vision",
    fiscalNum: null,
    store: "Сільпо",
    storeTaxId: null,
    purchasedAt: "2026-01-15T12:00:00+02:00",
    totalKopiykas: 15_000,
    items: [
      {
        position: 1,
        name: "Хліб",
        qty: 1,
        priceKopiykas: 15_000,
        sumKopiykas: 15_000,
      },
    ],
    confidence: 0.9,
    rawPayload: { model: "test" },
    category: "food",
    ...over,
  };
}

async function save(userId: string, body: unknown) {
  const res = captureRes();
  await saveReceiptHandler(
    { user: { id: userId }, body } as unknown as Request,
    res,
  );
  return { status: res.statusCode, body: res.body as SavedReceipt };
}

async function count(sql: string, params: unknown[] = []): Promise<number> {
  const { rows } = await testPool.query<{ n: string }>(sql, params);
  return Number(rows[0]?.n ?? 0);
}

async function seedMonoTx(userId: string, txId: string, amount: number) {
  await testPool.query(
    `INSERT INTO mono_account
       (user_id, mono_account_id, type, currency_code, balance, credit_limit)
     VALUES ($1, 'acct', 'black', 980, 0, 0)
     ON CONFLICT DO NOTHING`,
    [userId],
  );
  await testPool.query(
    `INSERT INTO mono_transaction
       (user_id, mono_account_id, mono_tx_id, time, amount, operation_amount,
        currency_code, description, source, raw)
     VALUES ($1, 'acct', $2, $3, $4, $4, 980, 'tx', 'webhook', '{}')`,
    [userId, txId, new Date("2026-01-15T10:00:00Z"), amount],
  );
}

describe("finyk receipts: конкурентність на справжньому Postgres", () => {
  it(
    "20 паралельних save з тим самим clientScanId: один чек, одна витрата, один лінк",
    async () => {
      if (!dockerAvailable) return;
      const body = receiptBody({ clientScanId: randomUUID() });
      const results = await Promise.all(
        Array.from({ length: 20 }, () => save(USER_A, body)),
      );
      expect(results.filter((r) => r.status === 201)).toHaveLength(1);
      expect(new Set(results.map((r) => r.body.receipt.id)).size).toBe(1);
      expect(await count(`SELECT COUNT(*) AS n FROM receipts`)).toBe(1);
      expect(await count(`SELECT COUNT(*) AS n FROM receipt_items`)).toBe(1);
      expect(
        await count(`SELECT COUNT(*) AS n FROM finyk_manual_expenses`),
      ).toBe(1);
      expect(
        await count(`SELECT COUNT(*) AS n FROM finyk_tx_receipt_links`),
      ).toBe(1);
    },
    INTEGRATION_TIMEOUT_MS,
  );

  it(
    "20 паралельних save того самого фіскального чека: один рядок, решта alreadyExists",
    async () => {
      if (!dockerAvailable) return;
      const body = receiptBody({
        source: "dps",
        fiscalNum: "4000123456",
        confidence: null,
      });
      const results = await Promise.all(
        Array.from({ length: 20 }, () => save(USER_A, body)),
      );
      expect(results.filter((r) => !r.body.alreadyExists)).toHaveLength(1);
      expect(await count(`SELECT COUNT(*) AS n FROM receipts`)).toBe(1);
      expect(
        await count(`SELECT COUNT(*) AS n FROM finyk_manual_expenses`),
      ).toBe(1);
    },
    INTEGRATION_TIMEOUT_MS,
  );

  it(
    "два різні чеки на один mono-платіж паралельно: лінк один, другий чек стає витратою",
    async () => {
      if (!dockerAvailable) return;
      await seedMonoTx(USER_A, "tx-1", -15_000);
      const [a, b] = await Promise.all([
        save(USER_A, receiptBody({ clientScanId: randomUUID() })),
        save(USER_A, receiptBody({ clientScanId: randomUUID() })),
      ]);
      const kinds = [
        a!.body.receipt.link?.txKind,
        b!.body.receipt.link?.txKind,
      ];
      expect(kinds.sort()).toEqual(["manual", "mono"]);
      expect(
        await count(
          `SELECT COUNT(*) AS n FROM finyk_tx_receipt_links WHERE tx_kind = 'mono'`,
        ),
      ).toBe(1);
    },
    INTEGRATION_TIMEOUT_MS,
  );

  it(
    "pantry-applied 20 разів паралельно: один перший момент, рівно один alreadyApplied=false",
    async () => {
      if (!dockerAvailable) return;
      const saved = await save(USER_A, receiptBody());
      const id = String(saved.body.receipt.id);
      const results = await Promise.all(
        Array.from({ length: 20 }, async () => {
          const res = captureRes();
          await pantryAppliedHandler(
            { user: { id: USER_A }, params: { id } } as unknown as Request,
            res,
          );
          return res.body as {
            pantryAppliedAt: string;
            alreadyApplied: boolean;
          };
        }),
      );
      expect(results.filter((r) => !r.alreadyApplied)).toHaveLength(1);
      expect(new Set(results.map((r) => r.pantryAppliedAt)).size).toBe(1);
    },
    INTEGRATION_TIMEOUT_MS,
  );

  it(
    "чужий користувач не читає і не позначає чек: 404, а не 200 чи 500",
    async () => {
      if (!dockerAvailable) return;
      const saved = await save(USER_A, receiptBody());
      const params = { id: String(saved.body.receipt.id) };
      await expect(
        getReceiptHandler(
          { user: { id: USER_B }, params } as unknown as Request,
          captureRes(),
        ),
      ).rejects.toMatchObject({ status: 404 });
      await expect(
        pantryAppliedHandler(
          { user: { id: USER_B }, params } as unknown as Request,
          captureRes(),
        ),
      ).rejects.toMatchObject({ status: 404 });
      const { rows } = await testPool.query<{ at: Date | null }>(
        `SELECT pantry_applied_at AS at FROM receipts`,
      );
      expect(rows[0]?.at).toBeNull();
    },
    INTEGRATION_TIMEOUT_MS,
  );

  it(
    "id чека поза int4 чи з SQL-метасимволами дає 4xx",
    async () => {
      if (!dockerAvailable) return;
      for (const id of ["99999999999", "1;DROP TABLE receipts", "1e3", "-1"]) {
        const err = await getReceiptHandler(
          { user: { id: USER_A }, params: { id } } as unknown as Request,
          captureRes(),
        ).catch((e: unknown) => e);
        // pg-помилку класу 22 errorHandler мапить на 400, тож 5xx тут лише
        // для помилки без статусу і без SQLSTATE.
        const e = err as { status?: number; code?: string } | undefined;
        const status = e?.status ?? (e?.code?.startsWith("22") ? 400 : 500);
        expect(status, id).toBeGreaterThanOrEqual(400);
        expect(status, id).toBeLessThan(500);
      }
    },
    INTEGRATION_TIMEOUT_MS,
  );
});

describe("finyk manual-expenses: паралельні однакові запити", () => {
  it(
    "20 однакових POST дають 20 витрат і 20 sync-опів: контракт ідемпотентності не обіцяє",
    async () => {
      if (!dockerAvailable) return;
      const body = {
        amount: 5000,
        category: "food",
        date: "2026-01-15",
        note: "кава",
      };
      await Promise.all(
        Array.from({ length: 20 }, async () => {
          const res = captureRes();
          await createManualExpense(
            { user: { id: USER_A }, body } as unknown as Request,
            res,
          );
          expect(res.statusCode).toBe(201);
        }),
      );
      expect(
        await count(`SELECT COUNT(*) AS n FROM finyk_manual_expenses`),
      ).toBe(20);
      expect(
        await count(
          `SELECT COUNT(*) AS n FROM sync_op_log WHERE user_id = $1`,
          [USER_A],
        ),
      ).toBe(20);
    },
    INTEGRATION_TIMEOUT_MS,
  );
});
