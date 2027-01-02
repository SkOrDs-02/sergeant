import { describe, expect, it } from "vitest";
import { getTableConfig } from "drizzle-orm/sqlite-core";
import {
  fizrukWorkouts,
  fizrukWorkoutItems,
  fizrukWorkoutSets,
  fizrukCustomExercises,
  fizrukMeasurements,
  fizrukDailyLog,
  fizrukMonthlyPlan,
  fizrukPlanTemplates,
  fizrukPrograms,
  fizrukWellbeing,
  fizrukWorkoutTemplates,
  fizrukExerciseAliases,
  fizrukExerciseNotes,
  fizrukSettings,
  fizrukExercisePrefs,
} from "../sqlite/fizruk.js";
import {
  FIZRUK_CLIENT_MIGRATIONS,
  FIZRUK_MIGRATIONS_TABLE,
} from "../sqlite/migrations/index.js";

/**
 * Snapshot tests for the SQLite Drizzle schemas under `sqlite/fizruk.ts`,
 * mirroring the structural lock-down that `pg-fizruk-snapshot.test.ts`
 * applies to the Postgres source-of-truth.
 *
 * Stage 4 / PR #027 of `https://github.com/Skords-01/Sergeant/blob/d068c73a2f21881d5c1305544fe99f3ea8be81f4/docs/90-work/planning/archive/storage-roadmap.md`. Same rationale
 * as the routine snapshot tests — PG↔SQLite schemas must stay aligned so
 * push/pull round-trips are symmetric.
 */

describe("sqlite/fizrukWorkouts schema snapshot", () => {
  const config = getTableConfig(fizrukWorkouts);

  it("has the canonical table name", () => {
    expect(config.name).toBe("fizruk_workouts");
  });

  it("declares all expected columns in migration order", () => {
    const columnNames = config.columns.map((c) => c.name);
    expect(columnNames).toEqual([
      "id",
      "user_id",
      "started_at",
      "ended_at",
      "note",
      "groups_json",
      "warmup_json",
      "cooldown_json",
      "wellbeing_json",
      "kcal_burned",
      "program_id",
      "program_slot",
      "created_at",
      "updated_at",
      "deleted_at",
    ]);
  });

  it("declares column types matching `001_fizruk_tables.sql`", () => {
    const columnMap = Object.fromEntries(
      config.columns.map((c) => [c.name, c]),
    );

    expect(columnMap["id"]!.dataType).toBe("string");
    expect(columnMap["id"]!.primary).toBe(true);
    expect(columnMap["id"]!.notNull).toBe(true);

    expect(columnMap["user_id"]!.dataType).toBe("string");
    expect(columnMap["user_id"]!.notNull).toBe(true);

    expect(columnMap["started_at"]!.dataType).toBe("string");
    expect(columnMap["started_at"]!.notNull).toBe(true);

    expect(columnMap["ended_at"]!.dataType).toBe("string");
    expect(columnMap["ended_at"]!.notNull).toBe(false);

    expect(columnMap["note"]!.dataType).toBe("string");
    expect(columnMap["note"]!.notNull).toBe(true);
    expect(columnMap["note"]!.hasDefault).toBe(true);

    expect(columnMap["groups_json"]!.dataType).toBe("string");
    expect(columnMap["groups_json"]!.notNull).toBe(true);
    expect(columnMap["groups_json"]!.hasDefault).toBe(true);

    expect(columnMap["warmup_json"]!.notNull).toBe(false);
    expect(columnMap["cooldown_json"]!.notNull).toBe(false);
    expect(columnMap["wellbeing_json"]!.notNull).toBe(false);

    expect(columnMap["created_at"]!.notNull).toBe(true);
    expect(columnMap["created_at"]!.hasDefault).toBe(true);

    expect(columnMap["updated_at"]!.notNull).toBe(true);
    expect(columnMap["updated_at"]!.hasDefault).toBe(true);

    expect(columnMap["deleted_at"]!.notNull).toBe(false);
  });

  it("declares both `_lite`-suffixed indexes", () => {
    const indexNames = config.indexes.map((i) => i.config.name);
    expect(indexNames).toContain("fizruk_workouts_user_started_idx_lite");
    expect(indexNames).toContain("fizruk_workouts_user_active_idx_lite");
  });

  it("partial active index has WHERE clause on deleted_at", () => {
    const activeIdx = config.indexes.find(
      (i) => i.config.name === "fizruk_workouts_user_active_idx_lite",
    );
    expect(activeIdx).toBeDefined();
    expect(activeIdx!.config.where).toBeDefined();
  });
});

