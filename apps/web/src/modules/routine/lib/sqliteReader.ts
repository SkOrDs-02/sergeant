/**
 * SQLite-backed read path for routine state fields.
 *
 * Stage 4 PR #025 of `https://github.com/Skords-01/Sergeant/blob/d068c73a2f21881d5c1305544fe99f3ea8be81f4/docs/90-work/planning/archive/storage-roadmap.md`. Originally
 * read only completions from `routine_entries`. **Stage 10 / PR
 * #070r-dualwrite** extends the reader to all 7 new tables:
 *
 *   - `routine_habits` → `Habit[]`
 *   - `routine_tags` → `Tag[]`
 *   - `routine_categories` → `Category[]`
 *   - `routine_prefs` → `RoutinePrefs`
 *   - `routine_habit_order` → `string[]`
 *   - `routine_completion_notes` → `Record<string, string>`
 *
 * The reader is synchronous-looking but wraps the lazy sqlite-wasm
 * singleton. On web the DB is already open by the time the dual-write
 * layer fires, so `getCachedSqliteState()` returns from a warm cache
 * populated by `refreshSqliteRoutineState()`. The refresh is called:
 *   - once at boot (after migration),
 *   - after every dual-write cycle,
 *   - after every sync-engine pull.
 */

import type { SqliteMigrationClient } from "@sergeant/db-schema/migrate/sqlite";
import type {
  Habit,
  HabitSkip,
  Tag,
  Category,
  RoutinePrefs,
} from "@sergeant/routine-domain";
import {
  readCategories,
  readCompletionNotes,
  readHabitCounts,
  readHabitOrder,
  readHabitSkips,
  readHabits,
  readPrefs,
  readTags,
} from "./sqliteReaderTables.js";
import {
  markRoutineLocalWrites,
  routineLocalWritesMoved,
} from "./localWriteWindow.js";
import {
  applyColdPatchToOrder,
  applyColdPatchToPrefs,
  buildColdRebaseCorrection,
  diffColdPatch,
  emptyColdPatch,
  isColdPatchEmpty,
  mergeColdCompletions,
  mergeColdPatch,
  mergeColdWriteOverDisk,
  type ColdPatch,
  type ColdRebaseCorrection,
} from "./sqliteColdMerge.js";
import {
  dropTouchedFromPatch,
  noteTouchedAfterLoad,
  noteTouchedPrefAfterLoad,
  resetColdPatchTouched,
} from "./coldPatchTouched.js";

// -----------------------------------------------------------------------
// Legacy completions cache (unchanged API, still used by loadRoutineState)
// -----------------------------------------------------------------------

export interface SqliteCompletionsCache {
  /** habit-id → sorted date-key array, same shape as RoutineState.completions */
  completions: Record<string, string[]>;
  /** ISO timestamp of the last successful refresh */
  refreshedAt: string | null;
}

const EMPTY_CACHE: SqliteCompletionsCache = {
  completions: {},
  refreshedAt: null,
};

let cache: SqliteCompletionsCache = { ...EMPTY_CACHE };

// «Диск уже прочитано»: перша публікація знімка з SQLite (або тестовий сід).
// Доти кеш міг прогрітись лише write-through-ом поверх порожнього стану
// (`*ColdWritten`), і знімок диска не відкидають, а зливають зі «своїм»
// станом (`./sqliteColdMerge.ts`). Без цього запис до read-boot ховав
// наявні звички на сесію (знахідка ревʼю 2026-11-29, P3/P3b).
let completionsDiskLoaded = false;
let completionsColdWritten = false;
let stateDiskLoaded = false;
let stateColdWritten = false;

/**
 * Слухач корекції whole-blob рядків після злиття (порядок і prefs). Реєструє
 * writer; reader не імпортує writer, щоб не робити цикл.
 */
let coldRebaseListener: ((correction: ColdRebaseCorrection) => void) | null =
  null;

/**
 * Наміри людини щодо порядку й prefs, зроблені ДО першого читання диска
 * (див. `./sqliteColdMerge.ts`). Живе, доки диск не прочитано; після
 * накладання на диск обнуляється.
 */
