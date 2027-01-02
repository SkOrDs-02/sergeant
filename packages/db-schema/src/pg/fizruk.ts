import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

/**
 * Postgres schema for `fizruk_workouts` table.
 * Mirrors migration 029_fizruk_tables.sql.
 *
 * Stage 4 / PR #027 of `https://github.com/Skords-01/Sergeant/blob/d068c73a2f21881d5c1305544fe99f3ea8be81f4/docs/90-work/planning/archive/storage-roadmap.md` — normalized
 * per-session workout rows. Nested display-only data (groups, warmup,
 * cooldown, wellbeing) stored as JSONB.
 */
export const fizrukWorkouts = pgTable(
  "fizruk_workouts",
  {
    id: text()
      .notNull()
      .default(sql`gen_random_uuid()::text`),
    userId: text("user_id").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    note: text().notNull().default(""),
    groupsJson: jsonb("groups_json").notNull().default([]),
    warmupJson: jsonb("warmup_json"),
    cooldownJson: jsonb("cooldown_json"),
    wellbeingJson: jsonb("wellbeing_json"),
    /**
     * Оцінка витрачених калорій (міграція 132). Nullable навмисно: без ваги
     * в профілі оцінювати нічим, і нуль тут означав би «спалено нічого».
     */
    kcalBurned: integer("kcal_burned"),
    /**
     * Програма, сесію якої закрило тренування (міграція 171, П-10).
     * NULL = поза програмою.
     */
    programId: text("program_id"),
    /**
     * Індекс запису в `schedule` програми, з 0 (міграція 171). Не
     * `sessionKey`: він у розкладі повторюється. CHECK `>= 0` живе в SQL.
     */
    programSlot: integer("program_slot"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.id] }),
    index("fizruk_workouts_user_started_idx").on(
      table.userId,
      sql`${table.startedAt} DESC`,
    ),
    index("fizruk_workouts_user_active_idx")
      .on(table.userId, table.deletedAt)
      .where(sql`${table.deletedAt} IS NULL`),
  ],
);

/**
 * Postgres schema for `fizruk_workout_items` table.
 * Mirrors migration 029_fizruk_tables.sql.
 *
 * Per-exercise entries within a workout. Denormalized exercise metadata
 * preserved so deleted exercises don't break historical display.
 */
export const fizrukWorkoutItems = pgTable(
  "fizruk_workout_items",
  {
    id: text()
      .notNull()
      .default(sql`gen_random_uuid()::text`),
    workoutId: text("workout_id").notNull(),
    userId: text("user_id").notNull(),
    exerciseId: text("exercise_id").notNull(),
    nameUk: text("name_uk").notNull(),
    primaryGroup: text("primary_group").notNull().default(""),
    musclesPrimary: jsonb("muscles_primary").notNull().default([]),
    musclesSecondary: jsonb("muscles_secondary").notNull().default([]),
    type: text().notNull().default("strength"),
    durationSec: integer("duration_sec"),
    distanceM: integer("distance_m"),
    /**
     * Обраний варіант підказки: planned | easier | harder.
     * NULL = вибору не було (запис до появи чека готовності), і це НЕ те
     * саме, що "planned": лічильник полегшень читає NULL як обрив стрічки.
     * CHECK на значення живе в міграції 134.
     */
    chosenVariant: text("chosen_variant"),
    /**
     * Тип виміру вправи в цьому тренуванні (міграція 172, спека
     * fizruk-exercise-measure-type). NULL = запис до фічі, тип виводиться зі
     * старого `type`. CHECK на форму ідентифікатора живе в SQL, перелік
     * перевіряє sync-хендлер.
     */
    measure: text(),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.id] }),
    index("fizruk_workout_items_workout_idx").on(
      table.workoutId,
      table.sortOrder,
    ),
    index("fizruk_workout_items_user_idx").on(table.userId),
  ],
);

/**
 * Postgres schema for `fizruk_workout_sets` table.
 * Mirrors migration 029_fizruk_tables.sql.
 *
 * Per-set entries within a workout item. Core trackable: weight x reps.
 */