describe("sqlite/fizrukWorkoutItems schema snapshot", () => {
  const config = getTableConfig(fizrukWorkoutItems);

  it("has the canonical table name", () => {
    expect(config.name).toBe("fizruk_workout_items");
  });

  it("declares all expected columns in migration order", () => {
    const columnNames = config.columns.map((c) => c.name);
    expect(columnNames).toEqual([
      "id",
      "workout_id",
      "user_id",
      "exercise_id",
      "name_uk",
      "primary_group",
      "muscles_primary",
      "muscles_secondary",
      "type",
      "duration_sec",
      "distance_m",
      // Міграція 134 (pg) / 006 (клієнт): обраний варіант підказки.
      "chosen_variant",
      // Серверна 172 / клієнтська 010: тип виміру вправи в тренуванні.
      "measure",
      "sort_order",
      "created_at",
      "updated_at",
      "deleted_at",
    ]);
  });

  it("declares column types matching the inline migration", () => {
    const columnMap = Object.fromEntries(
      config.columns.map((c) => [c.name, c]),
    );

    expect(columnMap["id"]!.dataType).toBe("string");
    expect(columnMap["id"]!.primary).toBe(true);

    expect(columnMap["workout_id"]!.dataType).toBe("string");
    expect(columnMap["workout_id"]!.notNull).toBe(true);

    expect(columnMap["exercise_id"]!.dataType).toBe("string");
    expect(columnMap["exercise_id"]!.notNull).toBe(true);

    expect(columnMap["name_uk"]!.dataType).toBe("string");
    expect(columnMap["name_uk"]!.notNull).toBe(true);

    expect(columnMap["type"]!.dataType).toBe("string");
    expect(columnMap["type"]!.notNull).toBe(true);
    expect(columnMap["type"]!.hasDefault).toBe(true);

    expect(columnMap["sort_order"]!.dataType).toBe("number");
    expect(columnMap["sort_order"]!.notNull).toBe(true);
    expect(columnMap["sort_order"]!.hasDefault).toBe(true);

    expect(columnMap["duration_sec"]!.notNull).toBe(false);
    expect(columnMap["distance_m"]!.notNull).toBe(false);
  });

  it("declares both indexes", () => {
    const indexNames = config.indexes.map((i) => i.config.name);
    expect(indexNames).toContain("fizruk_workout_items_workout_idx_lite");
    expect(indexNames).toContain("fizruk_workout_items_user_idx_lite");
  });
});

describe("sqlite/fizrukWorkoutSets schema snapshot", () => {
  const config = getTableConfig(fizrukWorkoutSets);

  it("has the canonical table name", () => {
    expect(config.name).toBe("fizruk_workout_sets");
  });

  it("declares all expected columns in migration order", () => {
    const columnNames = config.columns.map((c) => c.name);
    expect(columnNames).toEqual([
      "id",
      "workout_item_id",
      "user_id",
      "weight_kg",
      "reps",
      "rpe",
      // Серверна 172 / клієнтська 010: секунди й метри на підхід.
      "duration_sec",
      "distance_m",
      // Серверна 176 / клієнтська 012: «виконано» і тип підходу.
      "done",
      "set_type",
      "sort_order",
      "created_at",
      "updated_at",
      "deleted_at",
    ]);
  });

  it("declares column types matching the inline migration", () => {
    const columnMap = Object.fromEntries(
      config.columns.map((c) => [c.name, c]),
    );

    expect(columnMap["id"]!.dataType).toBe("string");
    expect(columnMap["id"]!.primary).toBe(true);

    expect(columnMap["workout_item_id"]!.dataType).toBe("string");
    expect(columnMap["workout_item_id"]!.notNull).toBe(true);

    expect(columnMap["weight_kg"]!.dataType).toBe("number");
    expect(columnMap["weight_kg"]!.notNull).toBe(true);
    expect(columnMap["weight_kg"]!.hasDefault).toBe(true);

    expect(columnMap["reps"]!.dataType).toBe("number");
    expect(columnMap["reps"]!.notNull).toBe(true);
    expect(columnMap["reps"]!.hasDefault).toBe(true);

    expect(columnMap["rpe"]!.notNull).toBe(false);

    expect(columnMap["duration_sec"]!.dataType).toBe("number");
    expect(columnMap["duration_sec"]!.notNull).toBe(false);
    expect(columnMap["distance_m"]!.dataType).toBe("number");
    expect(columnMap["distance_m"]!.notNull).toBe(false);

    expect(columnMap["done"]!.dataType).toBe("number");
    expect(columnMap["done"]!.notNull).toBe(false);
    expect(columnMap["set_type"]!.dataType).toBe("string");
    expect(columnMap["set_type"]!.notNull).toBe(false);
  });

  it("declares the item index", () => {
    const indexNames = config.indexes.map((i) => i.config.name);
    expect(indexNames).toContain("fizruk_workout_sets_item_idx_lite");
  });
});

