// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SqliteMigrationClient } from "@sergeant/db-schema/migrate/sqlite";

import {
  __resetSqliteDbForTests,
  getSqliteDb,
} from "../../../../../core/db/sqlite.js";
import { supportsAtomicBatch } from "../../../../../core/db/sqliteBatch.js";
import {
  inProcessWorkerKinds,
  installInProcessSqliteWorker,
  uninstallInProcessSqliteWorker,
  type InProcessWorkerLegacy,
} from "../../../../../core/db/__tests__/inProcessSqliteWorker.js";
import { migrateFizruk } from "../../clientMigrate.js";
import { applyFizrukDualWriteOps } from "../adapter.js";
import type { FizrukDualWriteOp } from "../diff/index.js";

/**
 * FULL-20261129-FIZRUK-14: воркер старішої версії, що не знає `batch`.
 * Запис не має губитись і не має висіти: адаптер іде покроковим шляхом.
 * Повний шлях прод-коду: `getSqliteDb()` → воркер → `migrationClient()`.
 */

vi.stubGlobal("crossOriginIsolated", true);

const UID = "user-1";
const TS1 = "2026-05-01T10:00:00.000Z";

const op: FizrukDualWriteOp = {
  kind: "workout-upsert",
  workout: {
    id: "w1",
    startedAt: "2026-05-01T10:00:00Z",
    endedAt: "2026-05-01T11:00:00Z",
    items: [
      {
        id: "bench",
        exerciseId: "bench",
        nameUk: "Жим",
        primaryGroup: "chest",
        musclesPrimary: ["chest"],
        musclesSecondary: [],
        type: "strength",
        sets: [{ weightKg: 60, reps: 10, done: true }],
      },
    ],
    groups: [],
    warmup: null,
    cooldown: null,
    note: "",
  },
};

async function openClient(
  legacy: InProcessWorkerLegacy,
): Promise<SqliteMigrationClient> {
  installInProcessSqliteWorker({ legacy });
  const client = (await getSqliteDb()).migrationClient();
  await migrateFizruk(client);
  return client;
}

async function written(client: SqliteMigrationClient) {
  const sets = await client.all(
    `SELECT id FROM fizruk_workout_sets WHERE deleted_at IS NULL`,
  );
  const outbox = await client.all<{ table_name: string }>(
    `SELECT table_name FROM sync_op_outbox ORDER BY table_name`,
  );
  return { sets: sets.length, outbox: outbox.map((r) => r.table_name) };
}

beforeEach(() => {
  __resetSqliteDbForTests();
  // Без OPFS: база відкривається в памʼяті воркера, як у sqlite.roundtrip.
  Object.defineProperty(globalThis.navigator, "storage", {
    value: undefined,
    configurable: true,
  });
});
afterEach(() => {
  __resetSqliteDbForTests();
  uninstallInProcessSqliteWorker();
});

describe("воркер без batch", () => {
  it("відкриття без позначки batch: пакетів не шле, рядок і оп записані", async () => {
    const client = await openClient("no-batch-flag");
    expect(supportsAtomicBatch(client)).toBe(false);

    const result = await applyFizrukDualWriteOps(client, [op], {
      userId: UID,
      clientTs: TS1,
    });

    expect(result.errored).toBe(0);
    expect(inProcessWorkerKinds).not.toContain("batch");
    expect(await written(client)).toEqual({
      sets: 1,
      outbox: [
        "fizruk_workout_items",
        "fizruk_workout_sets",
        "fizruk_workouts",
      ],
    });
  });

  it("воркер відповів «невідомий kind» на batch: запис покроково, здатність вимкнено", async () => {
    const client = await openClient("batch-unknown");
    expect(supportsAtomicBatch(client)).toBe(true);

    const result = await applyFizrukDualWriteOps(client, [op], {
      userId: UID,
      clientTs: TS1,
    });

    expect(result.errored).toBe(0);
    expect(inProcessWorkerKinds.filter((k) => k === "batch")).toHaveLength(1);
    expect(supportsAtomicBatch(client)).toBe(false);
    expect(await written(client)).toEqual({
      sets: 1,
      outbox: [
        "fizruk_workout_items",
        "fizruk_workout_sets",
        "fizruk_workouts",
      ],
    });
  });
});
