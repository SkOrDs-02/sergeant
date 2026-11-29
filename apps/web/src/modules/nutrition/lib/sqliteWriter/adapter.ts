/* eslint-disable @typescript-eslint/no-non-null-assertion -- pantry item loop uses validated domain rows; rename-only */
import {
  buildDelete,
  buildLwwUpsert,
  buildReconcileChildren,
  createApplyOps,
  toIntOrNull,
  toRealOrNull,
  type ApplyDualWriteOptions,
  type ApplyDualWriteResult,
  type DualWriteLogger,
  type DualWriteRuntime,
  type TableSpec,
} from "@sergeant/dualwrite-core";
import type { SqliteMigrationClient } from "@sergeant/db-schema/migrate/sqlite";
import { deviceWallClockToInstant } from "@sergeant/nutrition-domain";
import { logger as webLogger } from "@shared/lib";

import {
  buildPrefsOutboxRow,
  type NutritionPrefsPatch,
} from "./diff.prefsPatch.js";
import { insertGoalPeriod, restoreGoalPeriod } from "./adapter.goalPeriods.js";
import { appendPantryEvent } from "./adapter.pantryEvents.js";
import { setPlan } from "./adapter.plans.js";
import {
  softDeletePantryItemsById,
  softDeleteRemovedChildren,
} from "./adapter.pantryItemDelete.js";
import { reconcilePantryItemsWithSqlite } from "./adapter.pantryReconcile.js";
import { enqueueOutboxUpsert } from "../../../../core/syncEngine/enqueueOutboxUpsert.js";
import { fireSyncOutboxUpsert } from "../../../../core/syncEngine/fireSyncOutboxUpsert.js";

import type {
  NutritionDualWriteOp,
  NutritionMealSnapshot,
  NutritionPantrySnapshot,
  PantryUpsertOp,
  NutritionPrefsSnapshot,
  NutritionRecipeSnapshot,
  NutritionShoppingListSnapshot,
} from "./diff.js";

/**
 * Async SQLite-side adapter for the Nutrition dual-write layer.
 *
 * Stage 4 PR #032 of `https://github.com/Skords-01/Sergeant/blob/d068c73a2f21881d5c1305544fe99f3ea8be81f4/docs/90-work/planning/archive/storage-roadmap.md`. Migrated onto
 * `@sergeant/dualwrite-core` in ADR-0073 крок 2: the op-loop is now
 * `createApplyOps` (best-effort) and every table's SQL is emitted by the
 * shared `buildLwwUpsert` / `buildDelete` / `buildReconcileChildren`
 * builders. Behaviour and emitted SQL are byte-identical to the previous
 * hand-written adapter — see `adapter.snapshot.test.ts`.
 *
 * Design notes:
 *
 * - Best-effort: every op is wrapped in try/catch. A single failed op
 *   does NOT abort the rest.
 * - Idempotent: upserts use ON CONFLICT(id) DO UPDATE with LWW guard.
 * - LWW guard: updates only apply when the incoming `clientTs` is
 *   strictly newer than the local `updated_at`.
 */

export type { ApplyDualWriteOptions, ApplyDualWriteResult, DualWriteLogger };

const DEFAULT_LOGGER: DualWriteLogger = (level, message, meta) => {
  if (level === "warn") {
    webLogger.warn(`[nutrition.dualWrite] ${message}`, meta ?? {});
  }
};

