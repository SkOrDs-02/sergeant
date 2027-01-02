/**
 * Last validated: 2026-06-15
 * Status: Active
 * Web I/O-адаптер для модуля Харчування: prefs, pantries, log.
 *
 * Stage 8 PR #057n-tombstone (`https://github.com/Skords-01/Sergeant/blob/d068c73a2f21881d5c1305544fe99f3ea8be81f4/docs/90-work/planning/archive/storage-roadmap.md`): the
 * `load*` / `persist*` helpers below no longer touch `localStorage`.
 * The SQLite-WASM `nutrition_*` tables are the source of truth — reads
 * pull from the in-process cache populated by
 * `refreshNutritionSqliteState` (warmed at boot), and writes go through
 * the dual-write pipeline (`triggerNutritionDualWrite`) which mirrors
 * to SQLite and bumps the cache so subsequent reads see the change.
 *
 * Pure-логіка (normalize/default/mutation-хелпери + типи + LS-ключі) живе
 * у `@sergeant/nutrition-domain` і спільна з `apps/mobile`. Реекспорти
 * старої поверхні цього модуля лишаються тут, щоб існуючі
 * `../lib/nutritionStorage.js` імпорти всередині `apps/web` не довелось
 * переписувати.
 */
import {
  NUTRITION_ACTIVE_PANTRY_KEY,
  NUTRITION_LOG_KEY,
  NUTRITION_PANTRIES_KEY,
  NUTRITION_PREFS_KEY,
  buildPantryInitialCheckpointId,
  canonicalFoodKey,
  defaultNutritionPrefs,
  makeDefaultPantry,
  normalizeNutritionLog,
  normalizeNutritionPrefs,
  normalizePantries,
  normalizeShoppingList,
  resolvePantryItemIds,
  type NutritionLog,
  type GoalPeriod,
  type NutritionPrefs,
  type Pantry,
  type ShoppingList,
} from "@sergeant/nutrition-domain";

import {
  getNutritionDualWriteUserId,
  hasPendingNutritionDualWrites,
  triggerNutritionDualWrite,
  type NutritionDualWriteState,
} from "./sqliteWriter/index.js";
import { readActiveSqliteVfs } from "../../../core/db/storageBackendState.js";
import { hasCompletedInitialPull } from "../../../core/syncEngine/initialPullState.js";
import { isSyncableUserId } from "../../../core/syncEngine/syncableUserId.js";
import type {
  NutritionMealSnapshot,
  NutritionPlanSnapshot,
  NutritionPantryEventSnapshot,
  NutritionPantrySnapshot,
  NutritionRecipeSnapshot,
} from "./sqliteWriter/diff.js";
import {
  getCachedNutritionSqliteState,
  type SqliteNutritionCache,
} from "./sqliteReader.js";
import type { SavedRecipe } from "./recipeBook.js";
import { emitHubBus } from "@shared/lib/modules/hubBus";

export {
  ESTIMATED_KCAL_SHARE_THRESHOLD,
  NUTRITION_ACTIVE_PANTRY_KEY,
  NUTRITION_LOG_KEY,
  NUTRITION_PANTRIES_KEY,
  NUTRITION_PREFS_KEY,
  addDaysISODate,
  addLogEntry,
  defaultNutritionPrefs,
  duplicatePreviousDayMeals,
  estimateLogBytes,
  getDayMacros,
  getDaySummary,
  getMacrosForDateRange,
  lastNDayKeysOldestFirst,
  makeDefaultPantry,
  mergeNutritionLogs,
  normalizeMeal,
  normalizeNutritionLog,
  normalizePantries,
  removeLogEntry,
  searchMealsByName,
  trimLogOldestDays,
  updateLogEntry,
  updatePantry,
} from "@sergeant/nutrition-domain";
export type {
  DaySummary,
  MacrosRow,
  Meal,
  MealMacroSource,
  MealSearchResult,
  MealSource,
  MealTemplate,
  NutritionDay,
  NutritionGoal,
  NutritionLog,
  NutritionLogLike,
  NutritionPrefs,
  Pantry,
} from "@sergeant/nutrition-domain";
// W1-PANTRY-APPEND стадія 2 — re-export так, щоб callers (useNutritionPantries,
// chat-action executors, тести) не мусили знати, що тип фізично живе в
// `sqliteWriter/diff.ts`.
export type { NutritionPantryEventSnapshot };