describe("sqlite/fizrukCustomExercises schema snapshot", () => {
  const config = getTableConfig(fizrukCustomExercises);

  it("has the canonical table name", () => {
    expect(config.name).toBe("fizruk_custom_exercises");
  });

  it("declares all expected columns in migration order", () => {
    const columnNames = config.columns.map((c) => c.name);
    expect(columnNames).toEqual([
      "id",
      "user_id",
      "data_json",
      "created_at",
      "updated_at",
      "deleted_at",
    ]);
  });

  it("declares column types matching the inline migration", () => {
    const columnMap = Object.fromEntries(
      config.columns.map((c) => [c.name, c]),
    );

    expect(columnMap["id"]!.dataType).toBe("string");
    expect(columnMap["id"]!.primary).toBe(true);

    expect(columnMap["data_json"]!.dataType).toBe("string");
    expect(columnMap["data_json"]!.notNull).toBe(true);
    expect(columnMap["data_json"]!.hasDefault).toBe(true);
  });

  it("declares the partial user index", () => {
    const indexNames = config.indexes.map((i) => i.config.name);
    expect(indexNames).toContain("fizruk_custom_exercises_user_idx_lite");

    const userIdx = config.indexes.find(
      (i) => i.config.name === "fizruk_custom_exercises_user_idx_lite",
    );
    expect(userIdx!.config.where).toBeDefined();
  });
});

describe("sqlite/fizrukMeasurements schema snapshot", () => {
  const config = getTableConfig(fizrukMeasurements);

  it("has the canonical table name", () => {
    expect(config.name).toBe("fizruk_measurements");
  });

  it("declares all expected columns in migration order", () => {
    const columnNames = config.columns.map((c) => c.name);
    expect(columnNames).toEqual([
      "id",
      "user_id",
      "measured_at",
      "weight_kg",
      "waist_cm",
      "chest_cm",
      "hips_cm",
      "bicep_cm",
      "body_fat_pct",
      "neck_cm",
      "bicep_l_cm",
      "bicep_r_cm",
      "forearm_l_cm",
      "forearm_r_cm",
      "thigh_l_cm",
      "thigh_r_cm",
      "calf_l_cm",
      "calf_r_cm",
      "sleep_hours",
      "energy_level",
      "mood",
      "created_at",
      "updated_at",
      "deleted_at",
    ]);
  });

  it("declares column types matching the inline migration", () => {
    const columnMap = Object.fromEntries(
      config.columns.map((c) => [c.name, c]),
    );

    expect(columnMap["id"]!.dataType).toBe("string");
    expect(columnMap["id"]!.primary).toBe(true);

    expect(columnMap["measured_at"]!.dataType).toBe("string");
    expect(columnMap["measured_at"]!.notNull).toBe(true);

    expect(columnMap["weight_kg"]!.notNull).toBe(false);
    expect(columnMap["waist_cm"]!.notNull).toBe(false);
    expect(columnMap["mood"]!.notNull).toBe(false);
  });

  it("declares the user date index", () => {
    const indexNames = config.indexes.map((i) => i.config.name);
    expect(indexNames).toContain("fizruk_measurements_user_date_idx_lite");
  });
});

describe("sqlite/fizrukDailyLog schema snapshot", () => {
  const config = getTableConfig(fizrukDailyLog);

  it("has the canonical table name", () => {
    expect(config.name).toBe("fizruk_daily_log");
  });

  it("declares all expected columns in migration order", () => {
    const columnNames = config.columns.map((c) => c.name);
    expect(columnNames).toEqual([
      "id",
      "user_id",
      "entry_at",
      "weight_kg",
      "sleep_hours",
      "energy_level",
      "mood",
      "note",
      "created_at",
      "updated_at",
      "deleted_at",
    ]);
  });

  it("declares column types matching `002_fizruk_full_state.sql`", () => {
    const columnMap = Object.fromEntries(
      config.columns.map((c) => [c.name, c]),
    );

    expect(columnMap["id"]!.dataType).toBe("string");
    expect(columnMap["id"]!.primary).toBe(true);

    expect(columnMap["user_id"]!.dataType).toBe("string");
    expect(columnMap["user_id"]!.notNull).toBe(true);

    expect(columnMap["entry_at"]!.dataType).toBe("string");
    expect(columnMap["entry_at"]!.notNull).toBe(true);

    expect(columnMap["weight_kg"]!.dataType).toBe("number");
    expect(columnMap["weight_kg"]!.notNull).toBe(false);

    expect(columnMap["sleep_hours"]!.dataType).toBe("number");
    expect(columnMap["sleep_hours"]!.notNull).toBe(false);

    expect(columnMap["mood"]!.dataType).toBe("number");
    expect(columnMap["mood"]!.notNull).toBe(false);

    expect(columnMap["note"]!.dataType).toBe("string");
    expect(columnMap["note"]!.notNull).toBe(true);
    expect(columnMap["note"]!.hasDefault).toBe(true);
  });

  it("declares both `_lite`-suffixed indexes", () => {
    const indexNames = config.indexes.map((i) => i.config.name);
    expect(indexNames).toContain("fizruk_daily_log_user_entry_idx_lite");
    expect(indexNames).toContain("fizruk_daily_log_user_active_idx_lite");
  });
});