const applyOps = createApplyOps<NutritionDualWriteOp>({
  handlers: {
    "meal-upsert": async (client, op, rt) => {
      await upsertMeal(client, op.meal, rt);
      return "applied";
    },
    "meal-delete": async (client, op, rt) => {
      await softDeleteMeal(client, op.mealId, rt);
      return "applied";
    },
    "pantry-upsert": async (client, op, rt) => {
      await upsertPantry(client, op.pantry, rt, op.keepMissing === true, op);
      return "applied";
    },
    "pantry-delete": async (client, op, rt) => {
      await softDeletePantry(client, op.pantryId, rt);
      return "applied";
    },
    "prefs-upsert": async (client, op, rt) => {
      await upsertPrefs(client, op.prefs, rt, op.patch);
      return "applied";
    },
    "recipe-upsert": async (client, op, rt) => {
      await upsertRecipe(client, op.recipe, rt);
      return "applied";
    },
    "recipe-delete": async (client, op, rt) => {
      await softDeleteRecipe(client, op.recipeId, rt);
      return "applied";
    },
    "water-log-set": async (client, op, rt) => {
      await setWaterLog(client, op.dateKey, op.volumeMl, rt, op.deltaMl);
      return "applied";
    },
    // Міграція 180: AI-плани харчування (денний / тижневий).
    "plan-set": async (client, op, rt) => {
      await setPlan(client, op, rt);
      return "applied";
    },
    "shopping-list-set": async (client, op, rt) => {
      await setShoppingList(client, op.shoppingList, rt);
      return "applied";
    },
    // W1-KBJU-APPEND стадія 1 — сходинка в append-only журналі цілей КБЖВ.
    // Їде ПАРАЛЕЛЬНО з `prefs-upsert` вище, який лишився недоторканим.
    // Тіло — в `adapter.goalPeriods.ts` (цей файл 646 рядків при ліміті
    // 600, Hard Rule #18; append-only-семантика й так не має жити поруч
    // із LWW-upsert-ами).
    "goal-period-insert": async (client, op, rt) => {
      await insertGoalPeriod(client, op, rt);
      return "applied";
    },
    // data-35: відновлення сходинки цілей з бекапу (id/дата з файлу).
    "goal-period-restore": async (client, op, rt) => {
      await restoreGoalPeriod(client, op, rt);
      return "applied";
    },
    // W1-PANTRY-APPEND стадія 2 — сходинка в append-only журналі комори.
    // Тіло — в `adapter.pantryEvents.ts` (той самий подряд, що вище).
    "pantry-event-append": async (client, op, rt) => {
      await appendPantryEvent(client, op, rt);
      return "applied";
    },
  },
});

export async function applyNutritionDualWriteOps(
  client: SqliteMigrationClient,
  ops: readonly NutritionDualWriteOp[],
  options: ApplyDualWriteOptions,
): Promise<ApplyDualWriteResult> {
  return applyOps(client, ops, {
    userId: options.userId,
    clientTs: options.clientTs,
    logger: options.logger ?? DEFAULT_LOGGER,
  });
}

// -----------------------------------------------------------------------
// Table specs
// -----------------------------------------------------------------------

