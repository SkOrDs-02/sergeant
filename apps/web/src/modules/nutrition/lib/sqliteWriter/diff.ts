/**
 * Pure-function diff between two Nutrition LS-state snapshots, producing
 * the list of operations the dual-write layer must mirror to local
 * SQLite.
 *
 * Stage 4 PR #032 of `https://github.com/Skords-01/Sergeant/blob/d068c73a2f21881d5c1305544fe99f3ea8be81f4/docs/90-work/planning/archive/storage-roadmap.md`. The
 * orchestrator in `./index.ts` calls this on every successful
 * localStorage write. Stage 8 PR #056n dropped the
 * `feature.nutrition.sqlite_v2.dual_write` gate — the SQLite mirror is
 * now unconditional whenever a dual-write context is registered.
 *
 * Mirrors the fizruk dual-write diff layer (PR #028) — same shape, same
 * semantics, separate types because the entity surface is different. A 7th
 * class (pantry ledger events, W1-PANTRY-APPEND stage 2) lives in
 * `diff.pantryEvents.ts` (Hard Rule #18 split) and is wired in below.
 *
 * Six entity classes are tracked:
 *
 *   1. **Meals** — flattened from
 *      `Record<dateKey, { meals: Meal[] }>` (`NUTRITION_LOG_KEY`). Each
 *      meal becomes one row in `nutrition_meals` keyed by the LS meal id;
 *      `eaten_at` is composed from `${dateKey}T${time}:00.000Z`.
 *
 *   2. **Pantries** — `Pantry[]` persisted under `NUTRITION_PANTRIES_KEY`.
 *      Each pantry has nested `items: PantryItem[]`; the diff yields one
 *      `pantry-upsert` per pantry and the adapter handles items + cleanup.
 *
 *   3. **Prefs** — singleton `NutritionPrefs` blob persisted under
 *      `NUTRITION_PREFS_KEY`, plus `active_pantry_id` from
 *      `NUTRITION_ACTIVE_PANTRY_KEY`. A single `prefs-upsert` op carries
 *      both.
 *
 *   4. **Recipes** — `SavedRecipe[]` (mobile MMKV / web IDB). Stored as
 *      JSON blob per row in `nutrition_recipes`.
 *
 *   5. **Water log** — `Record<dateKey, volume_ml>` persisted under
 *      `WATER_LOG_KEY`. One row per (user, dateKey) in
 *      `nutrition_water_log`; a per-(user, date) integer counter.
 *      Stage 11 / PR #070n-dualwrite.
 *
 *   6. **Shopping list** — singleton `ShoppingList` blob persisted under
 *      `SHOPPING_LIST_KEY`. Stored as JSON-encoded `data_json` in
 *      `nutrition_shopping_list`; mirrors the `prefs-upsert` singleton
 *      pattern. Stage 11 / PR #070n-dualwrite.
 */
import { computePantryDelta } from "./diff.pantryDelta.js";
import {
  computePrefsPatch,
  isEmptyPrefsPatch,
  type NutritionPrefsPatch,
} from "./diff.prefsPatch.js";
import {
  diffGoalPeriodRestoreOps,
  type GoalPeriodRestoreOp,
  type NutritionGoalPeriodRestoreSnapshot,
} from "./diff.goalPeriodRestore.js";
import {
  diffPantryEventOps,
  type NutritionPantryEventSnapshot,
  type PantryEventAppendOp,
} from "./diff.pantryEvents.js";
import {
  diffPlanOps,
  type NutritionPlanKind,
  type NutritionPlanSnapshot,
  type PlanSetOp,
} from "./diff.plans.js";
// Re-export: типи планів живуть у `diff.plans.ts` (Hard Rule #18 split).
export type { NutritionPlanKind, NutritionPlanSnapshot, PlanSetOp };
// Re-export: types live in `diff.pantryEvents.ts` (Hard Rule #18 split).
export type { NutritionPantryEventSnapshot, PantryEventAppendOp };
// Те саме для відновлення сходинок цілей з бекапу (`diff.goalPeriodRestore.ts`).
export type { GoalPeriodRestoreOp, NutritionGoalPeriodRestoreSnapshot };

// -----------------------------------------------------------------------
// Snapshot shapes — loose mirrors of the domain types, kept minimal so
// the diff layer doesn't pull in the full domain package. The adapter
// reads these to produce SQL statements.
// -----------------------------------------------------------------------