let coldPatch: ColdPatch = emptyColdPatch();

/** Явні вибори prefs, ще не внесені в запис журналу (бере `takeColdExplicitPrefs`). */
let pendingExplicitPrefs: Record<string, unknown> = {};

/**
 * Явний вибір людини ДО читання диска. Різницею станів його не видно, коли
 * значення дорівнює дефолту (кеш порожній, дефолт «вже там»), тож
 * `routineStorage.setPref` повідомляє його прямо.
 */
export function noteColdPrefChoice(key: string, value: unknown): void {
  if (stateDiskLoaded) {
    // Після читання диска патч не збирається, але явний вибір треба
    // запамʼятати: патч із журналу не має його перекрити (N3).
    noteTouchedPrefAfterLoad(key);
    return;
  }
  const choice = { [key]: value };
  coldPatch = mergeColdPatch(coldPatch, { ...emptyColdPatch(), prefs: choice });
  pendingExplicitPrefs = { ...pendingExplicitPrefs, ...choice };
}

/** Забрати явні вибори для запису патча в журнал. */
export function takeColdExplicitPrefs(): Record<string, unknown> {
  const taken = pendingExplicitPrefs;
  pendingExplicitPrefs = {};
  return taken;
}

/** `true`, коли стан диска вже прочитано (збій буту НЕ рахується: диск лишається непрочитаним). */
export function isRoutineStateDiskLoaded(): boolean {
  return stateDiskLoaded;
}

export function setRoutineColdRebaseListener(
  listener: ((correction: ColdRebaseCorrection) => void) | null,
): void {
  coldRebaseListener = listener;
}

// DCRUD-007b (mirror of finyk/sqliteReader.ts): concurrent refreshes
// resolve last-writer-wins on the cache; a refresh that started before
// a local mutation but finished after the newer publish used to clobber
// it and escalate into a spurious diff-delete. A refresh publishes only
// while no later-started refresh (or write-through) has published.
// Separate counters per cache; the write-through setters below publish
// too, so an older in-flight refresh can never overwrite them.
let completionsRefreshSeq = 0;
let completionsPublishedSeq = 0;
let completionsClearedThrough = 0;
let stateRefreshSeq = 0;
let statePublishedSeq = 0;
let stateClearedThrough = 0;
let readUserId: string | null = null;

export function setRoutineSqliteReadUser(userId: string | null): string | null {
  const previous = readUserId;
  readUserId = userId;
  return previous;
}

export function isRoutineSqliteReadUser(userId: string): boolean {
  return readUserId === null || readUserId === userId;
}

/**
 * Необовʼязковий «дзвінок назад» читачів: `published = false`, коли знімок
 * диска відкинуто гвардом (запис у польоті або новіша публікація). Потрібен
 * реплею журналу, щоб повторити читання, а не вважати кеш свіжим.
 */
export interface RefreshOutcome {
  published: boolean;
}

/** Returns the current cached completions (sync, zero-cost). */
export function getCachedSqliteCompletions(): SqliteCompletionsCache {
  return cache;
}

/**
 * Refresh the completions cache from the local SQLite `routine_entries`
 * table. Reads all active (non-tombstoned) rows for `userId`, groups
 * them by habit-id, and sorts date-keys ascending.
 *
 * The `id` column follows the `${habitId}:${dateKey}` convention
 * established in PR #024's `buildCompletionRowId`.
 */