const MEAL_UPSERT_SPEC: TableSpec = {
  table: "nutrition_meals",
  insertClause: `INSERT INTO nutrition_meals
       (id, user_id, eaten_at, meal_type, name, label,
        kcal, protein_g, fat_g, carbs_g,
        source, macro_source, amount_g, food_id, is_demo,
        created_at, updated_at, deleted_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
  conflictTarget: ["id"],
  updateColumns: [
    { column: "eaten_at" },
    { column: "meal_type" },
    { column: "name" },
    { column: "label" },
    { column: "kcal" },
    { column: "protein_g" },
    { column: "fat_g" },
    { column: "carbs_g" },
    { column: "source" },
    { column: "macro_source" },
    { column: "amount_g" },
    { column: "food_id" },
    { column: "is_demo" },
    { column: "updated_at" },
    { column: "deleted_at", value: "NULL" },
  ],
  upsertGuard: "strictly-newer",
  conflictIndent: 5,
  setIndent: 7,
};

const PANTRY_UPSERT_SPEC: TableSpec = {
  table: "nutrition_pantries",
  insertClause: `INSERT INTO nutrition_pantries
       (id, user_id, name, text, created_at, updated_at, deleted_at)
     VALUES (?, ?, ?, ?, ?, ?, NULL)`,
  conflictTarget: ["id"],
  updateColumns: [
    { column: "name" },
    { column: "text" },
    { column: "updated_at" },
    { column: "deleted_at", value: "NULL" },
  ],
  upsertGuard: "strictly-newer",
  conflictIndent: 5,
  setIndent: 7,
};

const PANTRY_ITEM_UPSERT_SPEC: TableSpec = {
  table: "nutrition_pantry_items",
  insertClause: `INSERT INTO nutrition_pantry_items
         (id, pantry_id, user_id, name, qty, unit, notes, sources, sort_order,
          created_at, updated_at, deleted_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
  conflictTarget: ["id"],
  updateColumns: [
    { column: "pantry_id" },
    { column: "name" },
    { column: "qty" },
    { column: "unit" },
    { column: "notes" },
    { column: "sources" },
    { column: "sort_order" },
    { column: "updated_at" },
    { column: "deleted_at", value: "NULL" },
  ],
  upsertGuard: "strictly-newer",
  conflictIndent: 7,
  setIndent: 9,
};

const PREFS_UPSERT_SPEC: TableSpec = {
  table: "nutrition_prefs",
  insertClause: `INSERT INTO nutrition_prefs
       (user_id, prefs_json, active_pantry_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?)`,
  conflictTarget: ["user_id"],
  updateColumns: [
    { column: "prefs_json" },
    { column: "active_pantry_id" },
    { column: "updated_at" },
  ],
  upsertGuard: "strictly-newer",
  conflictIndent: 5,
  setIndent: 7,
};

const RECIPE_UPSERT_SPEC: TableSpec = {
  table: "nutrition_recipes",
  insertClause: `INSERT INTO nutrition_recipes
       (id, user_id, name, data_json, created_at, updated_at, deleted_at)
     VALUES (?, ?, ?, ?, ?, ?, NULL)`,
  conflictTarget: ["id"],
  updateColumns: [
    { column: "name" },
    { column: "data_json" },
    { column: "updated_at" },
    { column: "deleted_at", value: "NULL" },
  ],
  upsertGuard: "strictly-newer",
  conflictIndent: 5,
  setIndent: 7,
};

const WATER_LOG_UPSERT_SPEC: TableSpec = {
  table: "nutrition_water_log",
  insertClause: `INSERT INTO nutrition_water_log (user_id, date_key, volume_ml, updated_at)
     VALUES (?, ?, ?, ?)`,
  conflictTarget: ["user_id", "date_key"],
  updateColumns: [{ column: "volume_ml" }, { column: "updated_at" }],
  upsertGuard: "strictly-newer",
  conflictIndent: 5,
  setIndent: 7,
};

const SHOPPING_LIST_UPSERT_SPEC: TableSpec = {
  table: "nutrition_shopping_list",
  insertClause: `INSERT INTO nutrition_shopping_list (user_id, data_json, updated_at)
     VALUES (?, ?, ?)`,
  conflictTarget: ["user_id"],
  updateColumns: [{ column: "data_json" }, { column: "updated_at" }],
  upsertGuard: "strictly-newer",
  conflictIndent: 5,
  setIndent: 7,
};

const MEAL_UPSERT_SQL = buildLwwUpsert(MEAL_UPSERT_SPEC);
const PANTRY_UPSERT_SQL = buildLwwUpsert(PANTRY_UPSERT_SPEC);
const PANTRY_ITEM_UPSERT_SQL = buildLwwUpsert(PANTRY_ITEM_UPSERT_SPEC);
const PREFS_UPSERT_SQL = buildLwwUpsert(PREFS_UPSERT_SPEC);
const RECIPE_UPSERT_SQL = buildLwwUpsert(RECIPE_UPSERT_SPEC);
const WATER_LOG_UPSERT_SQL = buildLwwUpsert(WATER_LOG_UPSERT_SPEC);
const SHOPPING_LIST_UPSERT_SQL = buildLwwUpsert(SHOPPING_LIST_UPSERT_SPEC);

const MEAL_DELETE_SQL = buildDelete({
  table: "nutrition_meals",
  deletePolicy: "soft",
  matchColumns: ["id", "user_id"],
});
const PANTRY_DELETE_SQL = buildDelete({
  table: "nutrition_pantries",
  deletePolicy: "soft",
  matchColumns: ["id", "user_id"],
});
const RECIPE_DELETE_SQL = buildDelete({
  table: "nutrition_recipes",
  deletePolicy: "soft",
  matchColumns: ["id", "user_id"],
});

// Cascade soft-delete of items when a whole pantry is deleted — this WHERE
// shape (`deleted_at IS NULL`, no LWW guard) matches the reconcile keepCount-0
// branch, so reuse that builder.
const PANTRY_ITEMS_CASCADE_SQL = buildReconcileChildren(
  { table: "nutrition_pantry_items", parentColumn: "pantry_id" },
  0,
);

// -----------------------------------------------------------------------
// Meals
// -----------------------------------------------------------------------

/**
 * Compose the `eaten_at` timestamp from the device-local `(dateKey, time)`
 * pair the meal is stored under.
 *
 * AI-CONTEXT: раніше тут стояв наївний `${dateKey}T${time}:00.000Z` —
 * настінний час пристрою штампувався як UTC, тож `eaten_at` вказував на
 * момент, якого не існувало (для Києва — на 3 години раніше за фактичний).
 * `deviceWallClockToInstant` лишає настінну частину недоторканою (тож
 * `slice(0,10)`/`slice(11,16)` у `sqliteReader` і далі відновлюють той
 * самий день-ключ і той самий час) і дописує фактичний зсув пристрою.
 */
function composeEatenAt(dateKey: string, time: string): string {
  return deviceWallClockToInstant(dateKey, time);
}

async function upsertMeal(
  client: SqliteMigrationClient,
  m: NutritionMealSnapshot,
  { userId, clientTs }: DualWriteRuntime,
): Promise<void> {
  const eatenAt = composeEatenAt(m.dateKey, m.time);
  await client.run(MEAL_UPSERT_SQL, [
    m.id,
    userId,
    eatenAt,
    m.mealType || "snack",
    m.name ?? "",
    m.label ?? "",
    toIntOrNull(m.macros?.kcal),
    toRealOrNull(m.macros?.protein_g),
    toRealOrNull(m.macros?.fat_g),
    toRealOrNull(m.macros?.carbs_g),
    m.source || "manual",
    m.macroSource || "manual",
    toRealOrNull(m.amountG),
    m.foodId ?? null,
    m.isDemo ? 1 : 0,
    clientTs,
    clientTs,
  ]);
  // Enqueue sync-v2 outbox op. Fire-and-forget — swallow errors.
  void enqueueOutboxUpsert(client, {
    userId,
    table: "nutrition_meals",
    op: "insert",
    clientTs,
    idempotencyKey: crypto.randomUUID(),
    row: {
      id: m.id,
      user_id: userId,
      eaten_at: eatenAt,
      meal_type: m.mealType || "snack",
      name: m.name ?? "",
      label: m.label ?? "",
      kcal: toIntOrNull(m.macros?.kcal),
      protein_g: toRealOrNull(m.macros?.protein_g),
      fat_g: toRealOrNull(m.macros?.fat_g),
      carbs_g: toRealOrNull(m.macros?.carbs_g),
      source: m.source || "manual",
      macro_source: m.macroSource || "manual",
      amount_g: toRealOrNull(m.amountG),
      food_id: m.foodId ?? null,
      is_demo: m.isDemo ? 1 : 0,
    },
  }).catch(() => {});
}

async function softDeleteMeal(
  client: SqliteMigrationClient,
  mealId: string,
  { userId, clientTs }: DualWriteRuntime,
): Promise<void> {
  await client.run(MEAL_DELETE_SQL, [
    clientTs,
    clientTs,
    mealId,
    userId,
    clientTs,
  ]);
  void enqueueOutboxUpsert(client, {
    userId,
    table: "nutrition_meals",
    op: "delete",
    row: { id: mealId, user_id: userId },
    clientTs,
    idempotencyKey: crypto.randomUUID(),
  }).catch(() => {});
}

// -----------------------------------------------------------------------
// Pantries (parent + items)
// -----------------------------------------------------------------------

async function upsertPantry(
  client: SqliteMigrationClient,
  p: NutritionPantrySnapshot,
  { userId, clientTs }: DualWriteRuntime,
  keepMissing = false,
  delta?: Pick<
    PantryUpsertOp,
    "changedItemIds" | "removedItemIds" | "pantryFieldsChanged"
  >,
): Promise<void> {
  // rel-10: незмінені позиції не чіпаємо НІ в outbox, НІ локально. Локальний
  // upsert незмінного рядка бампив би `updated_at` до `clientTs` без пушу, і
  // pull-оп іншого пристрою з міткою між старим `updated_at` та `clientTs`
  // відсікався б як stale (`isStaleLocal`): пристрій назавжди розходився б із
  // сервером. Дельта з `prev` не довіряється сама: `prev` - warm-кеш, що міг
  // відстати від SQLite, тож до неї додається все, що в SQLite відсутнє або
  // відрізняється (id стабільні, data-40). Реплей (`keepMissing`) і op без
  // `changedItemIds` лишаються повним upsert-ом.
  let changedItems: Set<string> | null = null;
  let sortOrder: Map<string, number> | null = null;
  if (!keepMissing && delta?.changedItemIds) {
    const rec = await reconcilePantryItemsWithSqlite(
      client,
      p.id,
      userId,
      p.items ?? [],
      new Set(delta.changedItemIds),
    );
    changedItems = rec.changed;
    sortOrder = rec.sortOrder;
  }
  const enqueuePantryRow =
    !changedItems ||
    delta?.pantryFieldsChanged !== false ||
    changedItems.size > 0;
  if (enqueuePantryRow) {
    await client.run(PANTRY_UPSERT_SQL, [
      p.id,
      userId,
      p.name ?? "",
      p.text ?? "",
      clientTs,
      clientTs,
    ]);
    void enqueueOutboxUpsert(client, {
      userId,
      table: "nutrition_pantries",
      op: "insert",
      row: {
        id: p.id,
        user_id: userId,
        name: p.name ?? "",
        text: p.text ?? "",
      },
      clientTs,
      idempotencyKey: crypto.randomUUID(),
    }).catch(() => {});
  }

  // Upsert items
  const items = p.items ?? [];
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (changedItems && !changedItems.has(it!.id!)) continue;
    await client.run(PANTRY_ITEM_UPSERT_SQL, [
      it!.id!,
      p.id,
      userId,
      it!.name! ?? "",
      toRealOrNull(it!.qty!),
      it!.unit! ?? null,
      it!.notes! ?? null,
      it!.sources ?? null,
      sortOrder?.get(it!.id!) ?? i,
      clientTs,
      clientTs,
    ]);
    void enqueueOutboxUpsert(client, {
      userId,
      table: "nutrition_pantry_items",
      op: "insert",
      row: {
        id: it!.id!,
        pantry_id: p.id,
        user_id: userId,
        name: it!.name! ?? "",
        qty: toRealOrNull(it!.qty!),
        unit: it!.unit! ?? null,
        notes: it!.notes! ?? null,
        sources: it!.sources ?? null,
        sort_order: sortOrder?.get(it!.id!) ?? i,
      },
      clientTs,
      idempotencyKey: crypto.randomUUID(),
    }).catch(() => {});
  }

  // Soft-delete items removed from the pantry.
  // data-10: реплей знімка з memory-сесії (`keepMissing`) не видаляє те, чого
  // в знімку немає: знімок знятий з порожньої бази, і це не «користувач
  // прибрав позицію», а «позиції ще не завантажились».
  if (keepMissing) return;
  // data-40: коли є поелементна дельта, видаляємо рівно ті позиції, які
  // користувач прибрав (`removedItemIds`), а не «усе, чого немає в знімку».
  // Знімок будується з warm-кешу, що може відставати від SQLite: рядок, який
  // щойно доїхав з іншого пристрою, у знімку відсутній, і неявний reconcile
  // знищив би його разом із чужою правкою.
  if (changedItems && delta?.removedItemIds) {
    await softDeletePantryItemsById(
      client,
      p.id,
      userId,
      clientTs,
      delta.removedItemIds,
    );
    return;
  }
  const itemIds = items.map((it) => it.id);
  await softDeleteRemovedChildren(client, p.id, userId, clientTs, itemIds);
}

