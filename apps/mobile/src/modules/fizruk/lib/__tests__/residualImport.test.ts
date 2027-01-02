/**
 * Unit tests for `apps/mobile/src/modules/fizruk/lib/residualImport.ts`.
 *
 * Stage 12 PR #057f-tombstone-mobile-stage12 + Stage 12.5 PR
 * #057f2-tombstone-mobile-stage12-5 of
 * `https://github.com/Skords-01/Sergeant/blob/d068c73a2f21881d5c1305544fe99f3ea8be81f4/docs/90-work/planning/archive/storage-roadmap.md`. Mirror coverage of the routine
 * residual-import test slice extended to the 9 fizruk MMKV keys
 * tombstoned to date (workouts / custom-exercises / measurements +
 * daily-log / monthly-plan / workout-templates +
 * active-program / plan-template / wellbeing).
 *
 * Exercises:
 *   - early-return when no fizruk MMKV keys exist (no SQLite calls);
 *   - happy path: each MMKV blob → diff → apply → MMKV deleted;
 *   - LWW guard: residual import does NOT clobber a newer SQLite row
 *     (existing daily-log/wellbeing rows win because the import uses
 *     a stale epoch-zero `clientTs`).
 */

import Database from "better-sqlite3";
import type { SqliteMigrationClient } from "@sergeant/db-schema/migrate/sqlite";
import { MONTHLY_PLAN_STORAGE_KEY } from "@sergeant/fizruk-domain/constants";
import { STORAGE_KEYS } from "@sergeant/shared";

import { _getMMKVInstance, safeWriteLS } from "@/lib/storage";

import { migrateFizruk } from "../clientMigrate";
import { applyFizrukDualWriteOps } from "../sqliteWriter/adapter";
import { diffFizrukDualWriteOps } from "../sqliteWriter/diff";
import { importFizrukResidualFromMmkv } from "../residualImport";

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

const USER_ID = "user-fizruk-residual-stage12";
const NEW_TIMESTAMP = "2026-05-09T18:00:00.000Z";

