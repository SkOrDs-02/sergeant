/**
 * Серверний набір виключень для push ліміту на справжньому Postgres:
 * скасування на валютній картці. Гривнева сума ніг рахується за курсом НБУ
 * кожного свого дня, тож пара впізнається лише за сумою у валюті рахунку.
 *
 * Без Docker локально пропускається; у CI (`process.env.CI`) падає.
 */
import type pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  bootIntegrationHarness,
  INTEGRATION_TIMEOUT_MS,
  seedIntegrationUser,
  shutdownIntegrationHarness,
  truncateIntegrationTables,
} from "../../../test/createIntegrationApp.js";
import { finykPushDbFromPool, type FinykPushDb } from "./db.js";
import {
  finykExcludedTxIds,
  loadFinykSpendAux,
  loadFinykTransactions,
} from "./spendData.js";

let pool: pg.Pool;
let db: FinykPushDb;
let skipReason: string | null = null;

const USER = "finyk_push_fx_refund";
const FROM = new Date("2026-11-01T00:00:00.000Z");
const DEBIT_AT = new Date("2026-11-10T10:00:00.000Z");
const CREDIT_AT = new Date("2026-11-12T10:00:00.000Z");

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
  await truncateIntegrationTables(pool);
  await seedIntegrationUser(pool, USER);
});

async function seedTx(tx: {
  id: string;
  account: string;
  accountCurrency: number;
  time: Date;
  amount: number;
  amountUah: number | null;
  description: string;
}): Promise<void> {
  await pool.query(
    `INSERT INTO mono_account (user_id, mono_account_id, currency_code)
     VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
    [USER, tx.account, tx.accountCurrency],
  );
  await pool.query(
    `INSERT INTO mono_transaction
       (user_id, mono_account_id, mono_tx_id, time, amount, operation_amount,
        currency_code, mcc, description, raw, source, amount_uah)
     VALUES ($1, $2, $3, $4, $5, $5, $6, 4722, $7, '{}'::jsonb, 'webhook', $8)`,
    [
      USER,
      tx.account,
      tx.id,
      tx.time,
      tx.amount,
      tx.accountCurrency,
      tx.description,
      tx.amountUah,
    ],
  );
}

async function excluded(): Promise<Set<string>> {
  const transactions = await loadFinykTransactions(db, USER, FROM.getTime());
  const aux = await loadFinykSpendAux(db, USER, "finyk_limit_");
  return finykExcludedTxIds(aux, transactions);
}

describe("набір виключень push ліміту: скасування на валютній картці", () => {
  it("списання і скасування з різною гривнею, але тими самими центами, обидва поза витратами", async () => {
    // 10.00 $ за курсом 41.25 і 41.40.
    await seedTx({
      id: "usd-debit",
      account: "acct_usd",
      accountCurrency: 840,
      time: DEBIT_AT,
      amount: -1_000,
      amountUah: -41_250,
      description: "Booking.com",
    });
    await seedTx({
      id: "usd-credit",
      account: "acct_usd",
      accountCurrency: 840,
      time: CREDIT_AT,
      amount: 1_000,
      amountUah: 41_400,
      description: "Скасування. Booking.com",
    });

    const ids = await excluded();
    expect(ids.has("usd-debit")).toBe(true);
    expect(ids.has("usd-credit")).toBe(true);
  });

  it("часткове скасування у валюті рахунку лишає списання у витратах", async () => {
    await seedTx({
      id: "usd-debit",
      account: "acct_usd",
      accountCurrency: 840,
      time: DEBIT_AT,
      amount: -1_000,
      amountUah: -41_250,
      description: "Booking.com",
    });
    await seedTx({
      id: "usd-credit",
      account: "acct_usd",
      accountCurrency: 840,
      time: CREDIT_AT,
      amount: 900,
      amountUah: 37_260,
      description: "Скасування. Booking.com",
    });

    const ids = await excluded();
    expect(ids.has("usd-debit")).toBe(false);
  });

  it("гривнева картка парується за сумою рахунку, як і раніше", async () => {
    await seedTx({
      id: "uah-debit",
      account: "acct_uah",
      accountCurrency: 980,
      time: DEBIT_AT,
      amount: -18_900,
      amountUah: null,
      description: "Uklon",
    });
    await seedTx({
      id: "uah-credit",
      account: "acct_uah",
      accountCurrency: 980,
      time: CREDIT_AT,
      amount: 18_900,
      amountUah: null,
      description: "Скасування. Uklon",
    });

    const ids = await excluded();
    expect(ids.has("uah-debit")).toBe(true);
    expect(ids.has("uah-credit")).toBe(true);
  });
});