describe("sqlite/fizrukMonthlyPlan schema snapshot", () => {
  const config = getTableConfig(fizrukMonthlyPlan);

  it("has the canonical table name", () => {
    expect(config.name).toBe("fizruk_monthly_plan");
  });

  it("declares all expected columns", () => {
    expect(config.columns.map((c) => c.name)).toEqual([
      "user_id",
      "data_json",
      "updated_at",
    ]);
  });

  it("declares user_id as primary key and data_json with empty default", () => {
    const columnMap = Object.fromEntries(
      config.columns.map((c) => [c.name, c]),
    );

    expect(columnMap["user_id"]!.primary).toBe(true);
    expect(columnMap["data_json"]!.dataType).toBe("string");
    expect(columnMap["data_json"]!.notNull).toBe(true);
    expect(columnMap["data_json"]!.hasDefault).toBe(true);
  });
});

describe("sqlite/fizrukPlanTemplates schema snapshot", () => {
  const config = getTableConfig(fizrukPlanTemplates);

  it("has the canonical table name", () => {
    expect(config.name).toBe("fizruk_plan_templates");
  });

  it("declares all expected columns", () => {
    expect(config.columns.map((c) => c.name)).toEqual([
      "user_id",
      "data_json",
      "updated_at",
    ]);
  });

  it("declares user_id as primary key and data_json with `null` default", () => {
    const columnMap = Object.fromEntries(
      config.columns.map((c) => [c.name, c]),
    );

    expect(columnMap["user_id"]!.primary).toBe(true);
    expect(columnMap["data_json"]!.dataType).toBe("string");
    expect(columnMap["data_json"]!.notNull).toBe(true);
    expect(columnMap["data_json"]!.hasDefault).toBe(true);
  });
});

describe("sqlite/fizrukPrograms schema snapshot", () => {
  const config = getTableConfig(fizrukPrograms);

  it("has the canonical table name", () => {
    expect(config.name).toBe("fizruk_programs");
  });

  it("declares all expected columns", () => {
    expect(config.columns.map((c) => c.name)).toEqual([
      "user_id",
      "active_program_id",
      "program_run",
      "updated_at",
    ]);
  });

  it("declares user_id as primary key and active_program_id nullable", () => {
    const columnMap = Object.fromEntries(
      config.columns.map((c) => [c.name, c]),
    );

    expect(columnMap["user_id"]!.primary).toBe(true);
    expect(columnMap["active_program_id"]!.dataType).toBe("string");
    expect(columnMap["active_program_id"]!.notNull).toBe(false);
  });
});

describe("sqlite/fizrukWellbeing schema snapshot", () => {
  const config = getTableConfig(fizrukWellbeing);

  it("has the canonical table name", () => {
    expect(config.name).toBe("fizruk_wellbeing");
  });

  it("declares all expected columns in migration order", () => {
    expect(config.columns.map((c) => c.name)).toEqual([
      "user_id",
      "date_key",
      "mood",
      "energy",
      "sleep_quality",
      "sleep_hours",
      "notes",
      "created_at",
      "updated_at",
      "deleted_at",
    ]);
  });

  it("declares column types matching `002_fizruk_full_state.sql`", () => {
    const columnMap = Object.fromEntries(
      config.columns.map((c) => [c.name, c]),
    );

    expect(columnMap["user_id"]!.dataType).toBe("string");
    expect(columnMap["user_id"]!.notNull).toBe(true);

    expect(columnMap["date_key"]!.dataType).toBe("string");
    expect(columnMap["date_key"]!.notNull).toBe(true);

    expect(columnMap["mood"]!.dataType).toBe("number");
    expect(columnMap["mood"]!.notNull).toBe(false);

    expect(columnMap["sleep_hours"]!.dataType).toBe("number");
    expect(columnMap["sleep_hours"]!.notNull).toBe(false);

    expect(columnMap["notes"]!.dataType).toBe("string");
    expect(columnMap["notes"]!.notNull).toBe(true);
    expect(columnMap["notes"]!.hasDefault).toBe(true);

    expect(columnMap["deleted_at"]!.notNull).toBe(false);
  });

  it("declares the composite (user_id, date_key) primary key", () => {
    const pkColumns = config.primaryKeys
      .flatMap((pk) => pk.columns.map((c) => c.name))
      .sort();
    expect(pkColumns).toEqual(["date_key", "user_id"]);
  });

  it("declares the partial active index", () => {
    const indexNames = config.indexes.map((i) => i.config.name);
    expect(indexNames).toContain("fizruk_wellbeing_user_active_idx_lite");

    const activeIdx = config.indexes.find(
      (i) => i.config.name === "fizruk_wellbeing_user_active_idx_lite",
    );
    expect(activeIdx!.config.where).toBeDefined();
  });
});