async function softDeletePantry(
  client: SqliteMigrationClient,
  pantryId: string,
  { userId, clientTs }: DualWriteRuntime,
): Promise<void> {
  // Query items to enqueue as deleted before the cascade.
  const itemsToDelete = await client.all<{ id: string }>(
    `SELECT id FROM nutrition_pantry_items WHERE pantry_id = ? AND user_id = ? AND deleted_at IS NULL`,
    [pantryId, userId],
  );
  await client.run(PANTRY_DELETE_SQL, [
    clientTs,
    clientTs,
    pantryId,
    userId,
    clientTs,
  ]);
  // Cascade soft-delete to items
  await client.run(PANTRY_ITEMS_CASCADE_SQL, [
    clientTs,
    clientTs,
    pantryId,
    userId,
  ]);
  void enqueueOutboxUpsert(client, {
    userId,
    table: "nutrition_pantries",
    op: "delete",
    row: { id: pantryId, user_id: userId },
    clientTs,
    idempotencyKey: crypto.randomUUID(),
  }).catch(() => {});
  for (const it of itemsToDelete) {
    void enqueueOutboxUpsert(client, {
      userId,
      table: "nutrition_pantry_items",
      op: "delete",
      row: { id: it.id, user_id: userId },
      clientTs,
      idempotencyKey: crypto.randomUUID(),
    }).catch(() => {});
  }
}

