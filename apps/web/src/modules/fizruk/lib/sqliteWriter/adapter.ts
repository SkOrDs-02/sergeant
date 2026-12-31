import {
  createApplyOps,
  toIntOrNull,
  type ApplyDualWriteOptions,
  type ApplyDualWriteResult,
  type DualWriteLogger,
  type DualWriteRuntime,
} from "@sergeant/dualwrite-core";
import type { SqliteMigrationClient } from "@sergeant/db-schema/migrate/sqlite";
import { logger as webLogger } from "@shared/lib";

import { supportsAtomicBatch } from "../../../../core/db/sqliteBatch.js";
import {
  enqueueOutboxUpsert,
  type OutboxUpsertInput,
} from "../../../../core/syncEngine/enqueueOutboxUpsert.js";
import {
  createStagedWriteClient,
  noteStagedRow,
  stagedRowIds,
} from "../../../../core/syncEngine/stagedWriteClient.js";
import {
  softDeleteCustomActivity,
  upsertCustomActivity,
} from "./adapter.customActivities.js";
import {
  softDeleteExerciseAlias,
  upsertExerciseAlias,
} from "./adapter.exerciseAliases.js";
import { exerciseNoteHandlers } from "./adapter.exerciseNotes.js";
import {
  softDeleteExercisePref,
  upsertExercisePref,
} from "./adapter.exercisePrefs.js";
import { setPrograms } from "./adapter.programs.js";
import {
  softDeleteMeasurement,
  upsertMeasurement,
} from "./adapter.measurements.js";
import { reconcileRemovedChildren } from "./adapter.reconcile.js";
import type {
  FizrukCustomExerciseSnapshot,
  FizrukDualWriteOp,
  FizrukItemSnapshot,
  FizrukWorkoutSnapshot,
} from "./diff/index.js";
import {
  CUSTOM_EXERCISE_DELETE_SQL,
  CUSTOM_EXERCISE_UPSERT_SQL,
  setMonthlyPlan,
  softDeleteDailyLog,
  softDeleteInjury,
  softDeleteWorkoutTemplate,
  upsertDailyLog,
  upsertInjury,
  upsertWorkoutTemplate,
  WORKOUT_DELETE_SQL,
  WORKOUT_ITEMS_CASCADE_SQL,
  WORKOUT_ITEM_UPSERT_SQL,
  WORKOUT_UPSERT_SQL,
} from "./adapter.sql.js";
import {
  itemMeasureColumn,
  upsertWorkoutSet,
  readChildren,
  type LiveChildren,
} from "./adapter.sets.js";
import { liveRowUnchanged } from "./adapter.unchanged.js";

/**
 * Async SQLite-side adapter for the Fizruk dual-write layer.
 *
 * Stage 12 PR #070f-dualwrite. Migrated onto `@sergeant/dualwrite-core` in
 * ADR-0073 крок 4: the op-loop is now `createApplyOps` (best-effort —
 * aligned with every other pipeline in Open Question #1,
 * PR #112) and every table's SQL is emitted by the shared `buildLwwUpsert` /
 * `buildDelete` / `buildReconcileChildren` builders. Behaviour and emitted
 * SQL are byte-identical to the previous hand-written adapter — see
 * `adapter.snapshot.test.ts`.
 *
 * Design notes:
 *
 * - Best-effort: every op is wrapped in try/catch. A single failed op
 *   does NOT abort the rest.
 * - Idempotent: upserts use ON CONFLICT(id) DO UPDATE with LWW guard.
 * - LWW guard: updates only apply when the incoming `clientTs` is
 *   strictly newer than the local `updated_at`.
 * - `fizruk_workout_items` / `fizruk_workout_sets` cascade deletes stay
 *   hand-written: the workout-delete cascade fans out across two child
 *   tables in one op (including a `workout_item_id IN (SELECT …)` subquery
 *   for sets), a shape `buildReconcileChildren` doesn't model.
 * - Sync-v2 outbox bridge: кожен локальний запис синк-таблиці ставить свій
 *   оп `enqueueOutboxUpsert` (awaited; помилка ковтається на місці).
 * - Атомарність (FULL-20261129-FIZRUK-14): на клієнті з `batch` (база у
 *   воркері) усі записи одного виклику, і рядки, і оп-и черги, збираються в
 *   пакет (`stagedWriteClient.ts`) і комітяться однією транзакцією. Збій
 *   коміту або постановки в чергу не лишає ні рядка, ні опа: результат
 *   `errored = ops.length`, журнал лишається для реплею.
 * - Читання в пакеті НЕ бачать його ж записів. `liveRowUnchanged` читає
 *   рядок до того, як виклик його пише. Каскади видалення (`reconcile`,
 *   `softDeleteWorkout`) збирають id читанням, тому кожен записаний у пакеті
 *   рядок позначається (`noteStagedRow`), і каскад відкидає такі id
 *   (`stagedRowIds`): вправа, перенесена з тренування A в B, де B оброблено
 *   раніше за A, не отримує tombstone ні сама, ні її підходи. Сам `UPDATE`
 *   каскаду за предикатом її не чіпає: на коміті в неї вже інший батько й
 *   `updated_at = clientTs`. Новий обробник, що читає рядок, записаний
 *   раніше в тому ж виклику, мусить діяти так само.
 */