export interface NutritionMacrosSnapshot {
  readonly kcal: number | null;
  readonly protein_g: number | null;
  readonly fat_g: number | null;
  readonly carbs_g: number | null;
}

export interface NutritionMealSnapshot {
  readonly id: string;
  readonly dateKey: string;
  readonly time: string;
  readonly mealType: string;
  readonly name: string;
  readonly label: string;
  readonly macros: NutritionMacrosSnapshot | null;
  readonly source: string;
  readonly macroSource: string;
  readonly amountG: number | null;
  readonly foodId: string | null;
  readonly isDemo: boolean;
}

export interface NutritionPantryItemSnapshot {
  readonly id: string;
  readonly name: string;
  readonly qty: number | null;
  readonly unit: string | null;
  readonly notes: string | null;
  /**
   * Серіалізовані варіанти покупок (міграція 130); `null`/відсутнє —
   * варіантів немає. Опційне, щоб снапшоти, зібрані до цієї колонки,
   * лишались валідними без переписування кожного літерала.
   */
  readonly sources?: string | null;
}

export interface NutritionPantrySnapshot {
  readonly id: string;
  readonly name: string;
  readonly text: string;
  readonly items: readonly NutritionPantryItemSnapshot[];
}

export interface NutritionPrefsSnapshot {
  /** Whole NutritionPrefs blob serialized to JSON for `prefs_json`. */
  readonly prefsJson: string;
  /** Mirrors `NUTRITION_ACTIVE_PANTRY_KEY` LS value. */
  readonly activePantryId: string | null;
}

/**
 * Цілі КБЖВ, витягнуті з `prefs_json` у типізовану форму (W1-KBJU-APPEND).
 *
 * Окремо від `NutritionPrefsSnapshot`, у якому цілі поховані всередині
 * непрозорого JSON-рядка `prefsJson`: щоб зрозуміти, чи змінилась саме
 * ЦІЛЬ (а не, скажімо, `reminderHour`), рядок доводиться розібрати.
 * Витягуємо один раз тут, а не в кожному консюмері.
 */
export interface NutritionGoalSnapshot {
  readonly kcal: number | null;
  readonly proteinG: number | null;
  readonly fatG: number | null;
  readonly carbsG: number | null;
  readonly waterMl: number | null;
}

export interface NutritionRecipeSnapshot {
  readonly id: string;
  readonly title: string;
  /** Whole SavedRecipe blob serialized to JSON for `data_json`. */
  readonly dataJson: string;
}

/**
 * Singleton snapshot for the shopping list. The whole `ShoppingList`
 * document is serialized to JSON (`data_json`) — there is no per-item
 * normalisation in `nutrition_shopping_list`, the document is read as
 * one blob. Stage 11 / PR #070n-dualwrite.
 */
export interface NutritionShoppingListSnapshot {
  /** Whole ShoppingList blob serialized to JSON for `data_json`. */
  readonly dataJson: string;
}

// -----------------------------------------------------------------------
// Op types
// -----------------------------------------------------------------------

export interface MealUpsertOp {
  readonly kind: "meal-upsert";
  readonly meal: NutritionMealSnapshot;
}

export interface MealDeleteOp {
  readonly kind: "meal-delete";
  readonly mealId: string;
}

export interface PantryUpsertOp {
  readonly kind: "pantry-upsert";
  readonly pantry: NutritionPantrySnapshot;
  /**
   * data-10: застосувати лише upsert наявних позицій, БЕЗ неявного soft-delete
   * тих, яких у знімку немає. Ставиться при реплеї запису журналу, що був
   * застосований у memory-режимі: той знімок знятий з порожньої/негідрованої
   * бази і не має права видаляти живі позиції на справжній.
   */
  readonly keepMissing?: boolean;
  /**
   * rel-10: id позицій, які треба поставити в sync-outbox (нові або змінені
   * відносно `prev`). Відсутнє - повний upsert усіх позицій (перший знімок,
   * реплей, op без `prev`). Локальний SQLite-upsert від цього поля не залежить.
   */
  readonly changedItemIds?: readonly string[];
  /**
   * data-40: id позицій, яких більше немає в жодному місці. Адаптер видаляє
   * саме їх (а не «усе, чого немає в знімку»), тож позиція, що доїхала в
   * SQLite з іншого пристрою, але ще не потрапила в кеш, не знищується
   * чужою несуміжною правкою. Відсутнє (старий op із журналу) - неявне
   * видалення за відсутністю в знімку, як раніше.
   */
  readonly removedItemIds?: readonly string[];
  /**
   * rel-10: чи змінились `name`/`text` самого місця. Разом із `changedItemIds`
   * вирішує, чи ставити в outbox рядок `nutrition_pantries`.
   */
  readonly pantryFieldsChanged?: boolean;
}