// -----------------------------------------------------------------------
// Prefs (singleton per user)
// -----------------------------------------------------------------------

async function upsertPrefs(
  client: SqliteMigrationClient,
  prefs: NutritionPrefsSnapshot,
  { userId, clientTs }: DualWriteRuntime,
  patch?: NutritionPrefsPatch,
): Promise<void> {
  await client.run(PREFS_UPSERT_SQL, [
    userId,
    prefs.prefsJson ?? "{}",
    prefs.activePantryId ?? null,
    clientTs,
    clientTs,
  ]);
  void enqueueOutboxUpsert(client, {
    userId,
    table: "nutrition_prefs",
    op: "insert",
    // data-04: з патчем їдуть лише змінені ключі + `prefs_merge: true`.
    row: { ...buildPrefsOutboxRow(userId, prefs, patch) },
    clientTs,
    idempotencyKey: crypto.randomUUID(),
  }).catch(() => {});
}

// -----------------------------------------------------------------------
// Recipes
// -----------------------------------------------------------------------

async function upsertRecipe(
  client: SqliteMigrationClient,
  r: NutritionRecipeSnapshot,
  { userId, clientTs }: DualWriteRuntime,
): Promise<void> {
  await client.run(RECIPE_UPSERT_SQL, [
    r.id,
    userId,
    r.title ?? "",
    r.dataJson ?? "{}",
    clientTs,
    clientTs,
  ]);
  void enqueueOutboxUpsert(client, {
    userId,
    table: "nutrition_recipes",
    op: "insert",
    row: {
      id: r.id,
      user_id: userId,
      name: r.title ?? "",
      data_json: r.dataJson ?? "{}",
    },
    clientTs,
    idempotencyKey: crypto.randomUUID(),
  }).catch(() => {});
}