export type { ApplyDualWriteOptions, ApplyDualWriteResult, DualWriteLogger };

const DEFAULT_LOGGER: DualWriteLogger = (level, message, meta) => {
  if (level === "warn") {
    webLogger.warn(`[fizruk.dualWrite] ${message}`, meta ?? {});
  }
};

const applyOps = createApplyOps<FizrukDualWriteOp>({
  handlers: {
    "workout-upsert": async (client, op, rt) => {
      await upsertWorkout(client, op.workout, rt);
      return "applied";
    },
    "workout-delete": async (client, op, rt) => {
      await softDeleteWorkout(client, op.workoutId, rt);
      return "applied";
    },
    "custom-exercise-upsert": async (client, op, rt) => {
      await upsertCustomExercise(client, op.exercise, rt);
      return "applied";
    },
    "custom-exercise-delete": async (client, op, rt) => {
      await softDeleteCustomExercise(client, op.exerciseId, rt);
      return "applied";
    },
    "custom-activity-upsert": async (client, op, rt) => {
      await upsertCustomActivity(client, op.activity, rt);
      return "applied";
    },
    "custom-activity-delete": async (client, op, rt) => {
      await softDeleteCustomActivity(client, op.activityId, rt);
      return "applied";
    },
    ...exerciseNoteHandlers,
    "exercise-pref-upsert": async (client, op, rt) => {
      await upsertExercisePref(client, op.pref, rt);
      return "applied";
    },
    "exercise-pref-delete": async (client, op, rt) => {
      await softDeleteExercisePref(client, op.exerciseId, rt);
      return "applied";
    },
    "exercise-alias-upsert": async (client, op, rt) => {
      await upsertExerciseAlias(client, op.alias, rt);
      return "applied";
    },
    "exercise-alias-delete": async (client, op, rt) => {
      await softDeleteExerciseAlias(client, op.aliasKey, rt);
      return "applied";
    },
    "measurement-upsert": async (client, op, rt) => {
      await upsertMeasurement(client, op.measurement, rt);
      return "applied";
    },
    "measurement-delete": async (client, op, rt) => {
      await softDeleteMeasurement(client, op.measurementId, rt);
      return "applied";
    },
    "daily-log-upsert": async (client, op, rt) => {
      await upsertDailyLog(client, op.entry, rt);
      const e = op.entry;
      await queueOutbox(client, {
        userId: rt.userId,
        table: "fizruk_daily_log",
        op: "insert",
        clientTs: rt.clientTs,
        row: {
          id: e.id,
          user_id: rt.userId,
          entry_at: e.at,
          weight_kg: e.weightKg,
          sleep_hours: e.sleepHours,
          energy_level: e.energyLevel,
          mood: e.mood,
          note: e.note ?? "",
          created_at: rt.clientTs,
        },
      });
      return "applied";
    },
    "daily-log-delete": async (client, op, rt) => {
      await softDeleteDailyLog(client, op.entryId, rt);
      await queueOutbox(client, {
        userId: rt.userId,
        table: "fizruk_daily_log",
        op: "delete",
        clientTs: rt.clientTs,
        row: { id: op.entryId, user_id: rt.userId },
      });
      return "applied";
    },
    "monthly-plan-set": async (client, op, rt) => {
      await setMonthlyPlan(client, op.monthlyPlan, rt);
      await queueOutbox(client, {
        userId: rt.userId,
        table: "fizruk_monthly_plan",
        op: "insert",
        clientTs: rt.clientTs,
        row: {
          user_id: rt.userId,
          data_json: op.monthlyPlan.dataJson ?? "{}",
        },
      });
      return "applied";
    },
    "programs-set": async (client, op, rt) => {
      await setPrograms(client, op.programs, rt);
      return "applied";
    },
    "workout-template-upsert": async (client, op, rt) => {
      await upsertWorkoutTemplate(client, op.template, rt);
      const t = op.template;
      await queueOutbox(client, {
        userId: rt.userId,
        table: "fizruk_workout_templates",
        op: "insert",
        clientTs: rt.clientTs,
        row: {
          id: t.id,
          user_id: rt.userId,
          name: t.name ?? "",
          exercise_ids_json: JSON.stringify(t.exerciseIds ?? []),
          groups_json: JSON.stringify(t.groups ?? []),
          last_used_at: t.lastUsedAt ?? null,
          created_at: rt.clientTs,
        },
      });
      return "applied";
    },
    "workout-template-delete": async (client, op, rt) => {
      await softDeleteWorkoutTemplate(client, op.templateId, rt);
      await queueOutbox(client, {
        userId: rt.userId,
        table: "fizruk_workout_templates",
        op: "delete",
        clientTs: rt.clientTs,
        row: { id: op.templateId, user_id: rt.userId },
      });
      return "applied";
    },
    "injury-upsert": async (client, op, rt) => {
      await upsertInjury(client, op.injury, rt);
      const i = op.injury;
      await queueOutbox(client, {
        userId: rt.userId,
        table: "fizruk_injuries",
        op: "insert",
        clientTs: rt.clientTs,
        row: {
          id: i.id,
          user_id: rt.userId,
          site: i.site,
          started_at: i.startedAt,
          // `null` here is the whole meaning of "mark is active" — never
          // default it to a timestamp (ADR-0083).
          cleared_at: i.clearedAt ?? null,
          note: i.note ?? "",
          created_at: rt.clientTs,
        },
      });
      return "applied";
    },
    "injury-delete": async (client, op, rt) => {
      await softDeleteInjury(client, op.injuryId, rt);
      await queueOutbox(client, {
        userId: rt.userId,
        table: "fizruk_injuries",
        op: "delete",
        clientTs: rt.clientTs,
        row: { id: op.injuryId, user_id: rt.userId },
      });
      return "applied";
    },
  },
});