export const fizrukWorkoutSets = pgTable(
  "fizruk_workout_sets",
  {
    id: text()
      .notNull()
      .default(sql`gen_random_uuid()::text`),
    workoutItemId: text("workout_item_id").notNull(),
    userId: text("user_id").notNull(),
    weightKg: real("weight_kg").notNull().default(0),
    reps: integer().notNull().default(0),
    rpe: real(),
    /**
     * Секунди одного підходу (міграція 172). NULL = підхід без часу.
     * CHECK `>= 0` живе в SQL, верхню межу тримає хендлер.
     */
    durationSec: integer("duration_sec"),
    /** Метри одного підходу (міграція 172). NULL = підхід без дистанції. */
    distanceM: integer("distance_m"),
    /**
     * Явний стан «виконано» (міграція 176, спека
     * fizruk-set-done-flag-and-set-type). NULL = запис до фічі, стан
     * виводиться з значень (`isSetCompleted`).
     */
    done: boolean(),
    /**
     * Тип підходу (міграція 176): warmup | drop | failure, NULL = звичайний.
     * CHECK на форму ідентифікатора живе в SQL, перелік перевіряє хендлер.
     */
    setType: text("set_type"),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.id] }),
    index("fizruk_workout_sets_item_idx").on(
      table.workoutItemId,
      table.sortOrder,
    ),
  ],
);

/**
 * Postgres schema for `fizruk_custom_exercises` table.
 * Mirrors migration 029_fizruk_tables.sql.
 *
 * User-defined exercises. Full definition stored as JSONB.
 */
export const fizrukCustomExercises = pgTable(
  "fizruk_custom_exercises",
  {
    id: text()
      .notNull()
      .default(sql`gen_random_uuid()::text`),
    userId: text("user_id").notNull(),
    dataJson: jsonb("data_json").notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.id] }),
    index("fizruk_custom_exercises_user_idx")
      .on(table.userId)
      .where(sql`${table.deletedAt} IS NULL`),
  ],
);

/**
 * Postgres schema for `fizruk_custom_activities` table.
 * Mirrors migration 132_fizruk_kcal_and_custom_activities.sql.
 *
 * Свої заняття для короткого запису - дзеркало `fizruk_custom_exercises`:
 * увесь вміст у `data_json`, бо форма запису належить домену
 * (`ActivityDef` у `@sergeant/fizruk-domain`), а не схемі.
 */
export const fizrukCustomActivities = pgTable(
  "fizruk_custom_activities",
  {
    id: text()
      .notNull()
      .default(sql`gen_random_uuid()::text`),
    userId: text("user_id").notNull(),
    dataJson: jsonb("data_json").notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.id] }),
    index("fizruk_custom_activities_user_idx")
      .on(table.userId)
      .where(sql`${table.deletedAt} IS NULL`),
  ],
);

/**
 * Postgres schema for `fizruk_measurements` table.
 * Mirrors migrations 029_fizruk_tables.sql + 146_fizruk_measurement_fields.sql.
 *
 * Body measurements and wellbeing scores. One row per measurement session.
 * 146 додала решту полів веб-форми (жир, шия, передпліччя, стегно, литка,
 * розділені біцепси); `bicepCm` лишається як зведене значення доменного /
 * мобільного реєстру.
 */
export const fizrukMeasurements = pgTable(
  "fizruk_measurements",
  {
    id: text()
      .notNull()
      .default(sql`gen_random_uuid()::text`),
    userId: text("user_id").notNull(),
    measuredAt: timestamp("measured_at", { withTimezone: true }).notNull(),
    weightKg: real("weight_kg"),
    waistCm: real("waist_cm"),
    chestCm: real("chest_cm"),
    hipsCm: real("hips_cm"),
    bicepCm: real("bicep_cm"),
    bodyFatPct: real("body_fat_pct"),
    neckCm: real("neck_cm"),
    bicepLCm: real("bicep_l_cm"),
    bicepRCm: real("bicep_r_cm"),
    forearmLCm: real("forearm_l_cm"),
    forearmRCm: real("forearm_r_cm"),
    thighLCm: real("thigh_l_cm"),
    thighRCm: real("thigh_r_cm"),
    calfLCm: real("calf_l_cm"),
    calfRCm: real("calf_r_cm"),
    sleepHours: real("sleep_hours"),
    energyLevel: integer("energy_level"),
    mood: integer(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.id] }),
    index("fizruk_measurements_user_date_idx").on(
      table.userId,
      sql`${table.measuredAt} DESC`,
    ),
  ],
);