export async function refreshSqliteCompletions(
  client: SqliteMigrationClient,
  userId: string,
  outcome?: RefreshOutcome,
): Promise<SqliteCompletionsCache> {
  if (outcome) outcome.published = false;
  if (!isRoutineSqliteReadUser(userId)) return cache;
  const seq = ++completionsRefreshSeq;
  const localWrites = markRoutineLocalWrites();
  const rows = await client.all<{ id: string }>(
    `SELECT id FROM routine_entries
      WHERE user_id = ? AND deleted_at IS NULL`,
    [userId],
  );
  if (seq <= completionsClearedThrough || !isRoutineSqliteReadUser(userId))
    return cache;
  if (outcome) outcome.published = true;

  const completions: Record<string, string[]> = {};
  for (const row of rows) {
    const sep = row.id.indexOf(":");
    if (sep <= 0 || sep === row.id.length - 1) continue;
    const habitId = row.id.slice(0, sep);
    const dateKey = row.id.slice(sep + 1);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) continue;
    const list = completions[habitId];
    if (list) list.push(dateKey);
    else completions[habitId] = [dateKey];
  }

  // Sort each habit's date-keys ascending for consistency with LS path
  for (const list of Object.values(completions)) {
    list.sort();
  }

  if (completionsColdWritten && !completionsDiskLoaded) {
    // Кеш прогріто write-through-ом до першого читання диска: знімок не
    // відкидаємо (ні за seq, ні за вікном запису), а зливаємо зі своїм станом.
    completionsPublishedSeq = Math.max(completionsPublishedSeq, seq);
    completionsDiskLoaded = true;
    completionsColdWritten = false;
    cache = {
      completions: mergeColdCompletions(completions, cache.completions),
      // eslint-disable-next-line no-restricted-syntax -- UTC-мітка прогріву кешу, не доменний день
      refreshedAt: new Date().toISOString(),
    };
    return cache;
  }
  if (seq <= completionsPublishedSeq) {
    if (outcome) outcome.published = false;
    return cache;
  }
  // Той самий причинний гвард, що й у `refreshSqliteRoutineState`: знімок,
  // прочитаний доки dual-write у польоті, старший за write-through-відмітку.
  // Найперший boot-refresh нового акаунта чекає, поки відкриється sqlite-wasm
  // (секунди), і читає базу, куди відмітка ще не дійшла (rel-15, відтворено
  // 2026-10-08: `rows=0`, `moved=true`, кеш 1→0, кільце 0/1). Розбір —
  // `./localWriteWindow.ts`. Гвард лише на ТЕПЛИЙ кеш (`refreshedAt` звіряється
  // тут, після читання: write-through міг прогріти кеш, поки йшло читання):
  // у холодному захищати нічого, а реплей журналу на старті відкриває вікно
  // запису без write-through, тож відкинутий знімок лишив би історію відміток
  // порожньою на всю сесію.
  if (cache.refreshedAt !== null && routineLocalWritesMoved(localWrites)) {
    if (outcome) outcome.published = false;
    return cache;
  }
  completionsPublishedSeq = seq;
  completionsDiskLoaded = true;
  // eslint-disable-next-line no-restricted-syntax -- `refreshedAt` — це UTC-мітка «коли кеш прогріли», а не доменний день: вона порівнюється лише сама з собою (warm/cold гейт), тож київська межа доби до неї не застосовна
  cache = { completions, refreshedAt: new Date().toISOString() };
  return cache;
}

/** Reset cache — used by tests and when the flag is toggled off. */
export function clearSqliteCompletionsCache(): void {
  cache = { ...EMPTY_CACHE };
  completionsClearedThrough = completionsRefreshSeq;
  completionsPublishedSeq = completionsClearedThrough;
  completionsDiskLoaded = false;
  completionsColdWritten = false;
}

// -----------------------------------------------------------------------
// Stage 10: full-state SQLite read cache
// -----------------------------------------------------------------------

export interface SqliteRoutineStateCache {
  habits: Habit[];
  tags: Tag[];
  categories: Category[];
  prefs: RoutinePrefs;
  habitOrder: string[];
  completionNotes: Record<string, string>;
  /** Третій стан дня — `habitId → dateKey → HabitSkip` (Хвиля 4, канон §5). */
  skips: Record<string, Record<string, HabitSkip>>;
  /** Кроки лічильника — `habitId → dateKey → n` (міграція 170, Р-1 (а)). */
  counts: Record<string, Record<string, number>>;
  refreshedAt: string | null;
}

const EMPTY_STATE_CACHE: SqliteRoutineStateCache = {
  habits: [],
  tags: [],
  categories: [],
  prefs: {},
  habitOrder: [],
  completionNotes: {},
  skips: {},
  counts: {},
  refreshedAt: null,
};