export async function applyFizrukDualWriteOps(
  client: SqliteMigrationClient,
  ops: readonly FizrukDualWriteOp[],
  options: ApplyDualWriteOptions,
): Promise<ApplyDualWriteResult> {
  const logger = options.logger ?? DEFAULT_LOGGER;
  const runtime = {
    userId: options.userId,
    clientTs: options.clientTs,
    logger,
    replay: options.replay,
  };
  if (ops.length === 0 || !supportsAtomicBatch(client)) {
    return applyOps(client, ops, runtime);
  }
  const staged = createStagedWriteClient(client);
  const result = await applyOps(staged, ops, runtime);
  try {
    await staged.commit();
    return result;
  } catch (err) {
    logger("warn", "dual-write batch rolled back", {
      ops: ops.length,
      statements: staged.size,
      error: err instanceof Error ? err.message : String(err),
    });
    return { applied: 0, errored: ops.length, skipped: 0 };
  }
}

/** Оп у чергу синку; помилка ковтається тут (у пакеті вона його псує). */
function queueOutbox(
  client: SqliteMigrationClient,
  input: Omit<OutboxUpsertInput, "idempotencyKey">,
): Promise<unknown> {
  return enqueueOutboxUpsert(client, {
    ...input,
    idempotencyKey: crypto.randomUUID(),
  }).catch(() => {});
}