// ─────────────────────────────────────────────
// Reads — backed by the SQLite warm cache (Stage 8 PR #057n-tombstone).
//
// Before the boot completes the cache returns its `EMPTY_CACHE`
// defaults; the hooks pair these synchronous reads with an overlay
// effect that re-renders once the cache warms (see `sqliteReadGate`).
// ─────────────────────────────────────────────

export function loadNutritionPrefs(
  _key: string = NUTRITION_PREFS_KEY,
): NutritionPrefs {
  const cache = getCachedNutritionSqliteState();
  return cache.prefs
    ? normalizeNutritionPrefs(cache.prefs)
    : defaultNutritionPrefs();
}

/**
 * data-04: початковий догін курсора для поточного користувача завершено (або
 * його в цього користувача не буде: анонімний режим не синкається).
 *
 * Поки контекст dual-write ще не зареєстровано (auth резолвиться), id
 * невідомий, тож довіряємо лише факту «якийсь pull уже завершувався».
 */
export function isInitialSyncSettled(): boolean {
  const userId = getNutritionDualWriteUserId();
  if (userId === null) return hasCompletedInitialPull();
  if (!isSyncableUserId(userId)) return true;
  return hasCompletedInitialPull(userId);
}

/**
 * data-04: чи можна писати `nutrition_prefs`. Рядок prefs — один blob на
 * акаунт (шаблони страв, ціль, вода, нагадування), і сервер замінює його
 * цілком за LWW. До гідратації `loadNutritionPrefs()` віддає ДЕФОЛТИ, тож
 * запис із них стирає справжні налаштування на всіх пристроях.
 *
 * Гідратовано, якщо кеш Їжі ПРОГРІТО (`refreshedAt !== null`) І він має рядок
 * prefs АБО початковий pull завершено. Прапор pull без прогрітого кешу не
 * годиться: на вже наявному пристрої pull без nutrition-опів кеш не торкається,
 * а бут кешу міг упасти або ще не довантажитись, тож `loadNutritionPrefs()`
 * знову дав би дефолти (той самий гейт, що в `isNutritionSingletonWritable`).
 */
export function isNutritionPrefsHydrated(): boolean {
  if (!isNutritionCacheWarm()) return false;
  try {
    if (getCachedNutritionSqliteState().prefs != null) return true;
  } catch {
    return false;
  }
  return isInitialSyncSettled();
}

/**
 * «Останній записаний prefs»: кеш Їжі оновлюється лише після асинхронного
 * apply → refresh у черзі dual-write, тож два швидкі патчі підряд (blur поля
 * і одразу click по тумблеру) бачили б ОДИН і той самий застарілий кеш, і
 * повний `prefs_json` другого перезаписував би перший. `persistNutritionPrefs`
 * кладе сюди результат синхронно; він діє, доки кеш не оновився (інший
 * обʼєкт кешу) і в черзі немає незавершених записів. Тоді кеш знову джерело
 * правди (і для змін, що прийшли з pull).
 */
interface PrefsOverlay {
  readonly prefs: NutritionPrefs;
  readonly cacheRef: SqliteNutritionCache;
}
let prefsOverlay: PrefsOverlay | null = null;

function getPrefsOverlay(): NutritionPrefs | null {
  if (prefsOverlay === null) return null;
  const cache = getCachedNutritionSqliteState();
  if (prefsOverlay.cacheRef === cache || hasPendingNutritionDualWrites()) {
    return prefsOverlay.prefs;
  }
  prefsOverlay = null;
  return null;
}

/**
 * Актуальні prefs: останній запис (поки кеш не наздогнав), інакше кеш. Базa
 * для накладання патча, а також те, що мають читати Settings/хуки, щоб не
 * бачити застарілий кеш між записом і його refresh.
 */
export function loadLatestNutritionPrefs(): NutritionPrefs {
  return getPrefsOverlay() ?? loadNutritionPrefs();
}

/**
 * Prefs, які щойно записав `persistNutritionPrefs` (з урахуванням його
 * нормалізації, напр. `adaptiveGoalEnabled: false` після ручної цілі), або
 * `null`, коли запису не було / кеш уже наздогнав.
 */
export function peekLastWrittenNutritionPrefs(): NutritionPrefs | null {
  return getPrefsOverlay();
}

export interface PersistNutritionPrefsOptions {
  /**
   * Лише для явної заміни всього стану (відновлення з бекапу): користувач
   * свідомо хоче, щоб ЦІЛИЙ blob переміг. Решта викликачів — через
   * {@link patchNutritionPrefs}.
   */
  readonly allowUnhydrated?: boolean;
}

