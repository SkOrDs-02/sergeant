/**
 * Integration test for the mobile Fizruk dual-write orchestrator.
 *
 * Stage 12 / PR #070f-mobile-dualwrite — mirrors the routine
 * orchestrator integration test but exercises the new entity
 * classes (daily-log, monthly-plan, workout-templates) end-to-end:
 * register context → diff → apply → parity probe → telemetry.
 */
import Database from "better-sqlite3";
import type { SqliteMigrationClient } from "@sergeant/db-schema/migrate/sqlite";
import type { WorkoutGroup } from "@sergeant/fizruk-domain";
import { migrateRoutine } from "@/modules/routine/lib/clientMigrate";

import {
  __peekDualWriteTelemetryForTests,
  __resetDualWriteTelemetryForTests,
} from "../../../../../lib/observability/dualWriteTelemetry";
import { migrateFizruk } from "../../clientMigrate";
import {
  applyFizrukFullBackupPayload,
  buildFizrukFullBackupPayload,
} from "../../fizrukBackup";
import {
  extractWorkoutSnapshots,
  peekFizrukDualWriteState,
} from "../../fizrukDualWriteState";
import {
  clearFizrukSqliteCache,
  refreshFizrukSqliteState,
} from "../../sqliteReader";
import type { FizrukDualWriteState } from "../diff";
import {
  __clearFizrukDualWriteContextForTests,
  dualWriteFizrukState,
  registerFizrukDualWriteContext,
  type FizrukDualWriteContext,
} from "../index";

function syncClient(db: ReturnType<typeof Database>): SqliteMigrationClient {
  return {
    exec(sql) {
      db.exec(sql);
    },
    run(sql, params) {
      db.prepare(sql).run(...((params ?? []) as unknown[]));
    },
    all<R extends Record<string, unknown>>(
      sql: string,
      params?: readonly unknown[],
    ): R[] {
      const stmt = db.prepare(sql);
      const result = params ? stmt.all(...(params as unknown[])) : stmt.all();
      return result as R[];
    },
  };
}

const UID = "user-1";
const TS1 = "2026-05-01T10:00:00.000Z";

const EMPTY: FizrukDualWriteState = {
  workouts: [],
  customExercises: [],
  measurements: [],
  dailyLog: [],
  monthlyPlan: null,
  workoutTemplates: [],
  programs: null,
  planTemplate: null,
  wellbeing: [],
  activeWorkout: null,
};

/**
 * Stage 12.5 / PR #070f3-active-workout-dualwrite — the active-workout
 * op writes to the shared `kv_store` table (per-device, no `user_id`
 * scope). `migrateFizruk()` does not install `kv_store`, so the test
 * harness pre-creates it to mirror the production boot sequence
 * (`bootstrapMobileKvStore` runs before any dual-write op).
 */
const KV_STORE_INIT_SQL = `
  CREATE TABLE IF NOT EXISTS kv_store (
    key        TEXT PRIMARY KEY,
    value      TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );
`;

