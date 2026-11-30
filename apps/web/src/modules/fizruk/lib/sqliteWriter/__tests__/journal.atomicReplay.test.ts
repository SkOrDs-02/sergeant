import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  journalDualWrite,
  pendingDualWrites,
} from "../../../../../core/durability/dualWriteJournal.js";
import { installMemoryLocalStorage } from "../../../../../core/durability/__tests__/memoryLocalStorage.js";
import { applyFizrukDualWriteOps } from "../adapter.js";
import type { FizrukDualWriteOp } from "../diff/index.js";
import {
  __clearFizrukDualWriteContextForTests,
  registerFizrukDualWriteContext,
  triggerFizrukDualWrite,
  type FizrukDualWriteState,
} from "../index.js";
import {
  createWorkerTestSqlite,
  type WorkerTestSqlite,
} from "./workerTestSqlite.js";

/**
 * FULL-20261129-FIZRUK-14: реплей журналу після атомарного запису не дублює
 * оп-и, а запис старішої версії (без `atomic`) і далі дописує рядок, який
 * її перший прогін лишив без опа.
 */

const UID = "user-1";
const TS1 = "2026-05-01T10:00:00.000Z";
let db: WorkerTestSqlite;

type Workout = Extract<
  FizrukDualWriteOp,
  { kind: "workout-upsert" }
>["workout"];
type WorkoutSet = { weightKg: number; reps: number; done: boolean };

const workout = (
  sets: WorkoutSet[] = [{ weightKg: 60, reps: 10, done: true }],
): Workout => ({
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
      sets,
    },
  ],
  groups: [],
  warmup: null,
  cooldown: null,
  note: "",
});
const op: FizrukDualWriteOp = { kind: "workout-upsert", workout: workout() };

const outboxCount = async () =>
  (await db.client.all(`SELECT id FROM sync_op_outbox`)).length;

function register(client = db.client) {
  return registerFizrukDualWriteContext({
    getUserId: () => UID,
    getMigrationClient: async () => client,
    getNow: () => TS1,
  });
}

beforeEach(async () => {
  installMemoryLocalStorage();
  __clearFizrukDualWriteContextForTests();
  db = await createWorkerTestSqlite();
});
afterEach(async () => {
  __clearFizrukDualWriteContextForTests();
  await db.close();
});

describe("журнал Фізрука після атомарного запису", () => {
  it("новий запис журналу позначено atomic", async () => {
    register({
      ...db.client,
      all: () => new Promise(() => {}),
    } as typeof db.client);
    const empty: FizrukDualWriteState = {
      workouts: [],
      customExercises: [],
      measurements: [],
      dailyLog: [],
      monthlyPlan: null,
      workoutTemplates: [],
      injuries: [],
    };
    triggerFizrukDualWrite(empty, {
      ...empty,
      workouts: [workout()],
    } as FizrukDualWriteState);
    const [entry] = pendingDualWrites<{ atomic?: true }>("fizruk", UID);
    expect(entry?.payload.atomic).toBe(true);
  });

  it("реплей atomic-запису, чий прогін уже закомітився, не шле дублів", async () => {
    // Два підходи: дедуп черги ловить лише найновіший рядок таблиці, тож
    // зайвий оп s0 тут був би видний.
    const twoSets: FizrukDualWriteOp = {
      kind: "workout-upsert",
      workout: workout([
        { weightKg: 60, reps: 10, done: true },
        { weightKg: 70, reps: 8, done: true },
      ]),
    };
    await applyFizrukDualWriteOps(db.client, [twoSets], {
      userId: UID,
      clientTs: TS1,
    });
    const before = await outboxCount();
    expect(before).toBe(4);
    journalDualWrite("fizruk", UID, {
      ops: [twoSets],
      clientTs: TS1,
      atomic: true,
    });

    register();
    await vi.waitFor(
      () => expect(pendingDualWrites("fizruk", UID)).toEqual([]),
      { timeout: 10_000 },
    );
    expect(await outboxCount()).toBe(before);
  });

  it("запис старішої версії: рядок без опа дописується в чергу", async () => {
    // Перший прогін старої версії: рядки лягли, outbox — ні.
    await applyFizrukDualWriteOps(db.client, [op], {
      userId: UID,
      clientTs: TS1,
    });
    await db.client.run(`DELETE FROM sync_op_outbox`, []);
    journalDualWrite("fizruk", UID, { ops: [op], clientTs: TS1 });

    register();
    await vi.waitFor(async () => expect(await outboxCount()).toBe(3), {
      timeout: 10_000,
    });
  });
});