/**
 * Запис ЦІЛОГО об'єкта prefs. Повертає `false` (і нічого не пише), доки
 * prefs не гідратовано — див. {@link isNutritionPrefsHydrated}. Викликач, що
 * змінює окремі поля, бере {@link patchNutritionPrefs}: він накладає зміну на
 * актуальний кеш у момент виклику, а не на застарілий стан компонента.
 */
export function persistNutritionPrefs(
  prefs: NutritionPrefs | null | undefined,
  _key: string = NUTRITION_PREFS_KEY,
  goalOrigin?: "manual" | "preset" | "tdee",
  options: PersistNutritionPrefsOptions = {},
): boolean {
  if (!options.allowUnhydrated && !isNutritionPrefsHydrated()) return false;
  const prev = peekNutritionDualWriteState();
  if (prev === null) return true;
  const previousPrefs = prev.prefs
    ? normalizeNutritionPrefs(JSON.parse(prev.prefs.prefsJson) as unknown)
    : defaultNutritionPrefs();
  const requestedPrefs = prefs || defaultNutritionPrefs();
  const effectiveOrigin =
    goalOrigin ??
    (requestedPrefs.adaptiveGoalEnabled &&
    requestedPrefs.adaptiveGoalLastUpdatedAt != null &&
    requestedPrefs.adaptiveGoalLastUpdatedAt !==
      previousPrefs.adaptiveGoalLastUpdatedAt
      ? "preset"
      : "manual");
  const goalChanged =
    previousPrefs.dailyTargetKcal !== requestedPrefs.dailyTargetKcal ||
    previousPrefs.dailyTargetProtein_g !==
      requestedPrefs.dailyTargetProtein_g ||
    previousPrefs.dailyTargetFat_g !== requestedPrefs.dailyTargetFat_g ||
    previousPrefs.dailyTargetCarbs_g !== requestedPrefs.dailyTargetCarbs_g;
  const nextPrefs =
    goalChanged && effectiveOrigin === "manual"
      ? { ...requestedPrefs, adaptiveGoalEnabled: false }
      : requestedPrefs;
  const next: NutritionDualWriteState = {
    ...prev,
    prefs: {
      prefsJson: JSON.stringify(nextPrefs),
      activePantryId: prev.prefs?.activePantryId ?? null,
    },
    goalOrigin: effectiveOrigin,
  };
  prefsOverlay = {
    prefs: nextPrefs,
    cacheRef: getCachedNutritionSqliteState(),
  };
  triggerNutritionDualWrite(prev, next);
  return true;
}

/**
 * Накладає `patch` (лише змінені поля) на АКТУАЛЬНИЙ кеш prefs у момент
 * виклику й пише результат. Непов'язані поля (шаблони страв, вода,
 * нагадування…) беруться з останнього запису або кешу, а не зі стану
 * компонента, який міг застаріти. `false` — prefs ще не гідратовано, нічого не записано.
 */
export function patchNutritionPrefs(
  patch: Partial<NutritionPrefs>,
  goalOrigin?: "manual" | "preset" | "tdee",
): boolean {
  if (!isNutritionPrefsHydrated()) return false;
  return persistNutritionPrefs(
    { ...loadLatestNutritionPrefs(), ...patch },
    NUTRITION_PREFS_KEY,
    goalOrigin,
  );
}

/** Патч цілі від автокалібрування за тижневим вікном (origin `tdee`). */
export function patchAdaptiveNutritionPrefs(
  patch: Partial<NutritionPrefs>,
): boolean {
  return patchNutritionPrefs({ ...patch, adaptiveGoalEnabled: true }, "tdee");
}

/** Патч цілі, розрахованої з профілю (origin `preset`). */
export function patchProfileNutritionPrefs(
  patch: Partial<NutritionPrefs>,
): boolean {
  return patchNutritionPrefs({ ...patch, adaptiveGoalEnabled: true }, "preset");
}

export function loadActivePantryId(
  _activeKey: string = NUTRITION_ACTIVE_PANTRY_KEY,
): string {
  const cache = getCachedNutritionSqliteState();
  return cache.activePantryId ?? "home";
}

export function loadPantries(
  _key: string = NUTRITION_PANTRIES_KEY,
  _activeKey: string = NUTRITION_ACTIVE_PANTRY_KEY,
): Pantry[] {
  const cache = getCachedNutritionSqliteState();
  if (cache.pantries.length > 0) return cache.pantries;

  // No SQLite-side pantries (fresh user, or boot not yet complete).
  // The hook's first paint gets a single default `home` pantry — the
  // first user mutation will dual-write the row to SQLite via
  // `persistPantries` below.
  return [makeDefaultPantry()];
}

