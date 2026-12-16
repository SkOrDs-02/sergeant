/**
 * Матчер чеків Сільпо на справжньому Postgres, коли картка не гривнева:
 * чек завжди в гривні, а `mono_transaction.amount` лежить у валюті РАХУНКУ.
 *
 * Без Docker локально тест пропускається; у CI падає.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type pg from "pg";
import {
  INTEGRATION_TIMEOUT_MS,
  bootIntegrationHarness,
  seedIntegrationUser,
  shutdownIntegrationHarness,
  truncateIntegrationTables,
} from "../../test/createIntegrationApp.js";
import { matchAndLink } from "./receiptsMatch.js";
import type { QueryFn } from "./tokenStore.js";

let testPool: pg.Pool;
let dockerAvailable = false;

const USER = "silpo_fx_receipt_match";
// Матчер бере чеки за останні 90 днів від NOW(), тож дата відносна.
const PURCHASED_AT = new Date(Date.now() - 2 * 60 * 60 * 1000);

const queryFn: QueryFn = ((text: string, values?: unknown[]) =>
  testPool.query(text, values)) as QueryFn;

beforeAll(async () => {
  try {
    const harness = await bootIntegrationHarness({ app: false });
    testPool = harness.pool;
    dockerAvailable = true;
  } catch (err) {
    if (process.env["CI"]) throw err;
    console.warn(
      `[silpo/receiptsMatch currency integration] Skipping: Docker unavailable - ${String(err)}`,
    );
  }
}, INTEGRATION_TIMEOUT_MS);

afterAll(async () => {
  await shutdownIntegrationHarness();
}, INTEGRATION_TIMEOUT_MS);

beforeEach(async () => {
  if (!dockerAvailable) return;
  await truncateIntegrationTables(testPool);
  await seedIntegrationUser(testPool, USER);
});

async function seedReceipt(receiptId: string, totalKop: number): Promise<void> {
  await testPool.query(
    `INSERT INTO silpo_receipts
       (user_id, receipt_id, purchased_at, channel, total_kop, raw)
     VALUES ($1, $2, $3, 'offline', $4, '{}')`,
    [USER, receiptId, PURCHASED_AT, totalKop],
  );
}

async function seedTx(tx: {
  id: string;
  accountCurrency: number;
  amount: number;
  operationAmount: number;
  operationCurrency: number;
}): Promise<void> {
  const account = `acct-${tx.accountCurrency}`;
  await testPool.query(
    `INSERT INTO mono_account
       (user_id, mono_account_id, type, currency_code, balance, credit_limit)
     VALUES ($1, $2, 'black', $3, 0, 0)
     ON CONFLICT DO NOTHING`,
    [USER, account, tx.accountCurrency],
  );
  await testPool.query(
    `INSERT INTO mono_transaction
       (user_id, mono_account_id, mono_tx_id, time, amount, operation_amount,
        currency_code, mcc, description, source, raw)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 5411, 'Сільпо', 'webhook', '{}')`,
    [
      USER,
      account,
      tx.id,
      PURCHASED_AT,
      tx.amount,
      tx.operationAmount,
      tx.operationCurrency,
    ],
  );
}

async function links(): Promise<Array<{ tx: string; receipt: string }>> {
  const { rows } = await testPool.query<{ tx: string; receipt: string }>(
    `SELECT transaction_id AS tx, receipt_id AS receipt
       FROM silpo_tx_receipt_links WHERE user_id = $1
      ORDER BY transaction_id`,
    [USER],
  );
  return rows;
}

describe("matchAndLink: валюта рахунку", () => {
  it(
    "гривнева покупка доларовою карткою матчиться за гривневою сумою операції",
    async () => {
      if (!dockerAvailable) return;
      // 620.00 ₴ у магазині, з картки списано 15.00 $.
      await seedReceipt("r-620", 62_000);
      await seedTx({
        id: "usd-card-uah-shop",
        accountCurrency: 840,
        amount: -1_500,
        operationAmount: -62_000,
        operationCurrency: 980,
      });
      const result = await matchAndLink(USER, queryFn);
      expect(result.matched).toBe(1);
      expect(await links()).toEqual([
        { tx: "usd-card-uah-shop", receipt: "r-620" },
      ]);
    },
    INTEGRATION_TIMEOUT_MS,
  );

  it(
    "чек на 15.00 ₴ не чіпляється до операції, де 15.00 це долари рахунку",
    async () => {
      if (!dockerAvailable) return;
      await seedReceipt("r-15", 1_500);
      await seedTx({
        id: "usd-card-usd-shop",
        accountCurrency: 840,
        amount: -1_500,
        operationAmount: -1_500,
        operationCurrency: 840,
      });
      const result = await matchAndLink(USER, queryFn);
      expect(result.matched).toBe(0);
      expect(await links()).toEqual([]);
    },
    INTEGRATION_TIMEOUT_MS,
  );

  it(
    "гривнева картка матчиться за сумою рахунку, як і раніше",
    async () => {
      if (!dockerAvailable) return;
      await seedReceipt("r-15", 1_500);
      await seedTx({
        id: "uah-card",
        accountCurrency: 980,
        amount: -1_500,
        operationAmount: -1_500,
        operationCurrency: 980,
      });
      const result = await matchAndLink(USER, queryFn);
      expect(result.matched).toBe(1);
      expect(await links()).toEqual([{ tx: "uah-card", receipt: "r-15" }]);
    },
    INTEGRATION_TIMEOUT_MS,
  );
});