export interface PantryDeleteOp {
  readonly kind: "pantry-delete";
  readonly pantryId: string;
}

export interface PrefsUpsertOp {
  readonly kind: "prefs-upsert";
  readonly prefs: NutritionPrefsSnapshot;
  /**
   * data-04: змінені верхні ключі для sync-outbox (`prefs_merge`). Відсутній
   * → повна заміна (перше створення, нерозбірний blob, видалений ключ).
   * Локальний SQLite-запис завжди повний.
   */
  readonly patch?: NutritionPrefsPatch;
}

export interface RecipeUpsertOp {
  readonly kind: "recipe-upsert";
  readonly recipe: NutritionRecipeSnapshot;
}

export interface RecipeDeleteOp {
  readonly kind: "recipe-delete";
  readonly recipeId: string;
}

/**
 * Stage 11 / PR #070n-dualwrite — water-log per-(user, dateKey) row.
 * A row stores a single integer counter (the shape the retired pushup
 * counter used to have)
 * keyed by date. There is no soft-delete — `volume_ml = 0` is a valid
 * "reset for that day" state and the diff still emits the op so
 * cross-device LWW resolution converges.
 */
export interface WaterLogSetOp {
  readonly kind: "water-log-set";
  readonly dateKey: string;
  /** Абсолютний підсумок дня; локальний SQLite завжди пише саме його. */
  readonly volumeMl: number;
  /**
   * Дельта «додав / відняв N мл» (ненульове ціле), коли зміну зробила дія
   * додавання, а не явна правка значення. Якщо задана, у sync-outbox їде
   * `delta_ml`, і сервер ДОДАЄ її до свого значення (комутативно між
   * пристроями) замість LWW-заміни. `volume_ml` у тому ж рядку лишається
   * абсолютним підсумком: старий сервер дельти не знає й робить `set`
   * (стара поведінка, без втрати). Відсутня - явна правка (`set`).
   */
  readonly deltaMl?: number;
}

/**
 * Stage 11 / PR #070n-dualwrite — singleton shopping-list row.
 * Mirrors `prefs-upsert`: a single row per user with the whole
 * document JSON-encoded into `data_json`.
 */
export interface ShoppingListSetOp {
  readonly kind: "shopping-list-set";
  readonly shoppingList: NutritionShoppingListSnapshot;
}

/**
 * W1-KBJU-APPEND стадія 1 — нова СХОДИНКА в append-only журналі цілей КБЖВ.
 *
 * Емітується ДОДАТКОВО до `prefs-upsert`, а не замість нього: старий шлях
 * (`nutrition_prefs.prefs_json`) лишається єдиним джерелом цілі для всіх
 * екранів на цій стадії. Якщо журнал зламається — продукт не помітить.
 *
 * `effectiveFrom` тут НЕМА навмисно. День рахує адаптер із `clientTs` через
 * `getKyivDayKey` — цей модуль лишається ЧИСТОЮ функцією `prev → next` без
 * `new Date()` і без таймзонних залежностей, інакше його власні тести
 * почали б залежати від годинника машини.
 *
 * Значення — сирі поля `NutritionPrefs`, `null` = «ціль не задана». `null`
 * НЕ згортається в 0: нуль означав би «весь день у мінусі» замість «цілі
 * немає».
 */
export interface GoalPeriodInsertOp {
  readonly kind: "goal-period-insert";
  readonly goal: NutritionGoalSnapshot;
  readonly origin: "manual" | "preset" | "tdee";
}

export type NutritionDualWriteOp =
  | MealUpsertOp
  | MealDeleteOp
  | PantryUpsertOp
  | PantryDeleteOp
  | PrefsUpsertOp
  | RecipeUpsertOp
  | RecipeDeleteOp
  | WaterLogSetOp
  | ShoppingListSetOp
  | GoalPeriodInsertOp
  | GoalPeriodRestoreOp
  | PantryEventAppendOp
  | PlanSetOp;