describe("sqlite/fizrukWorkoutTemplates schema snapshot", () => {
  const config = getTableConfig(fizrukWorkoutTemplates);

  it("has the canonical table name", () => {
    expect(config.name).toBe("fizruk_workout_templates");
  });

  it("declares all expected columns in migration order", () => {
    expect(config.columns.map((c) => c.name)).toEqual([
      "id",
      "user_id",
      "name",
      "exercise_ids_json",
      "groups_json",
      "last_used_at",
      "created_at",
      "updated_at",
      "deleted_at",
    ]);
  });

  it("declares column types matching `002_fizruk_full_state.sql`", () => {
    const columnMap = Object.fromEntries(
      config.columns.map((c) => [c.name, c]),
    );

    expect(columnMap["id"]!.dataType).toBe("string");
    expect(columnMap["id"]!.primary).toBe(true);

    expect(columnMap["name"]!.dataType).toBe("string");
    expect(columnMap["name"]!.notNull).toBe(true);

    expect(columnMap["exercise_ids_json"]!.dataType).toBe("string");
    expect(columnMap["exercise_ids_json"]!.notNull).toBe(true);
    expect(columnMap["exercise_ids_json"]!.hasDefault).toBe(true);

    expect(columnMap["groups_json"]!.dataType).toBe("string");
    expect(columnMap["groups_json"]!.notNull).toBe(true);
    expect(columnMap["groups_json"]!.hasDefault).toBe(true);

    expect(columnMap["last_used_at"]!.dataType).toBe("string");
    expect(columnMap["last_used_at"]!.notNull).toBe(false);

    expect(columnMap["deleted_at"]!.notNull).toBe(false);
  });

  it("declares the partial user index", () => {
    const indexNames = config.indexes.map((i) => i.config.name);
    expect(indexNames).toContain("fizruk_workout_templates_user_idx_lite");

    const userIdx = config.indexes.find(
      (i) => i.config.name === "fizruk_workout_templates_user_idx_lite",
    );
    expect(userIdx!.config.where).toBeDefined();
  });
});

