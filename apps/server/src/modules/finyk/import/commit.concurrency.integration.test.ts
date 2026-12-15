/**
 * Конкурентність і цілісність журналу імпорту на справжньому Postgres:
 * паралельні commit-и того самого файлу, undo навперебій із повторним
 * commit-ом, переплетені користувачі, дублікати id у тілі й commit на
 * максимумі рядків. Оракул простий: що лежить у таблицях після бурі, а не
 * лише що відповіли хендлери.
 *
 * Без Docker локально тест пропускається; у CI падає.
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
import type { Request, Response } from "express";
import type pg from "pg";
import { IMPORT_COMMIT_MAX_ROWS } from "@sergeant/shared";
import {
  INTEGRATION_TIMEOUT_MS,
  bootIntegrationHarness,
  seedIntegrationUser,
  shutdownIntegrationHarness,
  truncateIntegrationTables,
} from "../../../test/createIntegrationApp.js";

let testPool: pg.Pool;
let commitImportHandler: typeof import("./commit.js").default;
let batches: typeof import("./batches.js");
let dockerAvailable = false;

const USER_A = "finyk_stress_import_a";
const USER_B = "finyk_stress_import_b";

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
    commitImportHandler = (await import("./commit.js")).default;
    batches = await import("./batches.js");
    dockerAvailable = true;
  } catch (err) {
    if (process.env["CI"]) throw err;
    console.warn(
      `[finyk/import concurrency integration] Skipping: Docker unavailable - ${String(err)}`,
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

interface CommitBody {
  batchId: number;
  created: number;
  skipped: { monoMatched: number; duplicate: number };
  rows: Array<{ id: string; status: string }>;
}

interface Row {
  date: string;
  amountKopiykas: number;
  direction: "expense" | "income";
  description: string;
  category: string;
  occurrenceIndex?: number;
}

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

async function commit(userId: string, rows: Row[]): Promise<CommitBody> {
  const res = captureRes();
  await commitImportHandler(
    {
      user: { id: userId },
      body: { source: "bank_statement", profile: "privat24", rows },
    } as unknown as Request,
    res,
  );
  return res.body as CommitBody;
}

async function undo(userId: string, batchId: number) {
  const res = captureRes();
  await batches.deleteImportBatchHandler(
    {
      user: { id: userId },
      params: { id: String(batchId) },
    } as unknown as Request,
    res,
  );
  return res.body as { tombstoned: number; batch: { status: string } };
}

function fileRows(n: number, tag = "АТБ"): Row[] {
  return Array.from({ length: n }, (_, i) => ({
    date: `2026-01-${String((i % 28) + 1).padStart(2, "0")}`,
    amountKopiykas: 1000 + i,
    direction: "expense" as const,
    description: `${tag} ${i}`,
    category: "food",
    occurrenceIndex: 0,
  }));
}

async function liveRowCount(userId: string): Promise<number> {
  const { rows } = await testPool.query<{ n: string }>(
    `SELECT COUNT(*) AS n FROM finyk_manual_expenses
      WHERE user_id = $1 AND deleted_at IS NULL`,
    [userId],
  );
  return Number(rows[0]?.n ?? 0);
}

/** Кожен батч чесний: rows_created = довжина created_row_ids без повторів,
 * і кожен id з цього списку справді існує в таблиці цього користувача. */
async function expectBatchLedgerConsistent(userId: string): Promise<void> {
  const { rows } = await testPool.query<{
    id: string;
    rows_total: number;
    rows_created: number;
    rows_skipped: number;
    created_row_ids: string[];
  }>(
    `SELECT id, rows_total, rows_created, rows_skipped, created_row_ids
       FROM import_batches WHERE user_id = $1`,
    [userId],
  );
  for (const b of rows) {
    const ids = b.created_row_ids;
    expect(new Set(ids).size, `batch ${b.id} дублює id`).toBe(ids.length);
    expect(b.rows_created, `batch ${b.id}`).toBe(ids.length);
    expect(b.rows_created + b.rows_skipped).toBe(b.rows_total);
    const { rows: found } = await testPool.query<{ n: string }>(
      `SELECT COUNT(*) AS n FROM finyk_manual_expenses
        WHERE user_id = $1 AND id = ANY($2::text[])`,
      [userId, ids],
    );
    expect(Number(found[0]?.n)).toBe(ids.length);
  }
}