let stateCache: SqliteRoutineStateCache = { ...EMPTY_STATE_CACHE };

/** Returns the current full-state cache (sync, zero-cost). */
export function getCachedSqliteRoutineState(): SqliteRoutineStateCache {
  return stateCache;
}

/**
 * Refresh the full-state cache from all Stage 10 SQLite tables.
 * Call after boot migration, after dual-write, and after sync pull.
 */
export async function refreshSqliteRoutineState(
  client: SqliteMigrationClient,
  userId: string,
  outcome?: RefreshOutcome,
): Promise<SqliteRoutineStateCache> {
  if (outcome) outcome.published = false;
  if (!isRoutineSqliteReadUser(userId)) return stateCache;
  const seq = ++stateRefreshSeq;
  const localWrites = markRoutineLocalWrites();
  const [habits, tags, categories, prefs, order, notes, skips, counts] =
    await Promise.all([
      readHabits(client, userId),
      readTags(client, userId),
      readCategories(client, userId),
      readPrefs(client, userId),
      readHabitOrder(client, userId),
      readCompletionNotes(client, userId),
      readHabitSkips(client, userId),
      readHabitCounts(client, userId),
    ]);
  // Перехід між акаунтами відкидає старий знімок до холодного злиття.
  if (seq <= stateClearedThrough || !isRoutineSqliteReadUser(userId))
    return stateCache;
  if (outcome) outcome.published = true;

  if ((stateColdWritten || !isColdPatchEmpty(coldPatch)) && !stateDiskLoaded) {
    return publishColdMergedState(seq, {
      habits,
      tags,
      categories,
      prefs,
      habitOrder: order,
      completionNotes: notes,
      skips,
      counts,
    });
  }
  if (seq <= statePublishedSeq) {
    if (outcome) outcome.published = false;
    return stateCache;
  }
  // Знімок, прочитаний доки локальний запис у польоті, причинно старший за
  // оптимістичний стан — публікувати його означає затерти щойно створене
  // нулем. Розбір і заміри — `./localWriteWindow.ts`. Лише для теплого кеша:
  // холодному (реплей журналу на старті, write-through-у не було) нічого
  // захищати, а відкинутий знімок лишив би звички порожніми.
  if (stateCache.refreshedAt !== null && routineLocalWritesMoved(localWrites)) {
    if (outcome) outcome.published = false;
    return stateCache;
  }
  statePublishedSeq = seq;
  stateDiskLoaded = true;
  stateCache = {
    habits,
    tags,
    categories,
    prefs,
    habitOrder: order,
    completionNotes: notes,
    skips,
    counts,
    // eslint-disable-next-line no-restricted-syntax -- `refreshedAt` — це UTC-мітка «коли кеш прогріли», а не доменний день: вона порівнюється лише сама з собою (warm/cold гейт), тож київська межа доби до неї не застосовна
    refreshedAt: new Date().toISOString(),
  };
  return stateCache;
}

function stateFieldsOf(
  cache: SqliteRoutineStateCache,
): Omit<SqliteRoutineStateCache, "refreshedAt"> {
  const { refreshedAt: _warmedAt, ...fields } = cache;
  return fields;
}

function notifyColdRebase(correction: ColdRebaseCorrection): void {
  if (!coldRebaseListener) return;
  try {
    coldRebaseListener(correction);
  } catch {
    /* корекція best-effort: збій не має ламати публікацію кеша */
  }
}

/**
 * Перше читання диска, коли кеш прогрітий write-through-ом поверх порожнього
 * стану АБО є патч, засіяний реплеєм журналу: публікуємо злиття, а не знімок.
 * Патч (порядок, prefs) накладається на ДИСК; його запис віддаємо слухачу вже
 * ПІСЛЯ публікації, одним звичайним журнальованим записом.
 */