/**
 * data-10: чи можна писати знімки комори (`pantry-upsert` = повна заміна
 * позицій місця). У memory-режимі (фолбек `:memory:` при збої OPFS/квоти) база
 * на старті порожня, `loadPantries()` віддає дефолти, а запис із них журналюється
 * (журнал у memory не знімається) і на справжній базі soft-delete-ить усі живі
 * позиції. Тому там пишемо, лише коли комору гідровано з реального джерела: кеш
 * вже має комори або початковий pull завершено (гейти data-04). Поза memory-
 * режимом поведінка не змінюється.
 */
function isPantrySnapshotWritable(): boolean {
  if (readActiveSqliteVfs() !== "memory") return true;
  try {
    if (getCachedNutritionSqliteState().pantries.length > 0) return true;
  } catch {
    return false;
  }
  return isInitialSyncSettled();
}

// A second edit can restore the cached quantity while the first edit is
// still queued. Diff against the queued snapshot until SQLite catches up.
let pendingPantrySnapshot: {
  userId: string | null;
  pantries: NutritionDualWriteState["pantries"];
} | null = null;

export function persistPantries(
  _key: string = NUTRITION_PANTRIES_KEY,
  _activeKey: string = NUTRITION_ACTIVE_PANTRY_KEY,
  pantries?: Pantry[] | null,
  activeId?: string | null,
): boolean {
  if (!isPantrySnapshotWritable()) return false;
  const cached = peekNutritionDualWriteState();
  if (cached === null) return true;
  const userId = getNutritionDualWriteUserId();
  const prev =
    pendingPantrySnapshot?.userId === userId
      ? { ...cached, pantries: pendingPantrySnapshot.pantries }
      : cached;
  const nextPantries: Pantry[] = Array.isArray(pantries) ? pantries : [];
  const nextActive: string | null = activeId ? String(activeId) : null;
  const next: NutritionDualWriteState = {
    ...prev,
    pantries: extractPantrySnapshots(nextPantries),
    prefs: {
      prefsJson:
        prev.prefs?.prefsJson ?? JSON.stringify(defaultNutritionPrefs()),
      activePantryId: nextActive ?? prev.prefs?.activePantryId ?? null,
    },
  };
  const queued = { userId, pantries: next.pantries };
  pendingPantrySnapshot = queued;
  triggerNutritionDualWrite(prev, next, () => {
    if (pendingPantrySnapshot === queued) pendingPantrySnapshot = null;
  });
  return true;
}

export function loadNutritionLog(
  _key: string = NUTRITION_LOG_KEY,
): NutritionLog {
  const cache = getCachedNutritionSqliteState();
  return normalizeNutritionLog(cache.log);
}

/** Append-only history used by retrospective goal comparisons. */
export function loadNutritionGoalPeriods(): readonly GoalPeriod[] {
  return getCachedNutritionSqliteState().goalPeriods;
}

export function persistNutritionLog(
  log: NutritionLog | null | undefined,
  _key: string = NUTRITION_LOG_KEY,
): boolean {
  const prev = peekNutritionDualWriteState();
  if (prev === null) return true;
  const next: NutritionDualWriteState = {
    ...prev,
    meals: extractMealSnapshots(normalizeNutritionLog(log ?? {})),
  };
  triggerNutritionDualWrite(prev, next);
  // Notify same-tab Hub consumers (F3/F10 fix) so Hub Reports / Dashboard
  // re-aggregate immediately without waiting for a cross-tab storage event.
  emitHubBus("storageUpdated", undefined);
  return true;
}

// ─────────────────────────────────────────────
// Stage 11 / PR #070n-dualwrite — water-log + shopping-list
// dual-write hooks. Mirrors `persistNutritionLog` shape: peek prev
// from the warm cache, build a `next` state with the new slice,
// and fire the dual-write trigger.
// ─────────────────────────────────────────────

/**
 * data-03: чи SQLite warm-кеш Їжі вже прогрівся хоч раз
 * (`refreshedAt !== null`). Whole-blob singleton-и (список покупок, вода)
 * без цього пишуться з порожніх дефолтів.
 */
function isNutritionCacheWarm(): boolean {
  try {
    return getCachedNutritionSqliteState().refreshedAt !== null;
  } catch {
    return false;
  }
}