async function softDeleteRecipe(
  client: SqliteMigrationClient,
  recipeId: string,
  { userId, clientTs }: DualWriteRuntime,
): Promise<void> {
  await client.run(RECIPE_DELETE_SQL, [
    clientTs,
    clientTs,
    recipeId,
    userId,
    clientTs,
  ]);
  void enqueueOutboxUpsert(client, {
    userId,
    table: "nutrition_recipes",
    op: "delete",
    row: { id: recipeId, user_id: userId },
    clientTs,
    idempotencyKey: crypto.randomUUID(),
  }).catch(() => {});
}

// -----------------------------------------------------------------------
// Stage 11 — water log (one row per (user, dateKey))
// -----------------------------------------------------------------------

async function setWaterLog(
  client: SqliteMigrationClient,
  dateKey: string,
  volumeMl: number,
  { userId, clientTs }: DualWriteRuntime,
  deltaMl?: number,
): Promise<void> {
  const safeVolume = toIntOrNull(volumeMl);
  await client.run(WATER_LOG_UPSERT_SQL, [
    userId,
    dateKey,
    safeVolume ?? 0,
    clientTs,
  ]);
  fireSyncOutboxUpsert(client, {
    userId,
    table: "nutrition_water_log",
    op: "insert",
    clientTs,
    row: {
      user_id: userId,
      date_key: dateKey,
      // Абсолютний підсумок лишається завжди: його читає старий сервер, що не
      // знає `delta_ml` і робить `set` (деградація до LWW, а не втрата).
      volume_ml: safeVolume ?? 0,
      // Дія «додав / відняв»: новий сервер додає Δ до свого значення, тож дві
      // склянки з двох пристроїв дають суму. Явна правка (`set`) поля не має.
      ...(typeof deltaMl === "number" &&
      Number.isInteger(deltaMl) &&
      deltaMl !== 0
        ? { delta_ml: deltaMl }
        : {}),
    },
  });
}

// -----------------------------------------------------------------------
// Stage 11 — shopping list (singleton row per user)
// -----------------------------------------------------------------------

async function setShoppingList(
  client: SqliteMigrationClient,
  shoppingList: NutritionShoppingListSnapshot,
  { userId, clientTs }: DualWriteRuntime,
): Promise<void> {
  await client.run(SHOPPING_LIST_UPSERT_SQL, [
    userId,
    shoppingList.dataJson ?? '{"categories":[]}',
    clientTs,
  ]);
  fireSyncOutboxUpsert(client, {
    userId,
    table: "nutrition_shopping_list",
    op: "insert",
    clientTs,
    row: {
      user_id: userId,
      data_json: shoppingList.dataJson ?? '{"categories":[]}',
    },
  });
}

// -----------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------
