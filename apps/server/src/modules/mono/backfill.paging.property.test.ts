// Гортання виписки бекфілом на довільних даних банку: справжній цикл
// `backfill.ts` проти фейкового Monobank (до 500 рядків за запит, найновіші
// першими, межі включні, порядок рівних секунд довільний). Інваріанти:
//   - жоден запит не ширший за ліміт Monobank (31 доба + 1 година);
//   - якщо жодна секунда не має 500+ операцій, бекфіл бачить УСІ операції
//     трьох вікон, і кожне вікно звіряється з повним набором id;
//   - звірка холдів (вона позначає відсутні холди скасованими) ніколи не
//     отримує «повне» вікно, у якому бракує хоч однієї операції банку.
import fc from "fast-check";
import type { Request, Response } from "express";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  upserted: new Set<string>(),
  reconciled: [] as { from: number; to: number; ids: string[] }[],
}));
const bank = vi.hoisted(() => ({
  items: [] as { id: string; time: number; tie: number }[],
  requests: [] as { from: number; to: number }[],
}));

vi.mock("../../db.js", () => ({
  query: vi.fn(async (sql: string, params: unknown[] = []) => {
    if (sql.includes("SELECT token_ciphertext")) {
      return { rows: [{ token_ciphertext: Buffer.from("x") }] };
    }
    if (sql.includes("SELECT mono_account_id")) {
      return { rows: [{ mono_account_id: "acc" }] };
    }
    if (sql.includes("INSERT INTO mono_transaction")) {
      db.upserted.add(String(params[2]));
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes("SET deleted_at = NOW()")) {
      db.reconciled.push({
        from: Number(params[2]),
        to: Number(params[3]),
        ids: [...(params[5] as string[])],
      });
    }
    return { rows: [], rowCount: 0 };
  }),
}));
vi.mock("../../lib/bankProxy.js", () => ({
  bankProxyFetch: vi.fn(async ({ path }: { path: string }) => {
    const [from, to] = path.split("/").slice(-2).map(Number) as [
      number,
      number,
    ];
    bank.requests.push({ from, to });
    const page = bank.items
      .filter((t) => t.time >= from && t.time <= to)
      .sort((a, b) => b.time - a.time || a.tie - b.tie)
      .slice(0, 500)
      .map((t) => ({
        id: t.id,
        time: t.time,
        amount: -100,
        operationAmount: -100,
        currencyCode: 980,
        hold: true,
      }));
    return { status: 200, body: JSON.stringify(page) };
  }),
}));
vi.mock("./tokenStore.js", () => ({
  monoKeyRing: () => ({ current: { version: 1, key: Buffer.alloc(32) } }),
  decryptAndLazyReencrypt: vi.fn(async () => "fake-token"),
}));
vi.mock("../../obs/logger.js", () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import {
  __getActiveBackfills,
  __setBackfillSleep,
  backfillHandler,
  backfillProgressHandler,
} from "./backfill.js";
import { __resetBackfillLeases } from "./backfillGuard.js";
import {
  MONO_HISTORY_WINDOWS,
  MONO_STATEMENT_WINDOW_SEC,
  monoHistoryWindows,
} from "./statementWindows.js";

const NOW = 1_765_000_000;
const OLDEST = NOW - MONO_HISTORY_WINDOWS * (MONO_STATEMENT_WINDOW_SEC + 1) + 1;
const MONO_REQUEST_LIMIT_SEC = 31 * 86_400 + 3_600;

const res = (): Response => {
  const r = {
    statusCode: 200,
    body: undefined as unknown,
    status(c: number) {
      r.statusCode = c;
      return r;
    },
    json(b: unknown) {
      r.body = b;
      return r;
    },
  };
  return r as unknown as Response;
};
const req = { user: { id: "u1" }, body: {} } as unknown as Request;

async function runBackfill(): Promise<void> {
  await backfillHandler(req, res());
  await vi.waitFor(
    async () => {
      const r = res();
      await backfillProgressHandler(req, r);
      const status = (r as unknown as { body: { status: string } }).body.status;
      if (status === "running") throw new Error("running");
      expect(status).toBe("completed");
    },
    { timeout: 20_000, interval: 1 },
  );
}

beforeEach(() => {
  // Лише годинник: таймери справжні, інакше фоновий цикл бекфілу не дійде.
  vi.useFakeTimers({ toFake: ["Date"], now: NOW * 1000 });
  __setBackfillSleep(async () => {});
  __resetBackfillLeases();
  __getActiveBackfills().clear();
  db.upserted.clear();
  db.reconciled = [];
  bank.requests = [];
});
afterEach(() => vi.useRealTimers());

/** Час у межах трьох вікон з «гарячими» секундами (часті рівні мітки). */
const txTime = fc.oneof(
  fc.integer({ min: OLDEST - 5_000, max: NOW }),
  fc.constantFrom(
    NOW,
    OLDEST,
    NOW - MONO_STATEMENT_WINDOW_SEC,
    NOW - 77,
    OLDEST + 1,
  ),
);

function bankFrom(times: number[], ties: number[]) {
  return times.map((time, i) => ({ id: `t${i}`, time, tie: ties[i] ?? i }));
}

function inWindowIds(from: number, to: number): string[] {
  return bank.items
    .filter((t) => t.time >= from && t.time <= to)
    .map((t) => t.id)
    .sort();
}

describe("бекфіл: гортання виписки на довільних даних банку", () => {
  it("без секунд на 500+ операцій: усі операції трьох вікон зібрано, кожне вікно звірено повним набором", async () => {
    let paged = 0;
    await fc.assert(
      fc.asyncProperty(
        fc.array(txTime, { maxLength: 1_400, size: "max" }),
        fc.array(fc.nat(), { maxLength: 1_400, size: "max" }),
        async (times, ties) => {
          const perSecond = new Map<number, number>();
          for (const t of times) perSecond.set(t, (perSecond.get(t) ?? 0) + 1);
          fc.pre([...perSecond.values()].every((n) => n < 500));
          bank.items = bankFrom(times, ties);
          db.upserted.clear();
          db.reconciled = [];
          bank.requests = [];

          await runBackfill();

          for (const r of bank.requests) {
            expect(r.to - r.from).toBeLessThanOrEqual(MONO_REQUEST_LIMIT_SEC);
          }
          if (bank.requests.length > 3) paged += 1;
          const expected = bank.items
            .filter((t) => t.time >= OLDEST && t.time <= NOW)
            .map((t) => t.id)
            .sort();
          expect([...db.upserted].sort()).toEqual(expected);
          const windows = monoHistoryWindows(NOW);
          const nonEmpty = windows.filter(
            (w) => inWindowIds(w.from, w.to).length,
          );
          expect(db.reconciled).toHaveLength(nonEmpty.length);
          for (const call of db.reconciled) {
            expect([...call.ids].sort()).toEqual(
              inWindowIds(call.from, call.to),
            );
          }
        },
      ),
      { numRuns: 60 },
    );
    // Генератор справді доводить до гортання сторінок, а не лише до одного запиту на вікно.
    expect(paged).toBeGreaterThan(5);
  }, 120_000);

  it("із секундою на 500+ операцій: звірка ніколи не бачить «повного» вікна з пропусками", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(txTime, { maxLength: 400, size: "max" }),
        fc.integer({ min: 500, max: 900 }),
        fc.integer({ min: OLDEST, max: NOW }),
        fc.array(fc.nat(), { maxLength: 1_300, size: "max" }),
        async (times, burst, burstAt, ties) => {
          bank.items = bankFrom(
            [...times, ...Array(burst).fill(burstAt)],
            ties,
          );
          db.upserted.clear();
          db.reconciled = [];
          bank.requests = [];

          await runBackfill();

          for (const call of db.reconciled) {
            expect([...call.ids].sort()).toEqual(
              inWindowIds(call.from, call.to),
            );
          }
          expect(bank.requests.length).toBeLessThanOrEqual(3 * 20);
        },
      ),
      { numRuns: 40 },
    );
  }, 120_000);
});