/**
 * data-04 (посилення data-03): `refreshedAt !== null` означає лише, що
 * ЛОКАЛЬНИЙ бут завершився — на новому пристрої він завершується з порожньою
 * базою ще до першого pull. Whole-blob singleton пишемо, лише якщо кеш уже
 * має власний рядок (`hasLocalRow`) або початковий pull завершено.
 */
export function isNutritionSingletonWritable(hasLocalRow: boolean): boolean {
  if (!isNutritionCacheWarm()) return false;
  return hasLocalRow || isInitialSyncSettled();
}

/**
 * Підказки наміру «додав / відняв N мл» між діями людини і наступним
 * `persistNutritionWaterLog`. До цього виклику підказки підсумовуються за
 * днем. Один прийнятий запис споживає їх і очищає буфер.
 * Без підказки зміна дня їде як
 * абсолютний `set` (скидання, «Змінити» в історії, відновлення з бекапу).
 */
let pendingWaterDeltas: Record<string, number> = {};

/**
 * Записує намір «до дня `dayKey` додали `ml` мл» (від'ємне - відняли). Нуль
 * ігнорується. Сам по собі нічого не пише.
 */
export function noteNutritionWaterDelta(dayKey: string, ml: number): void {
  if (!Number.isInteger(ml) || ml === 0) return;
  const sum = (pendingWaterDeltas[dayKey] ?? 0) + ml;
  if (sum === 0) delete pendingWaterDeltas[dayKey];
  else pendingWaterDeltas[dayKey] = sum;
}

/**
 * «Останній записаний журнал води»: кеш оновлюється лише після асинхронного
 * apply -> refresh, тож друга швидка склянка бачила б застарілий кеш як `prev`,
 * і її дельта не збігалась би з диффом. Діє, доки кеш не оновився (інший
 * обʼєкт) і в черзі немає незавершених записів (той самий прийом, що
 * `prefsOverlay`).
 */
let waterOverlay: {
  log: Record<string, number>;
  cacheRef: SqliteNutritionCache;
} | null = null;

function getWaterOverlay(): Record<string, number> | null {
  if (waterOverlay === null) return null;
  const cache = getCachedNutritionSqliteState();
  if (waterOverlay.cacheRef === cache || hasPendingNutritionDualWrites()) {
    return waterOverlay.log;
  }
  waterOverlay = null;
  return null;
}

function takePendingWaterDeltas(): Record<string, number> | undefined {
  const taken = pendingWaterDeltas;
  pendingWaterDeltas = {};
  return Object.keys(taken).length > 0 ? taken : undefined;
}

/** Test-only: скинути накопичені підказки між кейсами. */
export function __resetNutritionWaterDeltasForTests(): void {
  pendingWaterDeltas = {};
  waterOverlay = null;
}

/**
 * Persist the entire water-log map. Mirrors `persistNutritionLog` — the
 * caller passes the full `Record<dateKey, volumeMl>` and the diff
 * layer emits one `water-log-set` op per changed date. Pre-boot or
 * pre-auth (`peekNutritionDualWriteState() === null`) is a no-op so
 * first-paint stays on the in-memory hook state.
 */
export function persistNutritionWaterLog(
  waterLog: Record<string, number> | null | undefined,
): boolean {
  // data-03/04: whole-blob запис з непрогрітого кешу затирає воду на сервері.
  if (
    !isNutritionSingletonWritable(
      Object.keys(getCachedNutritionSqliteState().waterLog ?? {}).length > 0,
    )
  ) {
    return false;
  }
  // Підказки споживаються лише записом, який пройшов гейт. Відкинута гейтом
  // склянка лишає підказку викликачу. Якщо він відкидає зміну в інтерфейсі,
  // він знімає свою підказку протилежною дельтою. Якщо підказка не збігається
  // зі зміною відносно кешу, diff шле звичайний `set` без `delta_ml`.
  const waterDeltas = takePendingWaterDeltas();
  const peeked = peekNutritionDualWriteState();
  if (peeked === null) return true;
  const overlayLog = getWaterOverlay();
  const prev: NutritionDualWriteState = overlayLog
    ? { ...peeked, waterLog: overlayLog }
    : peeked;
  const safe: Record<string, number> = {};
  if (waterLog && typeof waterLog === "object") {
    for (const [k, v] of Object.entries(waterLog)) {
      const n = Number(v);
      if (Number.isFinite(n) && n >= 0) safe[k] = Math.round(n);
    }
  }
  const next: NutritionDualWriteState = {
    ...prev,
    waterLog: safe,
    ...(waterDeltas ? { waterDeltas } : {}),
  };
  waterOverlay = { log: safe, cacheRef: getCachedNutritionSqliteState() };
  triggerNutritionDualWrite(prev, next);
  return true;
}

