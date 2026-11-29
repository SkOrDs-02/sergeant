import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SqliteMigrationClient } from "@sergeant/db-schema/migrate/sqlite";

import { applyFizrukDualWriteOps } from "../adapter.js";
import type { FizrukDualWriteOp } from "../diff/index.js";
import { createTestSqlite, type TestSqliteHandle } from "./testSqlite.js";

/**
 * Реплей журналу не застосовує скорочення `liveRowUnchanged`: локальний
 * upsert пройшов, enqueue в outbox упав (або вкладку вбито між двома
 * стейтментами) -> на буті рядок «не змінився», і без цього оп назавжди
 * лишався б лише на пристрої.
 */

let handle: TestSqliteHandle;
const UID = "user-1";
const TS1 = "2026-05-01T10:00:00.000Z";
const silent = () => {};

const workout = (): FizrukDualWriteOp => ({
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
});

async function outboxTables(): Promise<string[]> {
  const rows = await handle.client.all<{ table_name: string }>(
    `SELECT table_name FROM sync_op_outbox ORDER BY id`,
  );
  return rows.map((r) => r.table_name);
}

function failingOutboxClient(): SqliteMigrationClient {
  return {
    ...handle.client,
    run: (sql: string, params?: readonly unknown[]) => {
      if (/INTO sync_op_outbox/i.test(sql)) {
        throw new Error("SQLITE_BUSY: outbox");
      }
      return handle.client.run(sql, params ?? []);
    },
  } as unknown as SqliteMigrationClient;
}

beforeEach(async () => {
  handle = await createTestSqlite();
});
afterEach(() => handle.close());

describe("реплей журналу дописує outbox після збою enqueue", () => {
  it("збій enqueue -> звичайний повтор бачить 'не змінився' і нічого не шле; реплей дописує outbox", async () => {
    await applyFizrukDualWriteOps(failingOutboxClient(), [workout()], {
      userId: UID,
      clientTs: TS1,
      logger: silent,
    });
    expect(await outboxTables()).toEqual([]);

    // Звичайний (не-реплейний) шлях лишається оптимізованим.
    await applyFizrukDualWriteOps(handle.client, [workout()], {
      userId: UID,
      clientTs: TS1,
      logger: silent,
    });
    expect(await outboxTables()).toEqual([]);

    await applyFizrukDualWriteOps(handle.client, [workout()], {
      userId: UID,
      clientTs: TS1,
      logger: silent,
      replay: true,
    });
    expect((await outboxTables()).sort()).toEqual([
      "fizruk_workout_items",
      "fizruk_workout_sets",
      "fizruk_workouts",
    ]);
  });

  it("два пристрої: реплей дописує лише рядок цього запису, незмінений підхід не шле", async () => {
    const T1 = "2026-05-01T12:00:00.000Z";
    const twoSets = (reps0: number): FizrukDualWriteOp => {
      const op = workout() as Extract<
        FizrukDualWriteOp,
        { kind: "workout-upsert" }
      >;
      const item = op.workout.items[0]!;
      return {
        kind: "workout-upsert",
        workout: {
          ...op.workout,
          items: [
            {
              ...item,
              sets: [
                { weightKg: 60, reps: reps0, done: true },
                { weightKg: 70, reps: 5, done: true },
              ],
            },
          ],
        },
      };
    };
    await applyFizrukDualWriteOps(handle.client, [twoSets(10)], {
      userId: UID,
      clientTs: TS1,
      logger: silent,
    });
    const baseline = (await outboxTables()).length;

    // 12:00: змінено лише s0, enqueue впав.
    await applyFizrukDualWriteOps(failingOutboxClient(), [twoSets(11)], {
      userId: UID,
      clientTs: T1,
      logger: silent,
    });
    expect((await outboxTables()).length).toBe(baseline);

    await applyFizrukDualWriteOps(handle.client, [twoSets(11)], {
      userId: UID,
      clientTs: T1,
      logger: silent,
      replay: true,
    });
    const rows = await handle.client.all<{ table_name: string; row: string }>(
      `SELECT table_name, row FROM sync_op_outbox ORDER BY id`,
    );
    const fresh = rows.slice(baseline);
    const setIds = fresh
      .filter((r) => r.table_name === "fizruk_workout_sets")
      .map((r) => (JSON.parse(r.row) as { id: string }).id);
    expect(setIds).toEqual(["bench:s0"]);
  });
});