// -----------------------------------------------------------------------
// Shared type for sets inside workout items.
// -----------------------------------------------------------------------

export type WorkoutSet = {
  weightKg: number;
  reps: number;
  rpe?: number | null;
  [k: string]: unknown;
};

// -----------------------------------------------------------------------
// Workouts (parent + items + sets)
// -----------------------------------------------------------------------

async function upsertWorkout(
  client: SqliteMigrationClient,
  w: FizrukWorkoutSnapshot,
  runtime: DualWriteRuntime,
): Promise<void> {
  const { userId, clientTs, replay } = runtime;
  const groupsJson = JSON.stringify(w.groups ?? []);
  const warmupJson = w.warmup ? JSON.stringify(w.warmup) : null;
  const cooldownJson = w.cooldown ? JSON.stringify(w.cooldown) : null;
  const wellbeingJson = w.wellbeing ? JSON.stringify(w.wellbeing) : null;
  const kcalBurned = toIntOrNull(w.kcalBurned);
  // Пара або обидва null (контракт sync-хендлера, міграція 171).
  const programId = w.programRef?.programId ?? null;
  const programSlot = w.programRef ? w.programRef.slot : null;

  // Реплей журналу: попередній прогін міг лишити рядок локально без outbox.
  // Скорочення «не змінився» обходимо лише для рядка, який записав САМЕ цей
  // запис журналу (`updated_at === clientTs`); решта лишається як у звичайному
  // шляху, інакше незмінений рядок пішов би на сервер з чужою міткою і затер
  // зміну з іншого пристрою.
  const workoutUnchanged = await liveRowUnchanged(
    client,
    "fizruk_workouts",
    w.id,
    userId,
    {
      started_at: w.startedAt,
      ended_at: w.endedAt ?? null,
      note: w.note ?? "",
      groups_json: groupsJson,
      warmup_json: warmupJson,
      cooldown_json: cooldownJson,
      wellbeing_json: wellbeingJson,
      kcal_burned: kcalBurned,
      program_id: programId,
      program_slot: programSlot,
    },
    replay ? clientTs : undefined,
  );

  if (!workoutUnchanged) {
    await client.run(WORKOUT_UPSERT_SQL, [
      w.id,
      userId,
      w.startedAt,
      w.endedAt ?? null,
      w.note ?? "",
      groupsJson,
      warmupJson,
      cooldownJson,
      wellbeingJson,
      kcalBurned,
      programId,
      programSlot,
      clientTs,
      clientTs,
    ]);
    noteStagedRow(client, "fizruk_workouts", w.id);

    await enqueueOutboxUpsert(client, {
      userId,
      table: "fizruk_workouts",
      op: "insert",
      row: {
        id: w.id,
        user_id: userId,
        started_at: w.startedAt,
        ended_at: w.endedAt ?? null,
        note: w.note ?? "",
        groups_json: groupsJson,
        warmup_json: warmupJson,
        cooldown_json: cooldownJson,
        wellbeing_json: wellbeingJson,
        kcal_burned: kcalBurned,
        // AI-CONTEXT: старий сервер (до 171) невідомі поля рядка ігнорує, тож
        // тренування доходить, а привʼязка доїде наступним upsert-ом після
        // його оновлення. Новий сервер читає явні null як «поза програмою».
        program_id: programId,
        program_slot: programSlot,
        created_at: clientTs,
        deleted_at: null,
      },
      clientTs,
      idempotencyKey: crypto.randomUUID(),
    }).catch(() => {});
  }

  const items = w.items ?? [];
  const children = await readChildren(client, w.id, items, userId);
  for (const [i, item] of items.entries()) {
    await upsertWorkoutItem(client, item, w.id, runtime, i, children);
  }

  const itemIds = items.map((it) => it.id);
  await reconcileRemovedChildren(
    client,
    "fizruk_workout_items",
    "workout_id",
    w.id,
    userId,
    clientTs,
    itemIds,
  );
}

