/**
 * Слабкий матч чека з операцією Monobank на справжньому Postgres, коли
 * картка не гривнева: чек завжди в гривні, а `mono_transaction.amount`
 * лежить у валюті РАХУНКУ.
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
} from "../../../test/createIntegrationApp.js";
import { matchReceiptToMono } from "./matcher.js";

let testPool: pg.Pool;
let dockerAvailable = false;

const USER = "finyk_fx_receipt_match";
const PURCHASED_AT = new Date("2026-01-15T10:05:00Z");

beforeAll(async () => {
  try {
    const harness = await bootIntegrationHarness({ app: false });
    testPool = harness.pool;
    dockerAvailable = true;
  } catch (err) {
    if (process.env["CI"]) throw err;
    console.warn(
      `[finyk/receipts matcher currency integration] Skipping: Docker unavailable - ${String(err)}`,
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
        currency_code, description, source, raw)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'tx', 'webhook', '{}')`,
    [
      USER,
      account,
      tx.id,
      new Date("2026-01-15T10:00:00Z"),
      tx.amount,
      tx.operationAmount,
      tx.operationCurrency,
    ],
  );
}

async function match(totalKopiykas: number) {
  const client = await testPool.connect();
  try {
    return await matchReceiptToMono(client, {
      userId: USER,
      fiscalNum: null,
      totalKopiykas,
      purchasedAt: PURCHASED_AT,
    });
  } finally {
    client.release();
  }
}

describe("matchReceiptToMono: валюта рахунку", () => {
  it(
    "гривнева покупка доларовою карткою матчиться за гривневою сумою операції",
    async () => {
      if (!dockerAvailable) return;
      // 620.00 ₴ у магазині, з картки списано 15.00 $.
      await seedTx({
        id: "usd-card-uah-shop",
        accountCurrency: 840,
        amount: -1_500,
        operationAmount: -62_000,
        operationCurrency: 980,
      });
      expect(await match(62_000)).toEqual({
        kind: "mono",
        monoTxId: "usd-card-uah-shop",
      });
    },
    INTEGRATION_TIMEOUT_MS,
  );

  it(
    "чек на 15.00 ₴ не чіпляється до операції на 15.00 $",
    async () => {
      if (!dockerAvailable) return;
      await seedTx({
        id: "usd-card-uah-shop",
        accountCurrency: 840,
        amount: -1_500,
        operationAmount: -62_000,
        operationCurrency: 980,
      });
      await seedTx({
        id: "usd-card-usd-shop",
        accountCurrency: 840,
        amount: -1_500,
        operationAmount: -1_500,
        operationCurrency: 840,
      });
      expect(await match(1_500)).toEqual({ kind: "none" });
    },
    INTEGRATION_TIMEOUT_MS,
  );

  it(
    "гривнева картка матчиться за сумою рахунку, як і раніше",
    async () => {
      if (!dockerAvailable) return;
      await seedTx({
        id: "uah-card",
        accountCurrency: 980,
        amount: -1_500,
        operationAmount: -1_500,
        operationCurrency: 980,
      });
      expect(await match(1_500)).toEqual({
        kind: "mono",
        monoTxId: "uah-card",
      });
    },
    INTEGRATION_TIMEOUT_MS,
  );
});