// -----------------------------------------------------------------------
// State shape — what LS looks like across all nutrition keys
// -----------------------------------------------------------------------

export interface NutritionDualWriteState {
  readonly meals: readonly NutritionMealSnapshot[];
  readonly pantries: readonly NutritionPantrySnapshot[];
  readonly prefs: NutritionPrefsSnapshot | null;
  readonly recipes: readonly NutritionRecipeSnapshot[];
  /**
   * Water log keyed by `YYYY-MM-DD` (local date). Stage 11 /
   * PR #070n-dualwrite. Empty record means «no water rows yet».
   */
  readonly waterLog: Readonly<Record<string, number>>;
  /**
   * Shopping list singleton. `null` means «no row in
   * `nutrition_shopping_list` yet» — the diff treats `null → non-null`
   * as a single `shopping-list-set` op.
   */
  readonly shoppingList: NutritionShoppingListSnapshot | null;
  /**
   * Плани харчування (денний / тижневий), міграція 180. Опційне: старіші стани
   * (тести) його не несуть - трактується як «нічого не змінилось».
   */
  readonly plans?: readonly NutritionPlanSnapshot[];
  /**
   * Підказка наміру лише для поточного переходу: `dateKey -> Δмл` для днів, де
   * воду ДОДАЛИ/ВІДНЯЛИ (а не виправили значення). Не персистований стан.
   * Накопичується `noteNutritionWaterDelta` між діями й споживається одним
   * `persistNutritionWaterLog`.
   */
  readonly waterDeltas?: Readonly<Record<string, number>>;
  /** Черга ledger-подій цього переходу, не персистований стан — деталі в
   * `diff.pantryEvents.ts` (W1-PANTRY-APPEND стадія 2). Опційне: старіші
   * стани, зібрані вручну в тестах, не несуть цього поля — трактується як
   * `[]` (`diffPantryEventOps` уже робить `?? []`). */
  readonly pantryEvents?: readonly NutritionPantryEventSnapshot[];
  /** Черга сходинок цілей, які відновлює бекап (`diff.goalPeriodRestore.ts`). */
  readonly goalPeriodRestores?: readonly NutritionGoalPeriodRestoreSnapshot[];
  /** Походження зміни цілі лише для поточного переходу. */
  readonly goalOrigin?: "manual" | "preset" | "tdee";
}

/**
 * Порожній стартовий стан для diff-ів, що будують операції «з нуля» —
 * зокрема `demoSeedImport.ts`, який рахує `diffNutritionDualWriteOps(EMPTY, next)`,
 * бо демо-payload завжди йде в порожню SQLite-БД. Мірор
 * `EMPTY_FIZRUK_DUAL_WRITE_STATE` (`fizruk/lib/fizrukDualWriteState.ts`).
 */
export const EMPTY_NUTRITION_DUAL_WRITE_STATE: NutritionDualWriteState = {
  meals: [],
  pantries: [],
  prefs: null,
  recipes: [],
  waterLog: {},
  shoppingList: null,
  pantryEvents: [],
};

// -----------------------------------------------------------------------
// Diff
// -----------------------------------------------------------------------

/**
 * Compute the dual-write operation list for the transition `prev → next`.
 *
 * Stable iteration order:
 *   1. meal-upsert / meal-delete (by id asc)
 *   2. pantry-upsert / pantry-delete (by id asc)
 *   3. prefs-upsert
 *   4. recipe-upsert / recipe-delete (by id asc)
 *   5. water-log-set (by dateKey asc) — Stage 11 / PR #070n-dualwrite
 *   6. shopping-list-set (at most one) — Stage 11 / PR #070n-dualwrite
 */