function publishColdMergedState(
  seq: number,
  disk: Omit<SqliteRoutineStateCache, "refreshedAt">,
): SqliteRoutineStateCache {
  const patch = coldPatch;
  const merged = mergeColdWriteOverDisk(disk, stateFieldsOf(stateCache), patch);
  statePublishedSeq = Math.max(statePublishedSeq, seq);
  stateDiskLoaded = true;
  stateColdWritten = false;
  coldPatch = emptyColdPatch();
  // eslint-disable-next-line no-restricted-syntax -- UTC-мітка прогріву кешу, не доменний день
  stateCache = { ...merged, refreshedAt: new Date().toISOString() };
  if (!isColdPatchEmpty(patch)) {
    notifyColdRebase(buildColdRebaseCorrection(merged, disk));
  }
  return stateCache;
}

/**
 * Патч із журналу попереднього запуску (реплей). Диск ще не прочитано: патч
 * чекає читання і лягає ПІД живий (живий намір цієї сесії перекриває
 * журнальний за тим самим ключем). Диск уже прочитано: накладається на кеш
 * негайно, але БЕЗ ключів і id, які людина змінила після читання (N3).
 * Повертає `true`, коли кеш змінився.
 */
export function seedRoutineColdPatch(patch: ColdPatch): boolean {
  if (isColdPatchEmpty(patch)) return false;
  if (!stateDiskLoaded) {
    coldPatch = mergeColdPatch(patch, coldPatch);
    return false;
  }
  const effective = dropTouchedFromPatch(patch);
  if (isColdPatchEmpty(effective)) return false;
  const disk = stateFieldsOf(stateCache);
  const merged = {
    ...disk,
    habitOrder: applyColdPatchToOrder(disk.habitOrder, effective),
    prefs: applyColdPatchToPrefs(disk.prefs, effective),
  };
  statePublishedSeq = ++stateRefreshSeq;
  // eslint-disable-next-line no-restricted-syntax -- UTC-мітка прогріву кешу, не доменний день
  stateCache = { ...merged, refreshedAt: new Date().toISOString() };
  notifyColdRebase(buildColdRebaseCorrection(merged, disk));
  return true;
}

/**
 * Boot упав: диск прочитати не вдалося (ревʼю 2026-11-29, N1). Блоби НЕ
 * пишемо взагалі: холодний кеш містить лише те, що людина встигла зробити
 * поверх порожнього стану (порядок `["new"]`, дефолтні prefs), і запис із нього
 * затер би справжні рядки на диску й пішов би в outbox на інші пристрої. Стан
 * лишається «диск не прочитано», патч живе в памʼяті й журналі до наступного
 * ВДАЛОГО читання (`sqliteReadBoot` повторює його з backoff; інакше патч
 * накладе наступний старт). Повертає `true`, коли такий патч утримується.
 */
export function holdRoutineColdPatchAfterBootFailure(): boolean {
  return !stateDiskLoaded && (stateColdWritten || !isColdPatchEmpty(coldPatch));
}

/** Reset full-state cache — used by tests. */
export function clearSqliteRoutineStateCache(): void {
  stateCache = { ...EMPTY_STATE_CACHE };
  stateClearedThrough = stateRefreshSeq;
  statePublishedSeq = stateClearedThrough;
  stateDiskLoaded = false;
  stateColdWritten = false;
  coldPatch = emptyColdPatch();
  pendingExplicitPrefs = {};
  resetColdPatchTouched();
}

/**
 * Stage 8 PR #057r-tombstone — write-through cache update.
 *
 * Called by `saveRoutineState()` after firing the dual-write so
 * subsequent synchronous `loadRoutineState()` calls see the just-saved
 * fields without waiting for the async dual-write → SQLite round trip.
 * The next `refreshSqliteRoutineState(client, userId)` (boot, sync
 * pull, scheduled refresh) replaces these in-memory values with the
 * canonical SQLite read.
 */