/**
 * Postgres schema for `fizruk_daily_log`.
 *
 * Mirrors `apps/server/src/migrations/052_fizruk_full_state.sql` and
 * the SQLite client schema in `packages/db-schema/src/sqlite/fizruk.ts`.
 *
 * Stage 12 / PR #070f-schema of `https://github.com/Skords-01/Sergeant/blob/d068c73a2f21881d5c1305544fe99f3ea8be81f4/docs/90-work/planning/archive/storage-roadmap.md`.
 * Per-row diary entries (weight, sleep, energy, mood, note); the
 * SQLite mirror omits the FK to `"user"(id)` because the client has
 * no auth schema.
 */
export const fizrukDailyLog = pgTable(
  "fizruk_daily_log",
  {
    id: text()
      .notNull()
      .default(sql`gen_random_uuid()::text`),
    userId: text("user_id").notNull(),
    entryAt: timestamp("entry_at", { withTimezone: true }).notNull(),
    weightKg: real("weight_kg"),
    sleepHours: real("sleep_hours"),
    energyLevel: integer("energy_level"),
    mood: integer(),
    note: text().notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.id] }),
    index("fizruk_daily_log_user_entry_idx").on(
      table.userId,
      sql`${table.entryAt} DESC`,
    ),
    index("fizruk_daily_log_user_active_idx")
      .on(table.userId, table.deletedAt)
      .where(sql`${table.deletedAt} IS NULL`),
  ],
);

/**
 * Postgres schema for `fizruk_monthly_plan`.
 *
 * Singleton-per-user JSONB blob backing
 * `STORAGE_KEYS.FIZRUK_MONTHLY_PLAN`. Stage 12 / PR #070f-schema.
 */