/**
 * Дзеркалить в SQLite ОДНУ зміну книги рецептів (збереження або видалення).
 * `recipeBook.ts` пише в IndexedDB; без цього дзеркала `cache.recipes` (те, що
 * читає «Мої рецепти») не бачить IDB-запису, і збережений рецепт зникає при
 * наступному refresh кешу.
 *
 * data-09: раніше сюди передавали ВЕСЬ вміст IDB (`getAll`) як нове повне
 * значення. IDB спільна для всіх акаунтів пристрою, тож диф проти кешу
 * поточного користувача видавав upsert для чужих рецептів і delete для всіх
 * серверних, яких немає в локальній IDB. Тепер база диф-а — кеш поточного
 * користувача, а `next` відрізняється від нього рівно одним рецептом.
 */
function applyRecipeDelta(
  change: (current: NutritionRecipeSnapshot[]) => NutritionRecipeSnapshot[],
): boolean {
  const prev = peekNutritionDualWriteState();
  if (prev === null) return true;
  const next: NutritionDualWriteState = {
    ...prev,
    recipes: change([...prev.recipes]),
  };
  triggerNutritionDualWrite(prev, next);
  return true;
}

/** Один `recipe-upsert`: додати або оновити рецепт, решту книги не чіпати. */
export function upsertNutritionRecipe(recipe: SavedRecipe): boolean {
  const snapshot = recipeSnapshot(recipe);
  return applyRecipeDelta((current) => [
    ...current.filter((r) => r.id !== snapshot.id),
    snapshot,
  ]);
}

/** Один `recipe-delete`: прибрати лише рецепт з цим id. */
export function removeNutritionRecipe(recipeId: string): boolean {
  return applyRecipeDelta((current) =>
    current.filter((r) => r.id !== recipeId),
  );
}

function isShoppingListWritable(): boolean {
  return isNutritionSingletonWritable(
    getCachedNutritionSqliteState().shoppingList != null,
  );
}

/** Перенесення змінює одразу комору й список покупок. */
export function canTransferShoppingToPantry(): boolean {
  return isPantrySnapshotWritable() && isShoppingListWritable();
}

let pendingShoppingSnapshot: {
  userId: string | null;
  shoppingList: NonNullable<NutritionDualWriteState["shoppingList"]>;
} | null = null;

/**
 * Persist the shopping-list singleton. The whole document is sent as
 * one `shopping-list-set` op carrying `dataJson` for `data_json`.
 */
export function persistNutritionShoppingList(
  shoppingList: ShoppingList | null | undefined,
): boolean {
  // data-03: до першого прогріву кешу `loadShoppingList()` дає порожній
  // дефолт; запис такого blob-а = whole-row LWW, що затирає справжній список
  // на всіх пристроях. Тому тут (на відміну від решти persist*) запис ДО
  // прогріву свідомо відкидається, а не буферизується.
  // data-04: прогрітий кеш без власного рядка списку (новий пристрій) теж не
  // годиться — чекаємо початкового pull.
  if (!isShoppingListWritable()) return false;
  const cached = peekNutritionDualWriteState();
  if (cached === null) return true;
  const userId = getNutritionDualWriteUserId();
  const prev =
    pendingShoppingSnapshot?.userId === userId
      ? { ...cached, shoppingList: pendingShoppingSnapshot.shoppingList }
      : cached;
  const normalized = normalizeShoppingList(shoppingList ?? null);
  const snapshot = { dataJson: JSON.stringify(normalized) };
  const next: NutritionDualWriteState = {
    ...prev,
    shoppingList: snapshot,
  };
  const queued = { userId, shoppingList: snapshot };
  pendingShoppingSnapshot = queued;
  triggerNutritionDualWrite(prev, next, () => {
    // Пізніша правка може бути ще в черзі, коли завершується цей запис.
    if (pendingShoppingSnapshot === queued) pendingShoppingSnapshot = null;
  });
  return true;
}