export function diffNutritionDualWriteOps(
  prev: NutritionDualWriteState,
  next: NutritionDualWriteState,
): NutritionDualWriteOp[] {
  const ops: NutritionDualWriteOp[] = [];

  // --- Meals ---
  diffArray(
    prev.meals,
    next.meals,
    (m) => m.id,
    mealChanged,
    (m) => ops.push({ kind: "meal-upsert", meal: m }),
    (id) => ops.push({ kind: "meal-delete", mealId: id }),
  );

  // --- Pantries ---
  // data-40: id усіх позицій `next` по всіх місцях — щоб переїзд позиції між
  // місцями не вважався видаленням у старому місці.
  const nextItemIds = new Set<string>();
  for (const pantry of next.pantries) {
    for (const item of pantry.items) nextItemIds.add(item.id);
  }
  diffArray(
    prev.pantries,
    next.pantries,
    (p) => p.id,
    pantryChanged,
    (p, prevPantry) =>
      ops.push(
        prevPantry
          ? {
              kind: "pantry-upsert",
              pantry: p,
              ...computePantryDelta(prevPantry, p, nextItemIds),
            }
          : // Місця немає в `prev` (новe або warm-кеш відстав від SQLite):
            // явна дельта «усі позиції змінені, нічого не прибрано», інакше
            // адаптер упав би на повний reconcile і поховав би рядки, що вже
            // доїхали в SQLite з іншого пристрою.
            {
              kind: "pantry-upsert",
              pantry: p,
              changedItemIds: p.items.map((item) => item.id),
              removedItemIds: [],
              pantryFieldsChanged: true,
            },
      ),
    (id) => ops.push({ kind: "pantry-delete", pantryId: id }),
  );

  diffPantryEventOps(prev, next, ops); // W1-PANTRY-APPEND стадія 2

  // --- Prefs (singleton) ---
  if (prefsChanged(prev.prefs, next.prefs) && next.prefs) {
    const patch = computePrefsPatch(prev.prefs, next.prefs);
    // Семантично однакові prefs (лише інший порядок/форматування JSON):
    // слати нічого.
    if (!patch || !isEmptyPrefsPatch(patch)) {
      ops.push(
        patch
          ? { kind: "prefs-upsert", prefs: next.prefs, patch }
          : { kind: "prefs-upsert", prefs: next.prefs },
      );
    }
  }

  // --- Журнал цілей КБЖВ (W1-KBJU-APPEND, стадія 1) ---
  // ДОДАТКОВО до `prefs-upsert` вище, який навмисно лишився недоторканим.
  diffGoalPeriodOps(prev, next, ops);
  diffGoalPeriodRestoreOps(prev, next, ops); // data-35: відновлення з бекапу

  // --- Recipes ---
  diffArray(
    prev.recipes,
    next.recipes,
    (r) => r.id,
    () => true, // always upsert on reference change — JSON blob
    (r) => ops.push({ kind: "recipe-upsert", recipe: r }),
    (id) => ops.push({ kind: "recipe-delete", recipeId: id }),
  );

  // --- Water log (Stage 11) ---
  diffWaterLogOps(prev, next, ops);

  // --- Shopping list (Stage 11) ---
  diffShoppingListOps(prev, next, ops);

  // --- Плани харчування (міграція 180) ---
  diffPlanOps(prev, next, ops);

  return ops;
}

// -----------------------------------------------------------------------
// Stage 11 — water log diff
// -----------------------------------------------------------------------

function diffWaterLogOps(
  prev: NutritionDualWriteState,
  next: NutritionDualWriteState,
  ops: NutritionDualWriteOp[],
): void {
  const prevLog = prev.waterLog ?? {};
  const nextLog = next.waterLog ?? {};
  if (prevLog === nextLog) return;
  const setOps: WaterLogSetOp[] = [];
  const allKeys = new Set([...Object.keys(prevLog), ...Object.keys(nextLog)]);
  for (const dateKey of allKeys) {
    const prevVal = prevLog[dateKey] ?? 0;
    const nextVal = nextLog[dateKey] ?? 0;
    if (prevVal === nextVal) continue;
    const delta = next.waterDeltas?.[dateKey];
    // Дельта лише коли підказка збігається з диффом кешу: інакше (гейт
    // відкинув попередню дію, кеш відстав) дельта розійшлась би з абсолютним
    // підсумком, і сервер додав би не те, що бачить людина. Тоді - явний `set`.
    setOps.push(
      typeof delta === "number" &&
        Number.isInteger(delta) &&
        delta !== 0 &&
        delta === nextVal - prevVal
        ? { kind: "water-log-set", dateKey, volumeMl: nextVal, deltaMl: delta }
        : { kind: "water-log-set", dateKey, volumeMl: nextVal },
    );
  }
  setOps.sort((a, b) =>
    a.dateKey < b.dateKey ? -1 : a.dateKey > b.dateKey ? 1 : 0,
  );
  ops.push(...setOps);
}

// -----------------------------------------------------------------------
// Stage 11 — shopping list diff
// -----------------------------------------------------------------------