export const fizrukMonthlyPlan = pgTable("fizruk_monthly_plan", {
  userId: text("user_id").primaryKey(),
  data: jsonb().notNull().default({}),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/**
 * Postgres schema for `fizruk_plan_templates`.
 *
 * Singleton-per-user "Plan template" slot backing
 * `STORAGE_KEYS.FIZRUK_PLAN_TEMPLATE`. Stage 12 / PR #070f-schema.
 *
 * The slot can be empty (`null` JSON literal) so the column is
 * nullable rather than carrying a `'null'` string default — JSONB
 * supports a real null value, unlike the SQLite TEXT mirror.
 */
export const fizrukPlanTemplates = pgTable("fizruk_plan_templates", {
  userId: text("user_id").primaryKey(),
  data: jsonb(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/**
 * Postgres schema for `fizruk_programs`.
 *
 * Singleton-per-user active-program selection. The catalogue itself
 * is shipped with the bundle (`PROGRAM_CATALOGUE`) and is **not**
 * user state — only the active id needs to round-trip.
 *
 * Stage 12 / PR #070f-schema.
 */
export const fizrukPrograms = pgTable("fizruk_programs", {
  userId: text("user_id").primaryKey(),
  activeProgramId: text("active_program_id"),
  /** JSON проходження програми (міграція 193). */
  programRun: text("program_run"),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/**
 * Postgres schema for `fizruk_exercise_prefs`.
 * Mirrors migration `173_fizruk_exercise_prefs.sql`.
 *
 * Памʼять людини про тип виміру вправи (спека fizruk-exercise-measure-type,
 * міграція Б): рядок на вправу, `id` = id вправи каталогу чи власної.
 * PK `(user_id, id)`, LWW по `updated_at`, soft-delete = «повернути дефолт
 * каталогу». CHECK на форму `measure` живе в SQL.
 */
export const fizrukExercisePrefs = pgTable(
  "fizruk_exercise_prefs",
  {
    id: text().notNull(),
    userId: text("user_id").notNull(),
    measure: text().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => [primaryKey({ columns: [table.userId, table.id] })],
);

/**
 * Postgres schema for `fizruk_exercise_notes`.
 * Mirrors migration `192_fizruk_exercise_notes.sql`.
 * Постійна нотатка до вправи: `id` = id вправи. PK `(user_id, id)`, LWW по
 * `updated_at`, soft-delete = нотатку прибрали.
 */
export const fizrukExerciseNotes = pgTable(
  "fizruk_exercise_notes",
  {
    id: text().notNull(),
    userId: text("user_id").notNull(),
    note: text().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => [primaryKey({ columns: [table.userId, table.id] })],
);

/**
 * Postgres schema for `fizruk_settings`.
 * Mirrors migration `196_fizruk_settings.sql`.
 * Вибір людини: `id` = ключ, `value` = JSON. PK `(user_id, id)`, LWW по
 * `updated_at`, soft-delete = налаштування прибрали.
 */
export const fizrukSettings = pgTable(
  "fizruk_settings",
  {
    id: text().notNull(),
    userId: text("user_id").notNull(),
    value: text().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => [primaryKey({ columns: [table.userId, table.id] })],
);

/**
 * Postgres schema for `fizruk_exercise_aliases`.
 * Mirrors migration `185_fizruk_exercise_aliases.sql`.
 *
 * Зіставлення назви вправи з іншого застосунку з вправою Фізрука (спека
 * hubchat-attachments, PR-3): `id` = нормалізована назва зі скріна,
 * `exerciseId` = вправа каталогу чи власна. PK `(user_id, id)`, LWW по
 * `updated_at`, soft-delete = «забути зіставлення».
 */
export const fizrukExerciseAliases = pgTable(
  "fizruk_exercise_aliases",
  {
    id: text().notNull(),
    userId: text("user_id").notNull(),
    exerciseId: text("exercise_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => [primaryKey({ columns: [table.userId, table.id] })],
);

/**
 * Postgres schema for `fizruk_wellbeing`.
 *
 * Per-(user, date) wellbeing entries. Composite PK keyed on
 * `(user_id, date_key)` — one row per local-day. Stage 12 / PR
 * #070f-schema.
 */
export const fizrukWellbeing = pgTable(
  "fizruk_wellbeing",
  {
    userId: text("user_id").notNull(),
    dateKey: text("date_key").notNull(),
    mood: integer(),
    energy: integer(),
    sleepQuality: integer("sleep_quality"),
    sleepHours: real("sleep_hours"),
    notes: text().notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.dateKey] }),
    index("fizruk_wellbeing_user_active_idx")
      .on(table.userId, table.deletedAt)
      .where(sql`${table.deletedAt} IS NULL`),
  ],
);

/**
 * Postgres schema for `fizruk_workout_templates`.
 *
 * Per-row workout templates backing `STORAGE_KEYS.FIZRUK_TEMPLATES`.
 * Stage 12 / PR #070f-schema.
 */
export const fizrukWorkoutTemplates = pgTable(
  "fizruk_workout_templates",
  {
    id: text()
      .notNull()
      .default(sql`gen_random_uuid()::text`),
    userId: text("user_id").notNull(),
    name: text().notNull(),
    exerciseIds: jsonb("exercise_ids").notNull().default([]),
    groups: jsonb().notNull().default([]),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.id] }),
    index("fizruk_workout_templates_user_idx")
      .on(table.userId, sql`${table.updatedAt} DESC`)
      .where(sql`${table.deletedAt} IS NULL`),
  ],
);

/**
 * Postgres schema for `fizruk_injuries`.
 *
 * Mirrors migration `097_fizruk_injuries.sql`. Backs the "не можна" model —
 * a user-placed mark on an injured body zone that removes matching exercises
 * from recovery advice until the mark is cleared (ADR-0083, канон fizruk §5).
 *
 * `site` spans a keyspace WIDER than the 18 atlas muscle groups: it also
 * carries joints and spinal segments (`knee`, `elbow`, `shoulder`, …), because
 * a muscle-only model cannot name the injuries lifters actually get and would
 * report "враховано" while still recommending the movement (audit E-4).
 * Canonical list: `packages/fizruk-domain/src/data/injurySites.ts`.
 */
export const fizrukInjuries = pgTable(
  "fizruk_injuries",
  {
    // TEXT, not uuid — the client mints `inj_<uuid>`. A uuid column would
    // fail every push with 22P02, the exact bug migrations 094/095 fixed.
    id: text().notNull(),
    userId: text("user_id").notNull(),
    site: text().notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
    // NULL = the mark is still active. Clearing is a manual user action only.
    clearedAt: timestamp("cleared_at", { withTimezone: true }),
    note: text().notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.id] }),
    index("fizruk_injuries_user_active_idx")
      .on(table.userId, table.site)
      .where(sql`${table.deletedAt} IS NULL AND ${table.clearedAt} IS NULL`),
    index("fizruk_injuries_user_started_at_idx")
      .on(table.userId, sql`${table.startedAt} DESC`)
      .where(sql`${table.deletedAt} IS NULL`),
  ],
);