async function upsertWorkoutItem(
  client: SqliteMigrationClient,
  item: FizrukItemSnapshot,
  workoutId: string,
  runtime: DualWriteRuntime,
  sortOrder: number,
  { liveItems, liveSets }: LiveChildren,
): Promise<void> {
  const { userId, clientTs, replay } = runtime;
  const musclesPrimary = JSON.stringify(item.musclesPrimary ?? []);
  const musclesSecondary = JSON.stringify(item.musclesSecondary ?? []);

  const itemUnchanged = await liveRowUnchanged(
    client,
    "fizruk_workout_items",
    item.id,
    userId,
    {
      workout_id: workoutId,
      exercise_id: item.exerciseId ?? "",
      name_uk: item.nameUk ?? "",
      primary_group: item.primaryGroup ?? "",
      muscles_primary: musclesPrimary,
      muscles_secondary: musclesSecondary,
      type: item.type ?? "strength",
      duration_sec: item.durationSec ?? null,
      distance_m: item.distanceM ?? null,
      chosen_variant: (item["chosenVariant"] as string | undefined) ?? null,
      measure: itemMeasureColumn(item),
      sort_order: sortOrder,
    },
    replay ? clientTs : undefined,
    liveItems,
  );

  if (!itemUnchanged) {
    await client.run(WORKOUT_ITEM_UPSERT_SQL, [
      item.id,
      workoutId,
      userId,
      item.exerciseId ?? "",
      item.nameUk ?? "",
      item.primaryGroup ?? "",
      musclesPrimary,
      musclesSecondary,
      item.type ?? "strength",
      item.durationSec ?? null,
      item.distanceM ?? null,
      // Той самий рядок, якого бракувало `wellbeing` (див. AI-DANGER у
      // sqliteReader): пропустиш його — вибір варіанта не переживе
      // перезавантаження, а типи й тести цього не помітять.
      (item["chosenVariant"] as string | undefined) ?? null,
      sortOrder,
      clientTs,
      clientTs,
      itemMeasureColumn(item),
    ]);
    noteStagedRow(client, "fizruk_workout_items", item.id);

    await enqueueOutboxUpsert(client, {
      userId,
      table: "fizruk_workout_items",
      op: "insert",
      row: {
        id: item.id,
        user_id: userId,
        workout_id: workoutId,
        exercise_id: item.exerciseId ?? "",
        name_uk: item.nameUk ?? "",
        primary_group: item.primaryGroup ?? "",
        muscles_primary: musclesPrimary,
        muscles_secondary: musclesSecondary,
        type: item.type ?? "strength",
        duration_sec: item.durationSec ?? null,
        distance_m: item.distanceM ?? null,
        chosen_variant: (item["chosenVariant"] as string | undefined) ?? null,
        // Тип виміру (міграції 172 / 010). Ключ є завжди: старий сервер його
        // ігнорує, а op-log зберігає повний рядок (спека, § Сумісність).
        measure: itemMeasureColumn(item),
        sort_order: sortOrder,
        created_at: clientTs,
        deleted_at: null,
      },
      clientTs,
      idempotencyKey: crypto.randomUUID(),
    }).catch(() => {});
  }

  const sets = item.sets ?? [];
  for (const [s, set] of sets.entries()) {
    const setId = `${item.id}:s${s}`;
    await upsertWorkoutSet(client, setId, item.id, runtime, set, s, liveSets);
  }

  const setIds = sets.map((_, s) => `${item.id}:s${s}`);
  await reconcileRemovedChildren(
    client,
    "fizruk_workout_sets",
    "workout_item_id",
    item.id,
    userId,
    clientTs,
    setIds,
  );
}