describe("finyk import commit: конкурентність на справжньому Postgres", () => {
  it(
    "20 паралельних commit-ів того самого файлу: рядки не дублюються, created ділиться рівно раз",
    async () => {
      if (!dockerAvailable) return;
      const rows = fileRows(40);
      const results = await Promise.all(
        Array.from({ length: 20 }, () => commit(USER_A, rows)),
      );
      expect(results.reduce((s, r) => s + r.created, 0)).toBe(40);
      expect(await liveRowCount(USER_A)).toBe(40);
      for (const r of results) {
        expect(r.created + r.skipped.duplicate).toBe(40);
      }
      await expectBatchLedgerConsistent(USER_A);

      // Кожен живий рядок рівно один insert-оп на батч; ключі ідемпотентності
      // різні між батчами, тож оп-лог тримає щонайбільше 20 записів на рядок.
      const { rows: ops } = await testPool.query<{ n: string }>(
        `SELECT COUNT(*) AS n FROM sync_op_log WHERE user_id = $1`,
        [USER_A],
      );
      expect(Number(ops[0]?.n)).toBe(20 * 40);
    },
    INTEGRATION_TIMEOUT_MS,
  );

  it(
    "undo навперебій із повторним commit-ом: видалене не воскресає, журнал цілісний",
    async () => {
      if (!dockerAvailable) return;
      const rows = fileRows(30);
      const first = await commit(USER_A, rows);
      expect(first.created).toBe(30);

      const storm = await Promise.all([
        ...Array.from({ length: 5 }, () => undo(USER_A, first.batchId)),
        ...Array.from({ length: 5 }, () => commit(USER_A, rows)),
      ]);
      const undos = storm.slice(0, 5) as Array<{ tombstoned: number }>;
      const recommits = storm.slice(5) as CommitBody[];

      // Tombstone рівно один раз, навіть якщо undo-и бігли разом.
      expect(undos.reduce((s, u) => s + u.tombstoned, 0)).toBe(30);
      // Повторний commit або бачить живий рядок (duplicate), або вже
      // tombstone; створити заново той самий id він не може.
      for (const r of recommits) {
        expect(r.created).toBe(0);
      }
      expect(await liveRowCount(USER_A)).toBe(0);
      await expectBatchLedgerConsistent(USER_A);
    },
    INTEGRATION_TIMEOUT_MS,
  );

  it(
    "переплетені користувачі: кожен бачить і скасовує лише своє",
    async () => {
      if (!dockerAvailable) return;
      const rows = fileRows(10);
      const [a, b] = await Promise.all([
        commit(USER_A, rows),
        commit(USER_B, rows),
        ...Array.from({ length: 6 }, (_, i) =>
          commit(i % 2 ? USER_A : USER_B, rows),
        ),
      ]);
      expect(await liveRowCount(USER_A)).toBe(10);
      expect(await liveRowCount(USER_B)).toBe(10);

      // Ті самі рядки в обох користувачів дають різні id (userId у хеші).
      const idsA = new Set(a?.rows.map((r) => r.id));
      expect(b?.rows.some((r) => idsA.has(r.id))).toBe(false);

      // B не може ні прочитати, ні скасувати батч A.
      await expect(undo(USER_B, a!.batchId)).rejects.toMatchObject({
        status: 404,
      });
      const res = captureRes();
      await expect(
        batches.getImportBatchHandler(
          {
            user: { id: USER_B },
            params: { id: String(a!.batchId) },
          } as unknown as Request,
          res,
        ),
      ).rejects.toMatchObject({ status: 404 });
      expect(await liveRowCount(USER_A)).toBe(10);
    },
    INTEGRATION_TIMEOUT_MS,
  );

  it(
    "дубль явного occurrenceIndex у тілі: один рядок у БД і чесні лічильники",
    async () => {
      if (!dockerAvailable) return;
      const row: Row = {
        date: "2026-01-15",
        amountKopiykas: 5000,
        direction: "expense",
        description: "Кава",
        category: "cafe",
        occurrenceIndex: 0,
      };
      const body = await commit(USER_A, [row, { ...row }]);
      expect(await liveRowCount(USER_A)).toBe(1);
      expect(body.created).toBe(1);
      expect(body.rows.map((r) => r.status)).toEqual(["created", "duplicate"]);
      await expectBatchLedgerConsistent(USER_A);
    },
    INTEGRATION_TIMEOUT_MS,
  );

  it(
    `commit на максимумі (${IMPORT_COMMIT_MAX_ROWS} рядків) - одна транзакція під стелею часу`,
    async () => {
      if (!dockerAvailable) return;
      const rows = fileRows(IMPORT_COMMIT_MAX_ROWS);
      const started = performance.now();
      const body = await commit(USER_A, rows);
      const elapsed = performance.now() - started;
      expect(body.created).toBe(IMPORT_COMMIT_MAX_ROWS);
      expect(body.rows).toHaveLength(IMPORT_COMMIT_MAX_ROWS);
      expect(elapsed).toBeLessThan(30_000);
      const { rows: b } = await testPool.query<{ n: string }>(
        `SELECT COUNT(*) AS n FROM import_batches WHERE user_id = $1`,
        [USER_A],
      );
      expect(Number(b[0]?.n)).toBe(1);
      await expectBatchLedgerConsistent(USER_A);
    },
    INTEGRATION_TIMEOUT_MS,
  );

  it(
    "збій посеред commit-у відкочує і рядки, і батч, і оп-и",
    async () => {
      if (!dockerAvailable) return;
      // NUL у описі Postgres у jsonb не приймає: оп падає вже після INSERT
      // рядків, тож перевіряємо, що ROLLBACK прибрав усе.
      const rows = [...fileRows(5), { ...fileRows(1, "Зламаний\u0000")[0]! }];
      await expect(commit(USER_A, rows)).rejects.toMatchObject({
        code: expect.stringMatching(/^22/),
      });
      expect(await liveRowCount(USER_A)).toBe(0);
      const { rows: b } = await testPool.query<{ n: string }>(
        `SELECT (SELECT COUNT(*) FROM import_batches) +
                (SELECT COUNT(*) FROM sync_op_log) AS n`,
      );
      expect(Number(b[0]?.n)).toBe(0);
    },
    INTEGRATION_TIMEOUT_MS,
  );
});