describe("dualWriteFizrukState orchestrator (mobile, Stage 12)", () => {
  let db: ReturnType<typeof Database>;
  let client: SqliteMigrationClient;

  beforeEach(async () => {
    db = new Database(":memory:");
    client = syncClient(db);
    await migrateFizruk(client);
    db.exec(KV_STORE_INIT_SQL);
    __resetDualWriteTelemetryForTests();
  });

  afterEach(() => {
    __clearFizrukDualWriteContextForTests();
    clearFizrukSqliteCache();
    db.close();
  });

  function makeContext(
    overrides: Partial<FizrukDualWriteContext> = {},
  ): FizrukDualWriteContext {
    return {
      getUserId: () => UID,
      getMigrationClient: async () => client,
      getNow: () => TS1,
      logger: () => {},
      ...overrides,
    };
  }

  it("restores a web daily log and active program to SQLite for the next backup", async () => {
    registerFizrukDualWriteContext(makeContext());
    const entry = {
      id: "log-from-web",
      at: TS1,
      weightKg: 81.4,
      sleepHours: 7.5,
      energyLevel: 3,
      mood: 4,
      note: "Прогулянка",
    };
    const programs = { activeProgramId: "existing-program" };
    const data = {
      fizruk_daily_log_v1: JSON.stringify([entry]),
      fizruk_programs_v1: JSON.stringify(programs),
    };

    await applyFizrukFullBackupPayload({
      kind: "fizruk-full-backup",
      schemaVersion: 1,
      data,
    });

    const cache = await refreshFizrukSqliteState(client, UID);
    expect(cache.dailyLog).toEqual([entry]);
    expect(cache.programs).toEqual(programs);
    expect(buildFizrukFullBackupPayload().data).toMatchObject(data);
  });

  it("does not resolve backup restore before writing the measurement", async () => {
    let openDatabase!: (db: SqliteMigrationClient) => void;
    const pendingDb = new Promise<SqliteMigrationClient>((resolve) => {
      openDatabase = resolve;
    });
    registerFizrukDualWriteContext(
      makeContext({ getMigrationClient: () => pendingDb }),
    );
    let resolved = false;
    const restore = applyFizrukFullBackupPayload({
      data: {
        fizruk_measurements_v1: JSON.stringify([
          { id: "restored", at: TS1, weightKg: 81.4 },
        ]),
      },
    }).then(() => {
      resolved = true;
    });

    await Promise.resolve();
    const resolvedBeforeDatabase = resolved;
    openDatabase(client);
    await restore;

    expect(resolvedBeforeDatabase).toBe(false);
    const rows = await client.all(
      "SELECT weight_kg FROM fizruk_measurements WHERE id = 'restored'",
    );
    expect(rows).toEqual([{ weight_kg: 81.4 }]);
  });

  it("rejects backup restore when an in-memory SQLite write fails", async () => {
    db.exec(`CREATE TRIGGER reject_restored_measurement
      BEFORE INSERT ON fizruk_measurements
      BEGIN
        SELECT RAISE(ABORT, 'test measurement write failure');
      END;`);
    registerFizrukDualWriteContext(makeContext());

    const restore = applyFizrukFullBackupPayload({
      data: {
        fizruk_measurements_v1: JSON.stringify([
          { id: "unwritten", at: TS1, weightKg: 81.4 },
        ]),
      },
    });
    await expect(restore).rejects.toThrow("Не вдалося зберегти дані Фізрука.");
  });

  it("returns context-unset when nothing is registered", async () => {
    const next: FizrukDualWriteState = {
      ...EMPTY,
      monthlyPlan: { dataJson: "{}" },
    };
    expect(await dualWriteFizrukState(EMPTY, next)).toEqual({
      status: "skipped",
      reason: "context-unset",
    });
  });

  it("returns user-id-missing when getUserId() returns null", async () => {
    registerFizrukDualWriteContext(makeContext({ getUserId: () => null }));
    const next: FizrukDualWriteState = {
      ...EMPTY,
      monthlyPlan: { dataJson: "{}" },
    };
    expect(await dualWriteFizrukState(EMPTY, next)).toEqual({
      status: "skipped",
      reason: "user-id-missing",
    });
  });

  it("returns sqlite-unavailable on rejected getMigrationClient", async () => {
    registerFizrukDualWriteContext(
      makeContext({
        getMigrationClient: async () => {
          throw new Error("opfs unavailable");
        },
      }),
    );
    const next: FizrukDualWriteState = {
      ...EMPTY,
      monthlyPlan: { dataJson: "{}" },
    };
    expect(await dualWriteFizrukState(EMPTY, next)).toEqual({
      status: "skipped",
      reason: "sqlite-unavailable",
    });
  });

  it("preserves synced workout group settings and readiness after a mobile note edit", async () => {
    const groups: WorkoutGroup[] = [
      { id: "circuit", itemIds: ["i1", "i2"], type: "circuit", restSec: 0 },
      { id: "legacy", itemIds: ["i3", "i4"] },
    ];
    const wellbeing = { energy: null, mood: 3, sleep: 2, soreness: 4 };
    const items = ["i1", "i2", "i3", "i4"].map((id) => ({
      id,
      exerciseId: `exercise-${id}`,
      nameUk: `Вправа ${id}`,
      primaryGroup: "legs",
      musclesPrimary: ["quads"],
      musclesSecondary: [],
      type: "strength",
      sets: [{ weightKg: 25, reps: 8, rpe: 7 }],
    }));
    registerFizrukDualWriteContext(makeContext());
    expect(
      await dualWriteFizrukState(EMPTY, {
        ...EMPTY,
        workouts: [
          {
            id: "w1",
            startedAt: "2026-05-01T08:00:00.000Z",
            endedAt: "2026-05-01T09:00:00.000Z",
            note: "Початкова нотатка",
            items,
            groups,
            wellbeing,
            warmup: [{ id: "warm1", done: true, label: "Розминка" }],
            cooldown: null,
          },
        ],
      }),
    ).toMatchObject({ status: "applied", result: { applied: 1, errored: 0 } });
    const loaded = await refreshFizrukSqliteState(client, UID);
    expect(loaded.workouts[0]).toMatchObject({ groups, wellbeing });

    registerFizrukDualWriteContext(
      makeContext({ getNow: () => "2026-05-01T11:00:00.000Z" }),
    );
    const prev = peekFizrukDualWriteState() ?? EMPTY;
    const note = "Оновлена нотатка";
    const workouts = extractWorkoutSnapshots(
      loaded.workouts.map((workout) => ({ ...workout, note })),
    );
    expect(
      await dualWriteFizrukState(prev, { ...prev, workouts }),
    ).toMatchObject({ status: "applied", result: { applied: 1, errored: 0 } });

    const reloaded = await refreshFizrukSqliteState(client, UID);
    expect(reloaded.workouts[0]).toEqual({ ...loaded.workouts[0], note });
  });

  it("round-trips legacy item-level cardio measures without fabricating readiness or group settings", async () => {
    const imported = {
      id: "legacy-walk",
      startedAt: "2026-04-30T08:00:00.000Z",
      endedAt: "2026-04-30T08:15:00.000Z",
      items: [
        {
          id: "incline",
          exerciseId: "walk",
          nameUk: "Ходьба",
          type: "distance",
          durationSec: 900,
          distanceM: 1200,
        },
      ],
      groups: [],
      warmup: null,
      cooldown: [{ id: "cool1", done: false, label: "Заминка" }],
    };
    registerFizrukDualWriteContext(makeContext());
    expect(
      await dualWriteFizrukState(EMPTY, {
        ...EMPTY,
        workouts: extractWorkoutSnapshots([imported]),
      }),
    ).toMatchObject({ status: "applied", result: { applied: 1, errored: 0 } });

    const loaded = await refreshFizrukSqliteState(client, UID);
    expect(loaded.workouts[0]).toMatchObject({
      ...imported,
      wellbeing: null,
      note: "",
    });
    expect(loaded.workouts[0]?.items[0]).not.toHaveProperty("sets");
  });

  it("keeps synced measure and set details in SQLite and the outbox after a note edit", async () => {
    await migrateRoutine(client);
    await client.run(
      `INSERT INTO fizruk_workouts (id, user_id, started_at, ended_at, updated_at)
       VALUES ('w-cardio', ?, '2026-04-30T08:00:00.000Z', '2026-04-30T08:15:00.000Z', '2026-04-30T09:00:00.000Z')`,
      [UID],
    );
    await client.run(
      `INSERT INTO fizruk_workout_items
       (id, workout_id, user_id, exercise_id, name_uk, type, measure, updated_at)
       VALUES ('cardio', 'w-cardio', ?, 'walk', 'Ходьба', 'distance', 'distance_time', '2026-04-30T09:00:00.000Z')`,
      [UID],
    );
    await client.run(
      `INSERT INTO fizruk_workout_sets
       (id, workout_item_id, user_id, weight_kg, reps, duration_sec, distance_m, done, set_type, sort_order, updated_at)
       VALUES ('cardio:s0', 'cardio', ?, 0, 0, 120, 0, 0, 'warmup', 0, '2026-04-30T09:00:00.000Z'),
              ('cardio:s1', 'cardio', ?, 0, 0, 0, 250, 1, 'drop', 1, '2026-04-30T09:00:00.000Z'),
              ('cardio:s2', 'cardio', ?, 12, 8, NULL, NULL, NULL, NULL, 2, '2026-04-30T09:00:00.000Z')`,
      [UID, UID, UID],
    );

    registerFizrukDualWriteContext(makeContext());
    const loaded = await refreshFizrukSqliteState(client, UID);
    expect(loaded.workouts[0]?.items[0]).toMatchObject({
      measure: "distance_time",
      sets: [
        {
          weightKg: 0,
          reps: 0,
          durationSec: 120,
          distanceM: 0,
          done: false,
          setType: "warmup",
        },
        {
          weightKg: 0,
          reps: 0,
          durationSec: 0,
          distanceM: 250,
          done: true,
          setType: "drop",
        },
        { weightKg: 12, reps: 8 },
      ],
    });
    expect(loaded.workouts[0]?.items[0]?.sets?.[2]).toEqual({
      weightKg: 12,
      reps: 8,
    });

    const prev = peekFizrukDualWriteState() ?? EMPTY;
    const note = "Змінена нотатка";
    const workouts = extractWorkoutSnapshots(
      loaded.workouts.map((workout) => ({ ...workout, note })),
    );
    expect(
      await dualWriteFizrukState(prev, { ...prev, workouts }),
    ).toMatchObject({
      status: "applied",
      result: { applied: 1, errored: 0 },
    });

    const reloaded = await refreshFizrukSqliteState(client, UID);
    expect(reloaded.workouts[0]).toEqual({ ...loaded.workouts[0], note });
    const pending = await client.all<{ table_name: string; row: string }>(
      `SELECT table_name, row FROM sync_op_outbox WHERE user_id = ? ORDER BY id`,
      [UID],
    );
    const rowsFor = (table: string) =>
      pending
        .filter((entry) => entry.table_name === table)
        .map((entry) => JSON.parse(entry.row));
    expect(rowsFor("fizruk_workout_items")).toMatchObject([
      { id: "cardio", measure: "distance_time" },
    ]);
    expect(rowsFor("fizruk_workout_sets")).toMatchObject([
      {
        id: "cardio:s0",
        duration_sec: 120,
        distance_m: 0,
        done: false,
        set_type: "warmup",
      },
      {
        id: "cardio:s1",
        duration_sec: 0,
        distance_m: 250,
        done: true,
        set_type: "drop",
      },
      {
        id: "cardio:s2",
        duration_sec: null,
        distance_m: null,
        done: null,
        set_type: null,
      },
    ]);
  });

  it("applies Stage 12 ops end-to-end and ticks parity match", async () => {
    registerFizrukDualWriteContext(makeContext());
    const next: FizrukDualWriteState = {
      ...EMPTY,
      dailyLog: [
        {
          id: "d1",
          at: "2026-05-01T07:00:00Z",
          weightKg: 80,
          sleepHours: 7,
          energyLevel: 6,
          mood: 5,
          note: "",
        },
      ],
      monthlyPlan: { dataJson: '{"days":{}}' },
      workoutTemplates: [
        {
          id: "t1",
          name: "Push",
          exerciseIds: ["bench-press"],
          groups: [],
          updatedAt: TS1,
        },
      ],
    };
    const outcome = await dualWriteFizrukState(EMPTY, next);
    expect(outcome.status).toBe("applied");
    if (outcome.status === "applied") {
      expect(outcome.result.applied).toBe(3);
      expect(outcome.result.errored).toBe(0);
    }

    // Telemetry: applied + parity match recorded.
    const telemetry = __peekDualWriteTelemetryForTests("fizruk");
    expect(telemetry.applied).toBe(1);
    expect(telemetry.parityMatch).toBe(1);
    expect(telemetry.parityMismatch).toBe(0);
  });

  it("ticks parity mismatch when SQLite diverges from LS", async () => {
    registerFizrukDualWriteContext(makeContext());
    // Apply only the daily-log op so SQLite ends up with d1; LS-side
    // `next` will claim d2 instead → mismatch.
    const apply: FizrukDualWriteState = {
      ...EMPTY,
      dailyLog: [
        {
          id: "d1",
          at: "2026-05-01T07:00:00Z",
          weightKg: null,
          sleepHours: null,
          energyLevel: null,
          mood: null,
          note: "",
        },
      ],
    };
    await dualWriteFizrukState(EMPTY, apply);

    __resetDualWriteTelemetryForTests();

    const liedNext: FizrukDualWriteState = {
      ...EMPTY,
      dailyLog: [
        {
          id: "d2",
          at: "2026-05-02T07:00:00Z",
          weightKg: null,
          sleepHours: null,
          energyLevel: null,
          mood: null,
          note: "",
        },
      ],
    };
    await dualWriteFizrukState(apply, liedNext);

    const telemetry = __peekDualWriteTelemetryForTests("fizruk");
    expect(telemetry.parityMismatch).toBeGreaterThanOrEqual(1);
  });

  // --- Stage 12.5 -----------------------------------------------------

  it("applies Stage 12.5 ops end-to-end and ticks parity match", async () => {
    registerFizrukDualWriteContext(makeContext());
    const next: FizrukDualWriteState = {
      ...EMPTY,
      programs: { activeProgramId: "prog-1" },
      planTemplate: { dataJson: '{"id":"t1"}' },
      wellbeing: [
        {
          dateKey: "2026-05-01",
          mood: 4,
          energy: 4,
          sleepQuality: 4,
          sleepHours: 7.5,
          notes: "",
          updatedAt: TS1,
        },
      ],
    };
    const outcome = await dualWriteFizrukState(EMPTY, next);
    expect(outcome.status).toBe("applied");
    if (outcome.status === "applied") {
      expect(outcome.result.applied).toBe(3);
      expect(outcome.result.errored).toBe(0);
    }

    const telemetry = __peekDualWriteTelemetryForTests("fizruk");
    expect(telemetry.applied).toBe(1);
    expect(telemetry.parityMatch).toBe(1);
    expect(telemetry.parityMismatch).toBe(0);
  });

  // --- Stage 12.5 / PR #070f3 — active-workout end-to-end ---------

  it("applies an active-workout-set op end-to-end and writes to kv_store", async () => {
    registerFizrukDualWriteContext(makeContext());
    const next: FizrukDualWriteState = {
      ...EMPTY,
      activeWorkout: { activeWorkoutId: "w-1" },
    };
    const outcome = await dualWriteFizrukState(EMPTY, next);
    expect(outcome.status).toBe("applied");
    if (outcome.status === "applied") {
      expect(outcome.result.applied).toBe(1);
      expect(outcome.result.errored).toBe(0);
    }

    const rows = client.all<Record<string, unknown>>(
      "SELECT value FROM kv_store WHERE key = ?",
      ["fizruk_active_workout_id_v1"],
    ) as unknown as Record<string, unknown>[];
    expect(rows[0]!.value).toBe('"w-1"');

    const telemetry = __peekDualWriteTelemetryForTests("fizruk");
    expect(telemetry.parityMatch).toBeGreaterThanOrEqual(1);
    expect(telemetry.parityMismatch).toBe(0);
  });
});