describe("importFizrukResidualFromMmkv — Stage 12 keys", () => {
  let db: ReturnType<typeof Database>;
  let client: SqliteMigrationClient;

  beforeEach(async () => {
    db = new Database(":memory:");
    client = syncClient(db);
    await migrateFizruk(client);
    _getMMKVInstance().clearAll();
  });

  afterEach(() => {
    db.close();
    _getMMKVInstance().clearAll();
  });

  it("no-ops when no fizruk MMKV keys exist", async () => {
    const result = await importFizrukResidualFromMmkv(client, USER_ID);
    expect(result).toEqual({ imported: false, cleaned: false });
    expect(_getMMKVInstance().contains(STORAGE_KEYS.FIZRUK_DAILY_LOG)).toBe(
      false,
    );
    expect(_getMMKVInstance().contains(MONTHLY_PLAN_STORAGE_KEY)).toBe(false);
    expect(_getMMKVInstance().contains(STORAGE_KEYS.FIZRUK_TEMPLATES)).toBe(
      false,
    );
  });

  it("keeps old keys after a partial SQLite failure and safely retries", async () => {
    const dailyLog = [
      { id: "retry-log", at: "2026-05-09T08:00:00.000Z", note: "legacy log" },
    ];
    const wellbeing = [
      {
        date: "2026-05-09",
        mood: 4,
        notes: "legacy mood",
        updatedAt: "2026-05-09T08:00:00.000Z",
      },
    ];
    safeWriteLS(STORAGE_KEYS.FIZRUK_DAILY_LOG, dailyLog);
    safeWriteLS(STORAGE_KEYS.FIZRUK_WELLBEING, wellbeing);
    db.exec(`
      CREATE TRIGGER reject_legacy_wellbeing
      BEFORE INSERT ON fizruk_wellbeing
      BEGIN
        SELECT RAISE(ABORT, 'temporary wellbeing write failure');
      END
    `);

    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const first = await importFizrukResidualFromMmkv(client, USER_ID);
      expect(first.cleaned).toBe(false);
      expect(_getMMKVInstance().getString(STORAGE_KEYS.FIZRUK_DAILY_LOG)).toBe(
        JSON.stringify(dailyLog),
      );
      expect(_getMMKVInstance().getString(STORAGE_KEYS.FIZRUK_WELLBEING)).toBe(
        JSON.stringify(wellbeing),
      );
      const readLog = () =>
        client.all<{ id: string; note: string }>(
          "SELECT id, note FROM fizruk_daily_log WHERE user_id = ?",
          [USER_ID],
        );
      expect(await readLog()).toEqual([
        { id: "retry-log", note: "legacy log" },
      ]);

      db.exec("DROP TRIGGER reject_legacy_wellbeing");
      expect(await importFizrukResidualFromMmkv(client, USER_ID)).toEqual({
        imported: true,
        cleaned: true,
      });

      expect(await readLog()).toEqual([
        { id: "retry-log", note: "legacy log" },
      ]);
      expect(
        await client.all<{ notes: string }>(
          "SELECT notes FROM fizruk_wellbeing WHERE user_id = ?",
          [USER_ID],
        ),
      ).toEqual([{ notes: "legacy mood" }]);
      expect(_getMMKVInstance().contains(STORAGE_KEYS.FIZRUK_DAILY_LOG)).toBe(
        false,
      );
      expect(_getMMKVInstance().contains(STORAGE_KEYS.FIZRUK_WELLBEING)).toBe(
        false,
      );
    } finally {
      warn.mockRestore();
    }
  });

  it("imports a daily-log MMKV blob into SQLite and deletes the MMKV key", async () => {
    safeWriteLS(STORAGE_KEYS.FIZRUK_DAILY_LOG, [
      {
        id: "dl-1",
        at: "2026-05-09T08:00:00.000Z",
        weightKg: 80,
        sleepHours: 7,
        energyLevel: 3,
        mood: 4,
        note: "ok day",
      },
    ]);

    const result = await importFizrukResidualFromMmkv(client, USER_ID);

    expect(result.imported).toBe(true);
    expect(result.cleaned).toBe(true);
    expect(_getMMKVInstance().contains(STORAGE_KEYS.FIZRUK_DAILY_LOG)).toBe(
      false,
    );

    const rows = await client.all<{
      id: string;
      note: string;
      sleep_hours: number | null;
    }>(
      "SELECT id, note, sleep_hours FROM fizruk_daily_log WHERE user_id = ? ORDER BY id",
      [USER_ID],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.id).toBe("dl-1");
    expect(rows[0]?.note).toBe("ok day");
    expect(Number(rows[0]?.sleep_hours)).toBe(7);
  });

  it("imports a monthly-plan MMKV blob into SQLite and deletes the MMKV key", async () => {
    safeWriteLS(MONTHLY_PLAN_STORAGE_KEY, {
      reminderEnabled: true,
      reminderHour: 18,
      reminderMinute: 30,
      days: { "2026-05-15": { templateId: "tpl-x" } },
    });

    const result = await importFizrukResidualFromMmkv(client, USER_ID);

    expect(result.imported).toBe(true);
    expect(result.cleaned).toBe(true);
    expect(_getMMKVInstance().contains(MONTHLY_PLAN_STORAGE_KEY)).toBe(false);

    const rows = await client.all<{ data_json: string }>(
      "SELECT data_json FROM fizruk_monthly_plan WHERE user_id = ?",
      [USER_ID],
    );
    expect(rows).toHaveLength(1);
    const parsed = JSON.parse(rows[0]?.data_json ?? "{}");
    expect(parsed?.days?.["2026-05-15"]?.templateId).toBe("tpl-x");
    expect(parsed?.reminderHour).toBe(18);
  });

  it("imports a workout-templates MMKV blob into SQLite and deletes the MMKV key", async () => {
    safeWriteLS(STORAGE_KEYS.FIZRUK_TEMPLATES, [
      {
        id: "tpl-a",
        name: "Push day",
        exerciseIds: ["bench", "ohp"],
        groups: [],
        updatedAt: "2026-04-01T00:00:00.000Z",
      },
    ]);

    const result = await importFizrukResidualFromMmkv(client, USER_ID);

    expect(result.imported).toBe(true);
    expect(result.cleaned).toBe(true);
    expect(_getMMKVInstance().contains(STORAGE_KEYS.FIZRUK_TEMPLATES)).toBe(
      false,
    );

    const rows = await client.all<{ id: string; name: string }>(
      "SELECT id, name FROM fizruk_workout_templates WHERE user_id = ? ORDER BY id",
      [USER_ID],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.id).toBe("tpl-a");
    expect(rows[0]?.name).toBe("Push day");
  });

  it("drains all 3 Stage 12 keys together in a single boot", async () => {
    safeWriteLS(STORAGE_KEYS.FIZRUK_DAILY_LOG, [
      {
        id: "dl-x",
        at: "2026-05-09T08:00:00.000Z",
        weightKg: null,
        sleepHours: 6,
        energyLevel: null,
        mood: null,
        note: "",
      },
    ]);
    safeWriteLS(MONTHLY_PLAN_STORAGE_KEY, {
      reminderEnabled: false,
      reminderHour: 9,
      reminderMinute: 0,
      days: {},
    });
    safeWriteLS(STORAGE_KEYS.FIZRUK_TEMPLATES, [
      {
        id: "tpl-z",
        name: "Pull day",
        exerciseIds: [],
        groups: [],
        updatedAt: "2026-04-01T00:00:00.000Z",
      },
    ]);

    const result = await importFizrukResidualFromMmkv(client, USER_ID);

    expect(result.imported).toBe(true);
    expect(result.cleaned).toBe(true);
    expect(_getMMKVInstance().contains(STORAGE_KEYS.FIZRUK_DAILY_LOG)).toBe(
      false,
    );
    expect(_getMMKVInstance().contains(MONTHLY_PLAN_STORAGE_KEY)).toBe(false);
    expect(_getMMKVInstance().contains(STORAGE_KEYS.FIZRUK_TEMPLATES)).toBe(
      false,
    );

    const dl = await client.all(
      "SELECT id FROM fizruk_daily_log WHERE user_id = ?",
      [USER_ID],
    );
    const mp = await client.all(
      "SELECT user_id FROM fizruk_monthly_plan WHERE user_id = ?",
      [USER_ID],
    );
    const tpl = await client.all(
      "SELECT id FROM fizruk_workout_templates WHERE user_id = ?",
      [USER_ID],
    );
    expect(dl).toHaveLength(1);
    expect(mp).toHaveLength(1);
    expect(tpl).toHaveLength(1);
  });

  it("does NOT clobber a newer SQLite daily-log row (LWW guard)", async () => {
    // MMKV has a stale entry…
    safeWriteLS(STORAGE_KEYS.FIZRUK_DAILY_LOG, [
      {
        id: "dl-shared",
        at: "2026-05-09T08:00:00.000Z",
        weightKg: null,
        sleepHours: null,
        energyLevel: null,
        mood: null,
        note: "STALE_FROM_MMKV",
      },
    ]);

    // …but SQLite already holds a NEWER row for the same id.
    const applyResult = await applyFizrukDualWriteOps(
      client,
      diffFizrukDualWriteOps(
        {
          workouts: [],
          customExercises: [],
          measurements: [],
          dailyLog: [],
          monthlyPlan: null,
          workoutTemplates: [],
        },
        {
          workouts: [],
          customExercises: [],
          measurements: [],
          dailyLog: [
            {
              id: "dl-shared",
              at: "2026-05-09T08:00:00.000Z",
              weightKg: null,
              sleepHours: null,
              energyLevel: null,
              mood: null,
              note: "FRESH_FROM_SQLITE",
            },
          ],
          monthlyPlan: null,
          workoutTemplates: [],
        },
      ),
      { userId: USER_ID, clientTs: NEW_TIMESTAMP },
    );
    expect(applyResult.applied).toBeGreaterThan(0);

    await importFizrukResidualFromMmkv(client, USER_ID);

    const rows = await client.all<{ note: string }>(
      "SELECT note FROM fizruk_daily_log WHERE user_id = ? AND id = 'dl-shared'",
      [USER_ID],
    );
    // The fresh SQLite row wins because residual-import uses
    // `clientTs = epoch zero`.
    expect(rows[0]?.note).toBe("FRESH_FROM_SQLITE");
    // …and the MMKV key is still cleaned (table-level idempotency).
    expect(_getMMKVInstance().contains(STORAGE_KEYS.FIZRUK_DAILY_LOG)).toBe(
      false,
    );
  });

  // ─── Stage 12.5 / PR #057f2-tombstone-mobile-stage12-5 ────────────
  it("imports an active-program MMKV slot into SQLite and deletes the MMKV key", async () => {
    safeWriteLS(STORAGE_KEYS.FIZRUK_ACTIVE_PROGRAM, {
      activeProgramId: "ppl-3day",
    });

    const result = await importFizrukResidualFromMmkv(client, USER_ID);

    expect(result.imported).toBe(true);
    expect(result.cleaned).toBe(true);
    expect(
      _getMMKVInstance().contains(STORAGE_KEYS.FIZRUK_ACTIVE_PROGRAM),
    ).toBe(false);

    const rows = await client.all<{ active_program_id: string | null }>(
      "SELECT active_program_id FROM fizruk_programs WHERE user_id = ?",
      [USER_ID],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.active_program_id).toBe("ppl-3day");
  });

  it("imports a plan-template MMKV slot into SQLite and deletes the MMKV key", async () => {
    safeWriteLS(STORAGE_KEYS.FIZRUK_PLAN_TEMPLATE, {
      name: "PPL split",
      weekday: { "0": "tpl-push", "1": "tpl-pull" },
    });

    const result = await importFizrukResidualFromMmkv(client, USER_ID);

    expect(result.imported).toBe(true);
    expect(result.cleaned).toBe(true);
    expect(_getMMKVInstance().contains(STORAGE_KEYS.FIZRUK_PLAN_TEMPLATE)).toBe(
      false,
    );

    const rows = await client.all<{ data_json: string }>(
      "SELECT data_json FROM fizruk_plan_templates WHERE user_id = ?",
      [USER_ID],
    );
    expect(rows).toHaveLength(1);
    const parsed = JSON.parse(rows[0]?.data_json ?? "null");
    expect(parsed?.name).toBe("PPL split");
    expect(parsed?.weekday?.["0"]).toBe("tpl-push");
  });

  it("imports a wellbeing MMKV array into SQLite and deletes the MMKV key", async () => {
    safeWriteLS(STORAGE_KEYS.FIZRUK_WELLBEING, [
      {
        date: "2026-05-09",
        mood: 4,
        energy: 3,
        sleepQuality: 4,
        sleepHours: 7,
        notes: "ok day",
        updatedAt: "2026-05-09T08:00:00.000Z",
      },
      {
        date: "2026-05-10",
        mood: 5,
        energy: 5,
        sleepQuality: null,
        sleepHours: 8,
        notes: "",
        updatedAt: "2026-05-10T08:00:00.000Z",
      },
    ]);

    const result = await importFizrukResidualFromMmkv(client, USER_ID);

    expect(result.imported).toBe(true);
    expect(result.cleaned).toBe(true);
    expect(_getMMKVInstance().contains(STORAGE_KEYS.FIZRUK_WELLBEING)).toBe(
      false,
    );

    const rows = await client.all<{
      date_key: string;
      mood: number | null;
      energy: number | null;
    }>(
      "SELECT date_key, mood, energy FROM fizruk_wellbeing WHERE user_id = ? ORDER BY date_key",
      [USER_ID],
    );
    expect(rows).toHaveLength(2);
    expect(rows[0]?.date_key).toBe("2026-05-09");
    expect(rows[0]?.mood).toBe(4);
    expect(rows[1]?.date_key).toBe("2026-05-10");
    expect(rows[1]?.energy).toBe(5);
  });

  it("drains all 3 Stage 12.5 keys together in a single boot", async () => {
    safeWriteLS(STORAGE_KEYS.FIZRUK_ACTIVE_PROGRAM, {
      activeProgramId: "ul-2day",
    });
    safeWriteLS(STORAGE_KEYS.FIZRUK_PLAN_TEMPLATE, {
      name: "Upper/Lower",
      weekday: {},
    });
    safeWriteLS(STORAGE_KEYS.FIZRUK_WELLBEING, [
      {
        date: "2026-05-09",
        mood: null,
        energy: null,
        sleepQuality: null,
        sleepHours: null,
        notes: "",
        updatedAt: "2026-05-09T08:00:00.000Z",
      },
    ]);

    const result = await importFizrukResidualFromMmkv(client, USER_ID);

    expect(result.imported).toBe(true);
    expect(result.cleaned).toBe(true);
    expect(
      _getMMKVInstance().contains(STORAGE_KEYS.FIZRUK_ACTIVE_PROGRAM),
    ).toBe(false);
    expect(_getMMKVInstance().contains(STORAGE_KEYS.FIZRUK_PLAN_TEMPLATE)).toBe(
      false,
    );
    expect(_getMMKVInstance().contains(STORAGE_KEYS.FIZRUK_WELLBEING)).toBe(
      false,
    );

    const programs = await client.all(
      "SELECT user_id FROM fizruk_programs WHERE user_id = ?",
      [USER_ID],
    );
    const planTemplates = await client.all(
      "SELECT user_id FROM fizruk_plan_templates WHERE user_id = ?",
      [USER_ID],
    );
    const wellbeing = await client.all(
      "SELECT date_key FROM fizruk_wellbeing WHERE user_id = ?",
      [USER_ID],
    );
    expect(programs).toHaveLength(1);
    expect(planTemplates).toHaveLength(1);
    expect(wellbeing).toHaveLength(1);
  });

  it("does NOT clobber a newer SQLite wellbeing row (LWW guard)", async () => {
    // MMKV has a stale entry for date_key 2026-05-09…
    safeWriteLS(STORAGE_KEYS.FIZRUK_WELLBEING, [
      {
        date: "2026-05-09",
        mood: 1,
        energy: 1,
        sleepQuality: null,
        sleepHours: null,
        notes: "STALE_FROM_MMKV",
        updatedAt: "1970-01-01T00:00:00.000Z",
      },
    ]);

    // …but SQLite already holds a NEWER row for the same composite PK.
    const applyResult = await applyFizrukDualWriteOps(
      client,
      diffFizrukDualWriteOps(
        {
          workouts: [],
          customExercises: [],
          measurements: [],
          dailyLog: [],
          monthlyPlan: null,
          workoutTemplates: [],
          programs: null,
          planTemplate: null,
          wellbeing: [],
        },
        {
          workouts: [],
          customExercises: [],
          measurements: [],
          dailyLog: [],
          monthlyPlan: null,
          workoutTemplates: [],
          programs: null,
          planTemplate: null,
          wellbeing: [
            {
              dateKey: "2026-05-09",
              mood: 5,
              energy: 5,
              sleepQuality: 5,
              sleepHours: 8,
              notes: "FRESH_FROM_SQLITE",
              updatedAt: NEW_TIMESTAMP,
            },
          ],
        },
      ),
      { userId: USER_ID, clientTs: NEW_TIMESTAMP },
    );
    expect(applyResult.applied).toBeGreaterThan(0);

    await importFizrukResidualFromMmkv(client, USER_ID);

    const rows = await client.all<{ notes: string }>(
      "SELECT notes FROM fizruk_wellbeing WHERE user_id = ? AND date_key = '2026-05-09'",
      [USER_ID],
    );
    expect(rows[0]?.notes).toBe("FRESH_FROM_SQLITE");
    expect(_getMMKVInstance().contains(STORAGE_KEYS.FIZRUK_WELLBEING)).toBe(
      false,
    );
  });

  it("restores completed workouts with their ordered items, sets and checklists", async () => {
    const startedAt = "2026-05-08T17:00:00.000Z";
    const endedAt = "2026-05-08T18:00:00.000Z";
    const warmup = [{ id: "warmup", label: "Розминка", done: true }];
    const cooldown = [{ id: "cooldown", label: "Розтяжка", done: false }];
    const groups = [{ id: "group-1", itemIds: ["strength", "cardio"] }];
    safeWriteLS(STORAGE_KEYS.FIZRUK_WORKOUTS, [
      null,
      { startedAt },
      { id: "old-started", startedAt },
      {
        id: "old-completed",
        startedAt,
        endedAt,
        note: "legacy session",
        groups,
        warmup,
        cooldown,
        wellbeing: { energy: 4, mood: 3 },
        items: [
          {
            id: "strength",
            exerciseId: "squat",
            nameUk: "Присідання",
            primaryGroup: "legs",
            musclesPrimary: ["quads"],
            musclesSecondary: ["glutes"],
            sets: [
              { reps: 5, weightKg: 60, rpe: 7 },
              { reps: 4, weightKg: 65 },
            ],
          },
          {
            id: "cardio",
            exerciseId: "run",
            nameUk: "Біг",
            type: "cardio",
            durationSec: 600,
            distanceM: 1500,
          },
        ],
      },
    ]);

    expect(await importFizrukResidualFromMmkv(client, USER_ID)).toEqual({
      imported: true,
      cleaned: true,
    });
    const workouts = await client.all<{
      id: string;
      groups_json: string;
      warmup_json: string | null;
      cooldown_json: string | null;
      wellbeing_json: string | null;
    }>(
      "SELECT id, started_at, ended_at, note, groups_json, warmup_json, cooldown_json, wellbeing_json FROM fizruk_workouts WHERE user_id = ? ORDER BY id",
      [USER_ID],
    );
    expect(workouts).toMatchObject([
      {
        id: "old-completed",
        started_at: startedAt,
        ended_at: endedAt,
        note: "legacy session",
      },
      {
        id: "old-started",
        started_at: startedAt,
        ended_at: null,
        note: "",
        groups_json: "[]",
        warmup_json: null,
        cooldown_json: null,
        wellbeing_json: null,
      },
    ]);
    const completed = workouts.find((row) => row.id === "old-completed");
    if (!completed) throw new Error("Expected the completed workout");
    expect(JSON.parse(completed.groups_json)).toEqual(groups);
    expect(JSON.parse(completed.warmup_json ?? "null")).toEqual(warmup);
    expect(JSON.parse(completed.cooldown_json ?? "null")).toEqual(cooldown);
    expect(JSON.parse(completed.wellbeing_json ?? "null")).toEqual({
      energy: 4,
      mood: 3,
    });
    expect(
      await client.all(
        "SELECT id, workout_id, exercise_id, type, duration_sec, distance_m FROM fizruk_workout_items WHERE user_id = ? ORDER BY sort_order",
        [USER_ID],
      ),
    ).toEqual([
      {
        id: "strength",
        workout_id: "old-completed",
        exercise_id: "squat",
        type: "strength",
        duration_sec: null,
        distance_m: null,
      },
      {
        id: "cardio",
        workout_id: "old-completed",
        exercise_id: "run",
        type: "cardio",
        duration_sec: 600,
        distance_m: 1500,
      },
    ]);
    expect(
      await client.all(
        "SELECT workout_item_id, weight_kg, reps, rpe FROM fizruk_workout_sets WHERE user_id = ? ORDER BY sort_order",
        [USER_ID],
      ),
    ).toEqual([
      { workout_item_id: "strength", weight_kg: 60, reps: 5, rpe: 7 },
      { workout_item_id: "strength", weight_kg: 65, reps: 4, rpe: null },
    ]);
    expect(_getMMKVInstance().contains(STORAGE_KEYS.FIZRUK_WORKOUTS)).toBe(
      false,
    );
  });

  it("unwraps old custom exercises and restores precise measurements", async () => {
    const measuredAt = "2026-05-07T06:30:00.000Z";
    safeWriteLS(STORAGE_KEYS.FIZRUK_CUSTOM_EXERCISES, {
      schemaVersion: 1,
      items: [
        null,
        { nameUk: "Без ключа" },
        { id: 17, nameUk: "Власна вправа" },
      ],
    });
    safeWriteLS(STORAGE_KEYS.FIZRUK_MEASUREMENTS, [
      null,
      { id: "undated", weightKg: 65 },
      {
        id: 42,
        at: measuredAt,
        weightKg: 81.4,
        waistCm: 82.6,
        sleepHours: 7.5,
      },
    ]);
    expect(await importFizrukResidualFromMmkv(client, USER_ID)).toEqual({
      imported: true,
      cleaned: true,
    });
    expect(
      await client.all(
        "SELECT id, data_json FROM fizruk_custom_exercises WHERE user_id = ?",
        [USER_ID],
      ),
    ).toEqual([
      {
        id: "17",
        data_json: JSON.stringify({ id: "17", nameUk: "Власна вправа" }),
      },
    ]);
    expect(
      await client.all(
        "SELECT id, measured_at, weight_kg, waist_cm, sleep_hours FROM fizruk_measurements WHERE user_id = ?",
        [USER_ID],
      ),
    ).toEqual([
      {
        id: "42",
        measured_at: measuredAt,
        weight_kg: 81.4,
        waist_cm: 82.6,
        sleep_hours: 7.5,
      },
    ]);
    expect(
      _getMMKVInstance().contains(STORAGE_KEYS.FIZRUK_CUSTOM_EXERCISES),
    ).toBe(false);
    expect(_getMMKVInstance().contains(STORAGE_KEYS.FIZRUK_MEASUREMENTS)).toBe(
      false,
    );
  });

  it("cleans exhausted legacy keys without writing workouts or measurements", async () => {
    safeWriteLS(STORAGE_KEYS.FIZRUK_WORKOUTS, { items: [] });
    safeWriteLS(STORAGE_KEYS.FIZRUK_CUSTOM_EXERCISES, {
      schemaVersion: 1,
      items: [],
    });
    safeWriteLS(STORAGE_KEYS.FIZRUK_MEASUREMENTS, "invalid old list");
    expect(await importFizrukResidualFromMmkv(client, USER_ID)).toEqual({
      imported: false,
      cleaned: true,
    });
    const storage = _getMMKVInstance();
    expect(storage.contains(STORAGE_KEYS.FIZRUK_WORKOUTS)).toBe(false);
    expect(storage.contains(STORAGE_KEYS.FIZRUK_CUSTOM_EXERCISES)).toBe(false);
    expect(storage.contains(STORAGE_KEYS.FIZRUK_MEASUREMENTS)).toBe(false);
    expect(await importFizrukResidualFromMmkv(client, USER_ID)).toEqual({
      imported: false,
      cleaned: false,
    });
  });
});