function isEmptyShoppingListJson(sl: { dataJson: string }): boolean {
  try {
    const parsed = JSON.parse(sl.dataJson) as { categories?: unknown };
    return (
      !parsed ||
      !Array.isArray(parsed.categories) ||
      parsed.categories.length === 0
    );
  } catch {
    return false;
  }
}

function diffShoppingListOps(
  prev: NutritionDualWriteState,
  next: NutritionDualWriteState,
  ops: NutritionDualWriteOp[],
): void {
  if (!shoppingListChanged(prev.shoppingList, next.shoppingList)) return;
  if (!next.shoppingList) return;
  // data-03: «рядка немає → порожній дефолт» не є зміною. Інакше холодний
  // маунт (новий пристрій) емітить shopping-list-set зі свіжим client_ts,
  // і whole-row LWW затирає реальний список на сервері.
  if (prev.shoppingList === null && isEmptyShoppingListJson(next.shoppingList))
    return;
  ops.push({ kind: "shopping-list-set", shoppingList: next.shoppingList });
}

// -----------------------------------------------------------------------
// W1-KBJU-APPEND стадія 1 — журнал цілей КБЖВ
// -----------------------------------------------------------------------

/**
 * Емітує `goal-period-insert`, коли змінилась ХОЧ ОДНА ціль КБЖВ.
 *
 * Порівнюємо РОЗІБРАНІ значення, а не рядок `prefsJson`: у блобі живуть ще
 * `reminderHour`, `mealTemplates`, `exclude` тощо, і зміна будь-чого з них
 * породжувала б порожню сходинку «ціль та сама» — журнал намірів забився б
 * шумом за тиждень.
 *
 * `waterMl` теж рахується зміною цілі: він частина знімка, і сходинка без
 * нього змусила б майбутній резолвер шукати воду в іншому місці.
 *
 * Перший знімок (`prev.prefs === null`) сходинку НЕ дає, якщо всі цілі
 * порожні: юзер, який щойно відкрив модуль, ще нічого не хотів.
 */
function diffGoalPeriodOps(
  prev: NutritionDualWriteState,
  next: NutritionDualWriteState,
  ops: NutritionDualWriteOp[],
): void {
  if (!next.prefs) return;
  const nextGoal = extractGoalSnapshot(next.prefs);
  if (nextGoal === null) return;

  const prevGoal = prev.prefs ? extractGoalSnapshot(prev.prefs) : null;
  if (prevGoal !== null && !goalChanged(prevGoal, nextGoal)) return;
  if (prevGoal === null && isEmptyGoal(nextGoal)) return;

  ops.push({
    kind: "goal-period-insert",
    goal: nextGoal,
    origin: next.goalOrigin ?? "manual",
  });
}