export function setCachedSqliteRoutineState(
  state: Pick<
    SqliteRoutineStateCache,
    | "habits"
    | "tags"
    | "categories"
    | "prefs"
    | "habitOrder"
    | "completionNotes"
    | "skips"
  > &
    Partial<Pick<SqliteRoutineStateCache, "counts">>,
): void {
  // Write-through publishes too (DCRUD-007b): an older in-flight
  // refresh must not clobber this just-saved state when it lands.
  statePublishedSeq = ++stateRefreshSeq;
  if (!stateDiskLoaded) {
    stateColdWritten = true;
    // Намір, а не кінцевий стан: порівнюємо з тим, що було в кеші ДО запису.
    coldPatch = mergeColdPatch(coldPatch, diffColdPatch(stateCache, state));
  } else {
    // Що саме людина змінила після читання диска: патч із журналу цього не перекриє.
    noteTouchedAfterLoad(diffColdPatch(stateCache, state));
  }
  stateCache = {
    habits: state.habits,
    tags: state.tags,
    categories: state.categories,
    prefs: state.prefs,
    habitOrder: state.habitOrder,
    completionNotes: state.completionNotes,
    skips: state.skips,
    counts: state.counts ?? {},
    // eslint-disable-next-line no-restricted-syntax -- `refreshedAt` — це UTC-мітка «коли кеш прогріли», а не доменний день: вона порівнюється лише сама з собою (warm/cold гейт), тож київська межа доби до неї не застосовна
    refreshedAt: new Date().toISOString(),
  };
}

/**
 * Stage 8 PR #057r-tombstone — write-through cache update for the
 * legacy completions cache. Mirrors {@link setCachedSqliteRoutineState}
 * for the `getCachedSqliteCompletions()` slice.
 */
export function setCachedSqliteCompletions(
  completions: Record<string, string[]>,
): void {
  // Write-through publishes too (DCRUD-007b) — see setCachedSqliteRoutineState.
  completionsPublishedSeq = ++completionsRefreshSeq;
  if (!completionsDiskLoaded) completionsColdWritten = true;
  // eslint-disable-next-line no-restricted-syntax -- `refreshedAt` — це UTC-мітка «коли кеш прогріли», а не доменний день: вона порівнюється лише сама з собою (warm/cold гейт), тож київська межа доби до неї не застосовна
  cache = { completions, refreshedAt: new Date().toISOString() };
}

/**
 * Test helper: seed the full-state cache directly without running
 * migrations / SQLite queries. The provided fields override the empty
 * defaults and the cache is marked as refreshed (`refreshedAt`) so
 * `loadRoutineState()` overlays the values onto `defaultRoutineState()`.
 *
 * Stage 8 PR #057r-tombstone — the canonical load/persist surface
 * now reads from this cache instead of localStorage, so unit tests
 * seed state through this helper rather than the legacy
 * `localStorage.setItem(ROUTINE_STORAGE_KEY, …)` round-trip.
 */
export function __setRoutineSqliteStateCacheForTests(
  partial: Partial<SqliteRoutineStateCache>,
): void {
  // Сід імітує прочитаний диск: наступний refresh працює за звичайним шляхом.
  stateDiskLoaded = true;
  stateColdWritten = false;
  coldPatch = emptyColdPatch();
  resetColdPatchTouched();
  stateCache = {
    ...EMPTY_STATE_CACHE,
    // eslint-disable-next-line no-restricted-syntax -- див. коментар до `refreshedAt` вище: UTC-мітка прогріву кешу, не доменний день
    refreshedAt: new Date().toISOString(),
    ...partial,
  };
}

/**
 * Test helper: seed the legacy completions cache. Mirrors
 * `__setRoutineSqliteStateCacheForTests` for the
 * `getCachedSqliteCompletions()` slice that pre-Stage-10 callers
 * still read.
 */
export function __setRoutineSqliteCompletionsCacheForTests(
  partial: Partial<SqliteCompletionsCache>,
): void {
  completionsDiskLoaded = true;
  completionsColdWritten = false;
  cache = {
    ...EMPTY_CACHE,
    // eslint-disable-next-line no-restricted-syntax -- див. коментар до `refreshedAt` вище: UTC-мітка прогріву кешу, не доменний день
    refreshedAt: new Date().toISOString(),
    ...partial,
  };
}