describe("sqlite/fizruk migrations exports", () => {
  it("exports the 001 baseline + 002 full-state + 003 injuries + 004 pushups + 005 kcal/activities + 006 chosen-variant + 007 pushups→workouts + 008 measurement-fields + 009 program-ref + 010 set-measure + 011 exercise-prefs + 012 set-done-and-type + 013 exercise-aliases + 014 exercise-notes + 015 program-run + 016 settings migration", () => {
    expect(FIZRUK_CLIENT_MIGRATIONS).toHaveLength(16);
    expect(FIZRUK_CLIENT_MIGRATIONS[0]!.name).toBe("001_fizruk_tables.sql");
    expect(FIZRUK_CLIENT_MIGRATIONS[0]!.sql).toMatch(
      /CREATE TABLE IF NOT EXISTS fizruk_workouts/,
    );
    expect(FIZRUK_CLIENT_MIGRATIONS[0]!.sql).toMatch(
      /CREATE TABLE IF NOT EXISTS fizruk_workout_items/,
    );
    expect(FIZRUK_CLIENT_MIGRATIONS[0]!.sql).toMatch(
      /CREATE TABLE IF NOT EXISTS fizruk_workout_sets/,
    );
    expect(FIZRUK_CLIENT_MIGRATIONS[0]!.sql).toMatch(
      /CREATE TABLE IF NOT EXISTS fizruk_custom_exercises/,
    );
    expect(FIZRUK_CLIENT_MIGRATIONS[0]!.sql).toMatch(
      /CREATE TABLE IF NOT EXISTS fizruk_measurements/,
    );

    expect(FIZRUK_CLIENT_MIGRATIONS[1]!.name).toBe("002_fizruk_full_state.sql");
    expect(FIZRUK_CLIENT_MIGRATIONS[1]!.sql).toMatch(
      /CREATE TABLE IF NOT EXISTS fizruk_daily_log/,
    );
    expect(FIZRUK_CLIENT_MIGRATIONS[1]!.sql).toMatch(
      /CREATE TABLE IF NOT EXISTS fizruk_monthly_plan/,
    );
    expect(FIZRUK_CLIENT_MIGRATIONS[1]!.sql).toMatch(
      /CREATE TABLE IF NOT EXISTS fizruk_plan_templates/,
    );
    expect(FIZRUK_CLIENT_MIGRATIONS[1]!.sql).toMatch(
      /CREATE TABLE IF NOT EXISTS fizruk_programs/,
    );
    expect(FIZRUK_CLIENT_MIGRATIONS[1]!.sql).toMatch(
      /CREATE TABLE IF NOT EXISTS fizruk_wellbeing/,
    );
    expect(FIZRUK_CLIENT_MIGRATIONS[1]!.sql).toMatch(
      /CREATE TABLE IF NOT EXISTS fizruk_workout_templates/,
    );

    expect(FIZRUK_CLIENT_MIGRATIONS[2]!.name).toBe("003_fizruk_injuries.sql");
    expect(FIZRUK_CLIENT_MIGRATIONS[2]!.sql).toMatch(
      /CREATE TABLE IF NOT EXISTS fizruk_injuries/,
    );
    // `id TEXT`, never uuid — the client mints `inj_<uuid>`, and a uuid
    // column is what made every routine/nutrition push fail with 22P02
    // before migrations 094/095.
    expect(FIZRUK_CLIENT_MIGRATIONS[2]!.sql).toMatch(/id\s+TEXT PRIMARY KEY/);
    // `cleared_at IS NULL` is what "active mark" means — the partial index
    // encodes it, so a rename would silently change the hot query.
    expect(FIZRUK_CLIENT_MIGRATIONS[2]!.sql).toMatch(
      /fizruk_injuries_user_active_idx_lite[\s\S]*cleared_at IS NULL/,
    );

    expect(FIZRUK_CLIENT_MIGRATIONS[3]!.name).toBe("004_fizruk_pushups.sql");
    expect(FIZRUK_CLIENT_MIGRATIONS[3]!.sql).toMatch(
      /CREATE TABLE IF NOT EXISTS fizruk_pushups/,
    );
    expect(FIZRUK_CLIENT_MIGRATIONS[3]!.sql).toMatch(
      /PRIMARY KEY \(user_id, date_key\)/,
    );

    expect(FIZRUK_CLIENT_MIGRATIONS[4]!.name).toBe(
      "005_fizruk_kcal_and_custom_activities.sql",
    );
    expect(FIZRUK_CLIENT_MIGRATIONS[4]!.sql).toMatch(
      /ALTER TABLE fizruk_workouts ADD COLUMN kcal_burned INTEGER/,
    );
    expect(FIZRUK_CLIENT_MIGRATIONS[4]!.sql).toMatch(
      /CREATE TABLE IF NOT EXISTS fizruk_custom_activities/,
    );

    expect(FIZRUK_CLIENT_MIGRATIONS[5]!.name).toBe(
      "006_fizruk_item_chosen_variant.sql",
    );
    // Дзеркалить серверну 134. Без цієї колонки на клієнті вибір варіанта
    // не переживає перезавантаження, а лічильник полегшень завжди нуль.
    expect(FIZRUK_CLIENT_MIGRATIONS[5]!.sql).toMatch(
      /ALTER TABLE fizruk_workout_items ADD COLUMN chosen_variant TEXT/,
    );

    expect(FIZRUK_CLIENT_MIGRATIONS[6]!.name).toBe(
      "007_fizruk_pushups_to_workouts.sql",
    );
    // Конверсія йде ПЕРЕД DROP і в порядку сети → позиції → тренування:
    // predicate «уже перенесено» дивиться на fizruk_workouts, тож
    // тренування мусять вставлятись останніми.
    const sql007 = FIZRUK_CLIENT_MIGRATIONS[6]!.sql;
    expect(sql007.indexOf("INTO fizruk_workout_sets")).toBeLessThan(
      sql007.indexOf("INTO fizruk_workout_items"),
    );
    expect(sql007.indexOf("INTO fizruk_workout_items")).toBeLessThan(
      sql007.indexOf("INTO fizruk_workouts"),
    );
    expect(sql007.indexOf("INTO fizruk_workouts")).toBeLessThan(
      sql007.indexOf("DROP TABLE IF EXISTS fizruk_pushups"),
    );
    // User-scoped id — той самий, що ставить серверна 140.
    expect(sql007).toMatch(
      /'pushups:' \|\| p\.user_id \|\| ':' \|\| p\.date_key/,
    );

    // 009 дзеркалить серверну 171: привʼязка тренування до слоту програми.
    expect(FIZRUK_CLIENT_MIGRATIONS[8]!.name).toBe(
      "009_fizruk_workout_program_ref.sql",
    );
    expect(FIZRUK_CLIENT_MIGRATIONS[8]!.sql).toMatch(
      /ALTER TABLE fizruk_workouts ADD COLUMN program_id TEXT;/,
    );
    expect(FIZRUK_CLIENT_MIGRATIONS[8]!.sql).toMatch(
      /ALTER TABLE fizruk_workouts ADD COLUMN program_slot INTEGER;/,
    );

    // 010 дзеркалить серверну 172: секунди й метри підходу, тип виміру.
    expect(FIZRUK_CLIENT_MIGRATIONS[9]!.name).toBe(
      "010_fizruk_set_measure.sql",
    );
    for (const stmt of [
      /ALTER TABLE fizruk_workout_sets ADD COLUMN duration_sec INTEGER;/,
      /ALTER TABLE fizruk_workout_sets ADD COLUMN distance_m INTEGER;/,
      /ALTER TABLE fizruk_workout_items ADD COLUMN measure TEXT;/,
    ]) {
      expect(FIZRUK_CLIENT_MIGRATIONS[9]!.sql).toMatch(stmt);
    }

    // 011 дзеркалить серверну 173: памʼять типу виміру вправи.
    expect(FIZRUK_CLIENT_MIGRATIONS[10]!.name).toBe(
      "011_fizruk_exercise_prefs.sql",
    );
    expect(FIZRUK_CLIENT_MIGRATIONS[10]!.sql).toMatch(
      /CREATE TABLE IF NOT EXISTS fizruk_exercise_prefs/,
    );
    expect(FIZRUK_CLIENT_MIGRATIONS[10]!.sql).toMatch(
      /PRIMARY KEY \(user_id, id\)/,
    );

    // 012 дзеркалить серверну 176: «виконано» і тип підходу.
    expect(FIZRUK_CLIENT_MIGRATIONS[11]!.name).toBe(
      "012_fizruk_set_done_and_type.sql",
    );
    for (const stmt of [
      /ALTER TABLE fizruk_workout_sets ADD COLUMN done INTEGER;/,
      /ALTER TABLE fizruk_workout_sets ADD COLUMN set_type TEXT;/,
    ]) {
      expect(FIZRUK_CLIENT_MIGRATIONS[11]!.sql).toMatch(stmt);
    }

    // 013 дзеркалить серверну 185: памʼять назв вправ зі скрінів.
    expect(FIZRUK_CLIENT_MIGRATIONS[12]!.name).toBe(
      "013_fizruk_exercise_aliases.sql",
    );
    expect(FIZRUK_CLIENT_MIGRATIONS[12]!.sql).toMatch(
      /CREATE TABLE IF NOT EXISTS fizruk_exercise_aliases/,
    );

    // 014 дзеркалить серверну 192: постійна нотатка до вправи.
    expect(FIZRUK_CLIENT_MIGRATIONS[13]!.name).toBe(
      "014_fizruk_exercise_notes.sql",
    );
    expect(FIZRUK_CLIENT_MIGRATIONS[13]!.sql).toMatch(
      /CREATE TABLE IF NOT EXISTS fizruk_exercise_notes/,
    );

    // 015 дзеркалить серверну 193: проходження програми.
    expect(FIZRUK_CLIENT_MIGRATIONS[14]!.name).toBe(
      "015_fizruk_program_run.sql",
    );
    expect(FIZRUK_CLIENT_MIGRATIONS[14]!.sql).toMatch(
      /ALTER TABLE fizruk_programs ADD COLUMN program_run TEXT;/,
    );

    // 016 дзеркалить серверну 196: вибір людини.
    expect(FIZRUK_CLIENT_MIGRATIONS[15]!.name).toBe("016_fizruk_settings.sql");
    expect(FIZRUK_CLIENT_MIGRATIONS[15]!.sql).toMatch(
      /CREATE TABLE IF NOT EXISTS fizruk_settings/,
    );

    expect(FIZRUK_CLIENT_MIGRATIONS[7]!.name).toBe(
      "008_fizruk_measurement_fields.sql",
    );
    // Дзеркалить серверну 146. Тільки ADD COLUMN: `bicep_cm` лишається
    // (поле доменного/мобільного реєстру), тож двофазний DROP не потрібен.
    const sql008 = FIZRUK_CLIENT_MIGRATIONS[7]!.sql;
    for (const column of [
      "body_fat_pct",
      "neck_cm",
      "bicep_l_cm",
      "bicep_r_cm",
      "forearm_l_cm",
      "forearm_r_cm",
      "thigh_l_cm",
      "thigh_r_cm",
      "calf_l_cm",
      "calf_r_cm",
    ]) {
      expect(sql008).toContain(
        `ALTER TABLE fizruk_measurements ADD COLUMN ${column} REAL;`,
      );
    }
    expect(sql008).not.toMatch(/DROP/);
  });

  it("uses a separate `__fizruk_migrations` ledger table", () => {
    expect(FIZRUK_MIGRATIONS_TABLE).toBe("__fizruk_migrations");
  });
});