/** `null` тільки коли `prefsJson` взагалі не парситься. */
function extractGoalSnapshot(
  prefs: NutritionPrefsSnapshot,
): NutritionGoalSnapshot | null {
  let raw: unknown;
  try {
    raw = JSON.parse(prefs.prefsJson || "{}");
  } catch {
    // Пошкоджений блоб — не привід вигадувати ціль. Старий шлях
    // (`prefs-upsert`) уже поїхав вище і поводиться як раніше.
    return null;
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  return {
    kcal: finiteOrNull(o["dailyTargetKcal"]),
    proteinG: finiteOrNull(o["dailyTargetProtein_g"]),
    fatG: finiteOrNull(o["dailyTargetFat_g"]),
    carbsG: finiteOrNull(o["dailyTargetCarbs_g"]),
    waterMl: finiteOrNull(o["waterGoalMl"]),
  };
}

/** `null` для всього, що не є скінченним числом — зокрема для `0` не є. */
function finiteOrNull(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return value;
}

function goalChanged(
  prev: NutritionGoalSnapshot,
  next: NutritionGoalSnapshot,
): boolean {
  return (
    prev.kcal !== next.kcal ||
    prev.proteinG !== next.proteinG ||
    prev.fatG !== next.fatG ||
    prev.carbsG !== next.carbsG ||
    prev.waterMl !== next.waterMl
  );
}

function isEmptyGoal(goal: NutritionGoalSnapshot): boolean {
  return (
    goal.kcal === null &&
    goal.proteinG === null &&
    goal.fatG === null &&
    goal.carbsG === null &&
    goal.waterMl === null
  );
}

// -----------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------

function diffArray<T extends { readonly id: string }>(
  prev: readonly T[],
  next: readonly T[],
  getId: (item: T) => string,
  hasChanged: (prev: T, next: T) => boolean,
  onUpsert: (item: T, prevItem?: T) => void,
  onDelete: (id: string) => void,
): void {
  const prevMap = new Map<string, T>();
  for (const item of prev) prevMap.set(getId(item), item);

  const nextMap = new Map<string, T>();
  for (const item of next) nextMap.set(getId(item), item);

  // Upserts: items in next that are new or changed.
  const sortedNextIds = [...nextMap.keys()].sort();
  for (const id of sortedNextIds) {
    const nextItem = nextMap.get(id) as (typeof next)[number];
    const prevItem = prevMap.get(id);
    if (!prevItem) {
      onUpsert(nextItem);
    } else if (prevItem !== nextItem && hasChanged(prevItem, nextItem)) {
      onUpsert(nextItem, prevItem);
    }
  }

  // Deletes: items in prev that are absent in next.
  const sortedPrevIds = [...prevMap.keys()].sort();
  for (const id of sortedPrevIds) {
    if (!nextMap.has(id)) {
      onDelete(id);
    }
  }
}

/**
 * Shallow comparison of meal fields to detect changes. Macros are
 * compared by reference — caller code (the snapshot extractor) keeps
 * the same macros object when it doesn't mutate the meal.
 */
function mealChanged(
  prev: NutritionMealSnapshot,
  next: NutritionMealSnapshot,
): boolean {
  return (
    prev.dateKey !== next.dateKey ||
    prev.time !== next.time ||
    prev.mealType !== next.mealType ||
    prev.name !== next.name ||
    prev.label !== next.label ||
    prev.source !== next.source ||
    prev.macroSource !== next.macroSource ||
    prev.amountG !== next.amountG ||
    prev.foodId !== next.foodId ||
    prev.isDemo !== next.isDemo ||
    !macrosEqual(prev.macros, next.macros)
  );
}

function macrosEqual(
  a: NutritionMacrosSnapshot | null,
  b: NutritionMacrosSnapshot | null,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.kcal === b.kcal &&
    a.protein_g === b.protein_g &&
    a.fat_g === b.fat_g &&
    a.carbs_g === b.carbs_g
  );
}

/**
 * Pantry change detection: top-level fields + items value compare. The
 * adapter re-upserts the full items list into local SQLite when a
 * pantry-upsert is emitted, but since rel-10 only the items listed in the
 * op's `changedItemIds` (see `diff.pantryDelta.ts`) go to the sync outbox.
 */
function pantryChanged(
  prev: NutritionPantrySnapshot,
  next: NutritionPantrySnapshot,
): boolean {
  return (
    prev.name !== next.name ||
    prev.text !== next.text ||
    pantryItemsChanged(prev.items, next.items)
  );
}

// Value-based compare: extractPantrySnapshots rebuilds the items array
// on every persist, so a reference check emits a spurious pantry-upsert
// per hydration write. Those no-op upserts feed the overlay→persist→
// refresh loop, and a stale in-flight upsert un-tombstones rows the
// user just deleted (DCRUD-007 resurrection).
function pantryItemsChanged(
  prev: readonly NutritionPantryItemSnapshot[],
  next: readonly NutritionPantryItemSnapshot[],
): boolean {
  if (prev === next) return false;
  if (prev.length !== next.length) return true;
  for (let i = 0; i < prev.length; i += 1) {
    const a = prev[i];
    const b = next[i];
    if (!a || !b) return true;
    if (
      a.id !== b.id ||
      a.name !== b.name ||
      a.qty !== b.qty ||
      a.unit !== b.unit ||
      a.notes !== b.notes ||
      (a.sources ?? null) !== (b.sources ?? null)
    ) {
      return true;
    }
  }
  return false;
}

function prefsChanged(
  prev: NutritionPrefsSnapshot | null,
  next: NutritionPrefsSnapshot | null,
): boolean {
  if (prev === next) return false;
  if (!prev || !next) return prev !== next;
  return (
    prev.prefsJson !== next.prefsJson ||
    prev.activePantryId !== next.activePantryId
  );
}

function shoppingListChanged(
  prev: NutritionShoppingListSnapshot | null,
  next: NutritionShoppingListSnapshot | null,
): boolean {
  if (prev === next) return false;
  if (!prev || !next) return prev !== next;
  return prev.dataJson !== next.dataJson;
}