// ─────────────────────────────────────────────
// Dual-write state extraction (Stage 4 PR #032; rewired by
// PR #057n-tombstone to peek the SQLite warm cache instead of LS).
//
// AI-DANGER: does NOT gate on `isNutritionDualWriteRegistered()` anymore.
// It used to — before `useNutritionDualWriteBoot` registers a context
// (auth `status === "loading"`, right after a fresh nav/reload), every
// `persist*` call below saw `prev === null` and returned `true`
// ("saved") without writing ANYTHING, anywhere — a silent, permanent
// data loss on the very first write of a session (blind nutrition run,
// 2026-09-28: 7 entries typed in that window, all gone on next reload).
// `triggerNutritionDualWrite` (sqliteWriter/index.js) now buffers a call
// made before registration and replays it once a context registers
// within the same page life, so this must keep producing a real `prev`
// snapshot even pre-registration — the cache read below has sane
// `EMPTY_CACHE` defaults and works regardless of registration state.
//
// Recipes live in IndexedDB (`recipeBook.ts`) rather than LS, but the
// SQLite `nutrition_recipes` table is what `sqliteReader.ts` reads back
// into `cache.recipes` — so `prev.recipes` below reflects the cache, and
// `upsertNutritionRecipe()` / `removeNutritionRecipe()` are how `recipeBook.ts`
// mirrors a single IDB write into SQLite so the next cache refresh actually
// contains it.
// ─────────────────────────────────────────────

export function recipeSnapshot(r: SavedRecipe): NutritionRecipeSnapshot {
  return { id: r.id, title: r.title, dataJson: JSON.stringify(r) };
}

export function peekNutritionDualWriteState(): NutritionDualWriteState | null {
  try {
    const cache = getCachedNutritionSqliteState();
    const prefs = getPrefsOverlay() ?? cache.prefs ?? defaultNutritionPrefs();
    return {
      meals: extractMealSnapshots(normalizeNutritionLog(cache.log)),
      pantries: extractPantrySnapshots(normalizePantries(cache.pantries)),
      prefs: {
        prefsJson: JSON.stringify(prefs),
        activePantryId: cache.activePantryId ?? null,
      },
      recipes: cache.recipes.map(recipeSnapshot),
      // Stage 11 / PR #070n-dualwrite — peek water-log + shopping-list
      // from the warm cache. Pre-tombstone these slices may be empty
      // until the call site below dual-writes them on first save —
      // that's fine: the diff treats `0 → N` as a write op and the
      // subsequent reads re-warm them.
      waterLog: cache.waterLog ?? {},
      shoppingList: cache.shoppingList
        ? { dataJson: JSON.stringify(cache.shoppingList) }
        : null,
      // W1-PANTRY-APPEND стадія 2 — завжди `[]`: журнал не читається назад
      // із кешу (readers — стадія 3+). Викликач, що хоче емітити подію,
      // будує `next.pantryEvents` сам — див. `appendNutritionPantryEvent`.
      pantryEvents: [],
      // Міграція 180: плани харчування з кешу (діф порівнює з ними `next`).
      plans: planSnapshotsFromCache(cache.plans),
    };
  } catch {
    return null;
  }
}

function planSnapshotsFromCache(
  plans: SqliteNutritionCache["plans"] | undefined,
): NutritionPlanSnapshot[] {
  const out: NutritionPlanSnapshot[] = [];
  if (plans?.day) out.push({ kind: "day", ...plans.day });
  if (plans?.week) out.push({ kind: "week", ...plans.week });
  return out;
}

// ─────────────────────────────────────────────
// W1-PANTRY-APPEND стадія 2 — append-only журнал руху комори.
//
// Окремий тригер від `persistPantries`: той продовжує писати
// `nutrition_pantry_items.qty` через `pantry-upsert` (незмінно), а ці
// функції ПАРАЛЕЛЬНО дописують у `nutrition_pantry_events` через
// `pantry-event-append` (`diff.pantryEvents.ts`). Викликаються з мутаторів
// `useNutritionPantries.ts` і з HubChat-екзекутора `consume_from_pantry`
// одразу після (або замість, для backfill) звичайного `setPantries`.
// ─────────────────────────────────────────────

/**
 * Дописати ОДНУ подію в журнал руху комори. No-op до автентифікації/бута
 * (`peekNutritionDualWriteState()` поверне `null`) — той самий fast-path
 * gate, що й у решти `persist*`-хелперів цього файлу.
 */
export function appendNutritionPantryEvent(
  event: NutritionPantryEventSnapshot,
): void {
  const prev = peekNutritionDualWriteState();
  if (prev === null) return;
  const next: NutritionDualWriteState = {
    ...prev,
    pantryEvents: [...(prev.pantryEvents ?? []), event],
  };
  triggerNutritionDualWrite(prev, next);
}