describe("sqlite/fizrukExercisePrefs schema snapshot", () => {
  const config = getTableConfig(fizrukExercisePrefs);

  it("has the canonical table name", () => {
    expect(config.name).toBe("fizruk_exercise_prefs");
  });

  it("declares all expected columns (серверна 173, клієнтська 011)", () => {
    expect(config.columns.map((c) => c.name)).toEqual([
      "id",
      "user_id",
      "measure",
      "created_at",
      "updated_at",
      "deleted_at",
    ]);
  });

  it("keys on (user_id, id), measure NOT NULL, deleted_at nullable", () => {
    const columnMap = Object.fromEntries(
      config.columns.map((c) => [c.name, c]),
    );
    expect(config.primaryKeys).toHaveLength(1);
    expect(config.primaryKeys[0]!.columns.map((c) => c.name)).toEqual([
      "user_id",
      "id",
    ]);
    expect(columnMap["measure"]!.notNull).toBe(true);
    expect(columnMap["deleted_at"]!.notNull).toBe(false);
    expect(config.indexes).toHaveLength(0);
  });
});

describe("sqlite/fizrukExerciseNotes schema snapshot", () => {
  const config = getTableConfig(fizrukExerciseNotes);

  it("has the canonical table name", () => {
    expect(config.name).toBe("fizruk_exercise_notes");
  });

  it("declares all expected columns (серверна 192, клієнтська 014)", () => {
    expect(config.columns.map((c) => c.name)).toEqual([
      "id",
      "user_id",
      "note",
      "created_at",
      "updated_at",
      "deleted_at",
    ]);
  });

  it("keys on (user_id, id), note NOT NULL, deleted_at nullable", () => {
    const columnMap = Object.fromEntries(
      config.columns.map((c) => [c.name, c]),
    );
    expect(config.primaryKeys).toHaveLength(1);
    expect(config.primaryKeys[0]!.columns.map((c) => c.name)).toEqual([
      "user_id",
      "id",
    ]);
    expect(columnMap["note"]!.notNull).toBe(true);
    expect(columnMap["deleted_at"]!.notNull).toBe(false);
    expect(config.indexes).toHaveLength(0);
  });
});