async function softDeleteWorkout(
  client: SqliteMigrationClient,
  workoutId: string,
  { userId, clientTs }: DualWriteRuntime,
): Promise<void> {
  // Collect item/set IDs before cascade so we can enqueue their deletes.
  const cascadeItemRows = await client.all<{ id: string }>(
    `SELECT id FROM fizruk_workout_items
     WHERE workout_id = ? AND user_id = ? AND deleted_at IS NULL`,
    [workoutId, userId],
  );
  // Вправа, яку цей самий пакет уже переписав (перенесла в інше тренування),
  // каскаду не належить: читання пакета її запису не бачать (див. шапку).
  const movedItems = stagedRowIds(client, "fizruk_workout_items");
  const itemIds = cascadeItemRows
    .map((r) => r.id)
    .filter((id) => !movedItems.has(id));

  let cascadeSetIds: string[] = [];
  if (itemIds.length > 0) {
    const placeholders = itemIds.map(() => "?").join(",");
    const cascadeSetRows = await client.all<{ id: string }>(
      `SELECT id FROM fizruk_workout_sets
       WHERE workout_item_id IN (${placeholders})
         AND user_id = ? AND deleted_at IS NULL`,
      [...itemIds, userId],
    );
    const writtenSets = stagedRowIds(client, "fizruk_workout_sets");
    cascadeSetIds = cascadeSetRows
      .map((r) => r.id)
      .filter((id) => !writtenSets.has(id));
  }

  // Soft-delete the workout itself.
  await client.run(WORKOUT_DELETE_SQL, [
    clientTs,
    clientTs,
    workoutId,
    userId,
    clientTs,
  ]);
  // Cascade soft-delete to items and sets.
  await client.run(WORKOUT_ITEMS_CASCADE_SQL, [
    clientTs,
    clientTs,
    workoutId,
    userId,
    clientTs,
  ]);
  await client.run(
    `UPDATE fizruk_workout_sets
        SET deleted_at = ?, updated_at = ?
      WHERE workout_item_id IN (
        SELECT id FROM fizruk_workout_items WHERE workout_id = ?
      ) AND user_id = ? AND deleted_at IS NULL AND updated_at < ?`,
    [clientTs, clientTs, workoutId, userId, clientTs],
  );

  // Enqueue deletes for the workout and all its cascaded children.
  await enqueueOutboxUpsert(client, {
    userId,
    table: "fizruk_workouts",
    op: "delete",
    row: { id: workoutId, user_id: userId },
    clientTs,
    idempotencyKey: crypto.randomUUID(),
  }).catch(() => {});

  for (const itemId of itemIds) {
    await enqueueOutboxUpsert(client, {
      userId,
      table: "fizruk_workout_items",
      op: "delete",
      row: { id: itemId, user_id: userId },
      clientTs,
      idempotencyKey: crypto.randomUUID(),
    }).catch(() => {});
  }

  for (const setId of cascadeSetIds) {
    await enqueueOutboxUpsert(client, {
      userId,
      table: "fizruk_workout_sets",
      op: "delete",
      row: { id: setId, user_id: userId },
      clientTs,
      idempotencyKey: crypto.randomUUID(),
    }).catch(() => {});
  }
}

// -----------------------------------------------------------------------
// Custom exercises
// -----------------------------------------------------------------------

async function upsertCustomExercise(
  client: SqliteMigrationClient,
  exercise: FizrukCustomExerciseSnapshot,
  { userId, clientTs }: DualWriteRuntime,
): Promise<void> {
  const dataJson = JSON.stringify(exercise);
  await client.run(CUSTOM_EXERCISE_UPSERT_SQL, [
    exercise.id,
    userId,
    dataJson,
    clientTs,
    clientTs,
  ]);
  await enqueueOutboxUpsert(client, {
    userId,
    table: "fizruk_custom_exercises",
    op: "insert",
    row: {
      id: exercise.id,
      user_id: userId,
      data_json: dataJson,
      created_at: clientTs,
      deleted_at: null,
    },
    clientTs,
    idempotencyKey: crypto.randomUUID(),
  }).catch(() => {});
}

async function softDeleteCustomExercise(
  client: SqliteMigrationClient,
  exerciseId: string,
  { userId, clientTs }: DualWriteRuntime,
): Promise<void> {
  await client.run(CUSTOM_EXERCISE_DELETE_SQL, [
    clientTs,
    clientTs,
    exerciseId,
    userId,
    clientTs,
  ]);
  await enqueueOutboxUpsert(client, {
    userId,
    table: "fizruk_custom_exercises",
    op: "delete",
    row: { id: exerciseId, user_id: userId },
    clientTs,
    idempotencyKey: crypto.randomUUID(),
  }).catch(() => {});
}