// Once-per-session guard: backfill-чекпойнти ідемпотентні (детермінований
// `id` + `INSERT OR IGNORE` і локально, і на сервері), тож повтор нешкідливий
// — але й немає сенсу штовхати N мережевих push-ів на кожен mount хука.
// ponytail: модульний прапор, не персистований — переживає одну вкладку,
// не переживає перезавантаження; підняти до `@shared/storage`, якщо
// повторний виклик між сесіями стане виміряною проблемою.
let pantryBackfillDone = false;

/**
 * Один чекпойнт `'initial'` на кожну живу позицію комори з відомою `qty`
 * (ADR-0077 §5). Детермінований `id` (`buildPantryInitialCheckpointId`)
 * робить повторний виклик безпечним: `INSERT OR IGNORE` схлопує дублі
 * замість подвоєння залишку.
 */
export function backfillNutritionPantryCheckpoints(): void {
  if (pantryBackfillDone) return;
  const prev = peekNutritionDualWriteState();
  if (prev === null) return;
  pantryBackfillDone = true;

  const events: NutritionPantryEventSnapshot[] = [];
  for (const pantry of prev.pantries) {
    for (const item of pantry.items) {
      if (item.qty == null) continue;
      const itemKey = canonicalFoodKey(item.name);
      events.push({
        id: buildPantryInitialCheckpointId(pantry.id, itemKey),
        pantryId: pantry.id,
        itemId: item.id,
        itemKey,
        kind: "initial",
        deltaQty: null,
        absQty: item.qty,
        unit: item.unit,
        source: "backfill",
        mealId: null,
      });
    }
  }
  if (events.length === 0) return;
  const next: NutritionDualWriteState = {
    ...prev,
    pantryEvents: [...(prev.pantryEvents ?? []), ...events],
  };
  triggerNutritionDualWrite(prev, next);
}

/** Test-only: reset the once-per-session backfill guard. */
export function __resetNutritionPantryBackfillForTests(): void {
  pantryBackfillDone = false;
}

export function extractMealSnapshots(
  log: NutritionLog,
): NutritionMealSnapshot[] {
  const out: NutritionMealSnapshot[] = [];
  for (const [dateKey, day] of Object.entries(log)) {
    const meals = Array.isArray(day?.meals) ? day.meals : [];
    for (const m of meals) {
      if (!m || typeof m !== "object" || !m.id) continue;
      out.push({
        id: String(m.id),
        dateKey,
        time: typeof m.time === "string" ? m.time : "",
        mealType: typeof m.mealType === "string" ? m.mealType : "snack",
        name: typeof m.name === "string" ? m.name : "",
        label: typeof m.label === "string" ? m.label : "",
        macros: m.macros ?? null,
        source: typeof m.source === "string" ? m.source : "manual",
        macroSource:
          typeof m.macroSource === "string" ? m.macroSource : "manual",
        amountG: typeof m.amount_g === "number" ? m.amount_g : null,
        foodId: typeof m.foodId === "string" ? m.foodId : null,
        isDemo: m.demo === true,
      });
    }
  }
  return out;
}

export function extractPantrySnapshots(
  pantries: readonly Pantry[],
): NutritionPantrySnapshot[] {
  // data-40: id позиції стабільний — береться з `PantryItem.id` (його видає
  // `mergeItems` при появі позиції, а рідер SQLite повертає як `row.id`).
  // Позиція без id (старий кеш, імпорт старого бекапу) отримує легасі-id за
  // позицією `pantryId::index::name` — це рівно той id, під яким її рядок
  // уже лежить у SQLite/на сервері, тож міграція даних не потрібна, а різні
  // пристрої й версії клієнта сходяться на тому самому id без дублікатів.
  // `taken` спільний для всіх місць: PK рядка — `(user_id, id)`.
  const taken = new Set<string>();
  return pantries.map((p) => {
    const items = p.items ?? [];
    const ids = resolvePantryItemIds(p.id, items, taken);
    return {
      id: p.id,
      name: p.name,
      text: p.text,
      items: items.map((it, idx) => ({
        id: ids[idx] as string,
        name: it.name,
        qty:
          typeof it.qty === "number" && Number.isFinite(it.qty) ? it.qty : null,
        unit: typeof it.unit === "string" ? it.unit : null,
        notes: typeof it.notes === "string" ? it.notes : null,
        // Варіанти покупок їдуть одним JSON-полем разом зі своєю позицією
        // (міграція 130). Порожній список і `null` означають одне й те саме —
        // пишемо `null`, щоб diff не бачив зміни там, де її немає.
        sources:
          Array.isArray(it.sources) && it.sources.length > 0
            ? JSON.stringify(it.sources)
            : null,
      })),
    };
  });
}