describe("sqlite/fizrukSettings schema snapshot", () => {
  const config = getTableConfig(fizrukSettings);

  it("has the canonical table name", () => {
    expect(config.name).toBe("fizruk_settings");
  });

  it("declares all expected columns (серверна 196, клієнтська 016)", () => {
    expect(config.columns.map((c) => c.name)).toEqual([
      "id",
      "user_id",
      "value",
      "created_at",
      "updated_at",
      "deleted_at",
    ]);
  });

  it("keys on (user_id, id), value NOT NULL, deleted_at nullable", () => {
    const columnMap = Object.fromEntries(
      config.columns.map((c) => [c.name, c]),
    );
    expect(config.primaryKeys).toHaveLength(1);
    expect(config.primaryKeys[0]!.columns.map((c) => c.name)).toEqual([
      "user_id",
      "id",
    ]);
    expect(columnMap["value"]!.notNull).toBe(true);
    expect(columnMap["deleted_at"]!.notNull).toBe(false);
    expect(config.indexes).toHaveLength(0);
  });
});

describe("sqlite/fizrukExerciseAliases schema snapshot", () => {
  const config = getTableConfig(fizrukExerciseAliases);

  it("declares all expected columns (серверна 185, клієнтська 013)", () => {
    expect(config.name).toBe("fizruk_exercise_aliases");
    expect(config.columns.map((c) => c.name)).toEqual([
      "id",
      "user_id",
      "exercise_id",
      "created_at",
      "updated_at",
      "deleted_at",
    ]);
  });

  it("keys on (user_id, id), exercise_id NOT NULL", () => {
    const columnMap = Object.fromEntries(
      config.columns.map((c) => [c.name, c]),
    );
    expect(config.primaryKeys[0]!.columns.map((c) => c.name)).toEqual([
      "user_id",
      "id",
    ]);
    expect(columnMap["exercise_id"]!.notNull).toBe(true);
    expect(columnMap["deleted_at"]!.notNull).toBe(false);
  });
});
