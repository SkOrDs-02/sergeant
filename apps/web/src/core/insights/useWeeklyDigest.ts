import { useCallback } from "react";
import {
  useIsFetching,
  useIsMutating,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { logger } from "@shared/lib";
import { coachApi, isApiError, weeklyDigestApi } from "@shared/api";
import type { WeeklyDigestReport } from "@shared/api";
import {
  METRICS_VERSION,
  STORAGE_KEYS,
  deviceMondayStart,
  getWeekKey as sharedGetWeekKey,
} from "@sergeant/shared";
import {
  safeListLSKeys,
  safeReadLS,
  safeWriteLS,
} from "@shared/lib/storage/storage";
import { loadDigest as sharedLoadDigest } from "@shared/lib/storage/weeklyDigestStorage";
import {
  buildCrossModuleSeries,
  correlationsFromPairs,
  notablePairsFromSeries,
} from "./digestCorrelations";
import { recordWeeklyChecks } from "./crossModuleLinkHistory";
import { coachKeys, digestKeys } from "@shared/lib/api/queryKeys";
import { formatApiError } from "@shared/lib/api/apiErrorFormat";
import { trackAdviceFailed } from "../observability/adviceTelemetry";
import {
  finykExpenseCategoryLabel,
  finykRefundCategoryLabel,
} from "./finykCategoryLabel";
import { readFinykStatsContext } from "@finyk/lib/lsStats";
import { getCachedFinykSqliteState } from "@finyk/lib/sqliteReader";
import { loadRoutineState } from "@routine/lib/routineStorage";
import { getCachedFizrukSqliteState } from "@fizruk/lib/sqliteReader";
import {
  loadNutritionGoalPeriods,
  loadNutritionLog,
} from "@nutrition/lib/nutritionStorage";
import { calcFinykPeriodAggregate } from "@sergeant/finyk-domain";
import { weekWindowByMondayKey } from "@sergeant/finyk-domain/domain/weekSlices";
import { calcRoutinePeriodCompletion } from "@sergeant/routine-domain/period-completion";
import {
  addDays,
  dateKeyFromDate,
  roundedCompletionCounts,
} from "@sergeant/routine-domain";
import {
  averageKcalGoalForDays,
  calcNutritionPeriodAverages,
} from "@sergeant/nutrition-domain";
import {
  itemTonnageKg,
  overallRecoveryLabel,
  workoutTonnageKg,
} from "@sergeant/fizruk-domain";
import { formatDayRangeUk } from "@shared/lib/time/dayKeyLabel";
import type { MonthlyPlan } from "@finyk/hooks/useStorage.types";
import { failedCopy } from "@shared/i18n/failedCopy";

const DIGEST_PREFIX = STORAGE_KEYS.WEEKLY_DIGEST_PREFIX;

// Device-local day key (ADR-0078) — делегат до канонічного `dateKeyFromDate`
// з `@sergeant/routine-domain` замість колишньої інлайн-копії.
const localDateKey = (d: Date = new Date()): string => dateKeyFromDate(d);

/**
 * Межі `weekKey` (device-local Monday-ключ від `getWeekKey`) — через
 * канонічний `deviceMondayStart`, а не наївний `new Date(`${weekKey}T00:00:00`)`.
 * `weekKey` уже позначає понеділок, тож виклик ідемпотентний; важливо саме
 * те, що межі рахує ТА САМА функція, що й сам ключ (audit
 * unification-modules §1.2), а не окремий рядковий парсер.
 */
function weekKeyToDeviceMondayMs(weekKey: string): number {
  const [y, m, d] = weekKey.split("-").map(Number);
  return deviceMondayStart(new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1));
}

// `getWeekKey` lives in `@sergeant/shared` now (DOM-free, reused by
// mobile); re-exported here so existing call-sites keep their import
// path. `localDateKey` above is still used by the per-day loops
// further down in this file.
export const getWeekKey = sharedGetWeekKey;

export function getWeekRange(d = new Date()): string {
  const monday = new Date(deviceMondayStart(d));
  const sunday = addDays(monday, 6);
  return formatDayRangeUk(localDateKey(monday), localDateKey(sunday), {
    relative: false,
  });
}

export interface WeeklyDigest {
  generatedAt: string;
  weekKey: string;
  weekRange: string;
  [key: string]: unknown;
}

export function loadDigest(weekKey: string): WeeklyDigest | null {
  // Thin adapter: shared helper owns parsing / error-swallowing, web
  // pins the `localStorage`-backed reader via `weeklyDigestStorage`.
  return sharedLoadDigest(weekKey) as WeeklyDigest | null;
}

interface DigestHistoryEntry {
  weekKey: string;
  weekRange: string;
}

function listDigestHistory(): DigestHistoryEntry[] {
  const results: DigestHistoryEntry[] = [];
  for (const key of safeListLSKeys()) {
    if (!key.startsWith(DIGEST_PREFIX)) continue;
    const wk = key.slice(DIGEST_PREFIX.length);
    if (/^\d{4}-\d{2}-\d{2}$/.test(wk)) {
      results.push({
        weekKey: wk,
        weekRange: getWeekRange(new Date(wk + "T12:00:00")),
      });
    }
  }
  return results.sort((a, b) => b.weekKey.localeCompare(a.weekKey));
}

function saveDigest(weekKey: string, data: unknown): void {
  safeWriteLS(`${DIGEST_PREFIX}${weekKey}`, data);
}

export interface FinykAggregate {
  totalSpent: number;
  totalIncome: number;
  txCount: number;
  topCategories: { name: string; amount: number }[];
  monthlyBudget: number | null;
}

export function aggregateFinyk(weekKey: string): FinykAggregate {
  const {
    txs,
    excludedTxIds,
    txSplits,
    txCategories,
    customCategories,
    refundCredits,
  } = readFinykStatsContext();

  // Тиждень дайджесту названо ключем-понеділком ПРИСТРОЮ (він спільний зі
  // звичками, їжею й тренуваннями, які пишуться за годинником телефона,
  // ADR-0078), а гроші до цих семи дат відносить КИЇВСЬКИЙ день транзакції:
  // пн–нд за Києвом, вікно `[пн 00:00, наступний пн 00:00)` (рішення власника
  // 2026-10-01, `METRICS_VERSION` 17). Для київського пристрою це те саме
  // вікно, що було; поза Києвом біля опівночі транзакція лягає в той самий
  // тиждень, що й у Звітах і Аналітиці Фініка, а не в сусідній.
  const { startMs: monday, endMs: sunday } = weekWindowByMondayKey(weekKey);

  // AI-NOTE: Раніше aggregateFinyk парсив `finyk_tx_cache`/`finyk_hidden_txs`/
  // `finyk_tx_cats` напряму і виключав лише hidden + internal_transfer. Тепер
  // делегуємо у `@sergeant/finyk-domain` (calcFinykPeriodAggregate) і
  // використовуємо канонічний excluded-set Фініка (hidden + transfers + recv +
  // finyk_excluded_stat_txs) — той самий, що Overview/Reports. byCategory
  // ключуємо за label-ом категорії, щоб мерджити різні id-шники, що
  // мапляться в одну UI-категорію.
  const aggregate = calcFinykPeriodAggregate(txs, {
    start: monday,
    end: sunday,
    excludedTxIds,
    txSplits,
    // Резолв підпису — спільний із коучем (`finykExpenseCategoryLabel`):
    // оверрайд → категорія ручного запису → MCC / ключові слова → «Інше».
    categoryKey: (tx) =>
      finykExpenseCategoryLabel(tx, txCategories, customCategories),
    // Підтверджені повернення тижня зменшують свою категорію (2026-11-29).
    refundCredits,
    refundCategoryKey: (id) => finykRefundCategoryLabel(id, customCategories),
  });

  const topCategories = Object.entries(aggregate.byCategory)
    .sort(([, a], [, b]) => b - a)
    .slice(0, 5)
    .map(([name, amount]) => ({ name, amount }));

  // PR #072 (storage-roadmap Stage 13) — read SQLite `finyk_prefs.monthly_plan_json`
  // (canonical, written by `useFinykDualWriteSync`) with a one-step LS fallback
  // for boot-cycles when the SQLite cache is still cold. The previous
  // `safeReadLS("finyk_storage_v2", ...)` blob was never written to after
  // PR #035–#039 (Stage 4 per-key split), so `monthlyBudget` was always
  // `null` on fresh installs and `Insights.budgetRemaining` silently
  // degraded.
  const sqliteMonthlyPlan = getCachedFinykSqliteState().monthlyPlan;
  const lsMonthlyPlan = safeReadLS<MonthlyPlan | null>(
    // eslint-disable-next-line sergeant-design/no-raw-storage-key -- aggregator runs outside React (digest + compare_weeks chat tool); finyk useStorage hooks are unavailable and STORAGE_KEYS.FINYK_* is itself banned for direct access (no-restricted-syntax, PR #039). Mirror of queryFinykActions.ts.
    "finyk_monthly_plan",
    null,
  );
  const monthlyPlan = sqliteMonthlyPlan ?? lsMonthlyPlan;
  // `MonthlyPlan.expense` is `string | number` (the dual-write extractor
  // accepts both shapes) — coerce to number for the digest payload, and
  // collapse blank strings + NaN to `null`.
  const expenseRaw = monthlyPlan?.expense;
  const expenseNum =
    expenseRaw === undefined || expenseRaw === ""
      ? Number.NaN
      : Number(expenseRaw);
  const monthlyBudget = Number.isFinite(expenseNum) ? expenseNum : null;

  return {
    totalSpent: aggregate.totalSpent,
    totalIncome: aggregate.totalIncome,
    txCount: aggregate.txCount,
    topCategories,
    monthlyBudget,
  };
}

export interface FizrukAggregate {
  workoutsCount: number;
  totalVolume: number;
  recoveryLabel: string;
  topExercises: { name: string; totalVolume: number }[];
}

export function aggregateFizruk(weekKey: string): FizrukAggregate | null {
  // Canonical workouts — SQLite warm cache (`fizruk_workouts_v1` tombstoned).
  // Cold cache (`refreshedAt === null`) = no data. Domain `WorkoutItem` carries
  // `nameUk` + `sets[].weightKg` (legacy LS used `exercises[].name` /
  // `sets[].weight`).
  const fizruk = getCachedFizrukSqliteState();
  if (fizruk.refreshedAt === null) return null;
  const workouts = fizruk.workouts;
  if (workouts.length === 0) return null;

  const monday = new Date(weekKeyToDeviceMondayMs(weekKey));
  const sunday = new Date(monday);
  // eslint-disable-next-line sergeant-design/prefer-kyiv-time -- ADR-0078: workouts are the personal day, device-local by design; monday itself already came from the canonical deviceMondayStart above.
  sunday.setDate(monday.getDate() + 7);

  const weekWorkouts = workouts.filter((w) => {
    if (!w.endedAt) return false;
    const d = new Date(w.startedAt);
    return d >= monday && d < sunday;
  });

  const totalVolume = weekWorkouts.reduce(
    (sum, w) => sum + workoutTonnageKg(w),
    0,
  );
  const exerciseVolumes: Record<string, number> = {};

  for (const w of weekWorkouts) {
    for (const item of w.items) {
      // Гейт саме по ТИПУ, не по нулю: силова вправа без підходів має
      // лишити запис із нулем, як було до зведення на канон. `vol === 0`
      // тут виглядав рівнозначним, але мовчки викидав такий запис із
      // `exerciseVolumes`, а отже й із топ-3 дайджесту.
      if (item.type !== "strength") continue;
      const vol = itemTonnageKg(item);
      if (item.nameUk) {
        exerciseVolumes[item.nameUk] =
          (exerciseVolumes[item.nameUk] ?? 0) + vol;
      }
    }
  }

  const topExercises = Object.entries(exerciseVolumes)
    .sort(([, a], [, b]) => b - a)
    .slice(0, 3)
    .map(([name, vol]) => ({ name, totalVolume: Math.round(vol) }));

  // UNIFY 2.19: підпис з канонічної помʼязової моделі Фізрука, а не
  // власних порогів 20/44 год (рішення власника 2026-11-22).
  const recoveryLabel = overallRecoveryLabel(
    workouts,
    // Підписи мʼязів підпису не потрібні, а каталог важкий для хаба:
    // id мʼязів модель бере з самих тренувань.
    {},
    Date.now(),
    fizruk.dailyLog.map((e) => ({ ...e })),
  );

  return {
    workoutsCount: weekWorkouts.length,
    totalVolume: Math.round(totalVolume),
    recoveryLabel,
    topExercises,
  };
}

export interface NutritionAggregate {
  avgKcal: number;
  avgProtein: number;
  avgFat: number;
  avgCarbs: number;
  targetKcal: number;
  daysLogged: number;
  /**
   * Скільки днів у періоді всього (для тижня — 7).
   *
   * AI-CONTEXT: знаменник coverage. Середні свідомо рахуються лише по
   * залогованих днях (канон nutrition §5.2 — «неповний день це неповні
   * дані, а не дефіцит»), але без цього числа поруч «середнє 1950, 95%
   * цілі» за ДВА залоговані дні читається як чудовий тиждень. Аудит
   * nutrition § E-4 називає це success theater: інструмент ховає власний
   * провал від єдиної людини, яка його оцінює.
   */
  daysInPeriod: number;
  /**
   * Канон nutrition §5.2: дефіцит/профіцит оцінюється лише за повні дні.
   * `avgKcalCompleteDays` — `null`, коли повних днів нема.
   */
  completeDays: number;
  incompleteDays: number;
  avgKcalCompleteDays: number | null;
  /** Дні з ≥ 1 прийомом — для підписів «записано N днів». */
  daysWithMeals: number;
  /** Лише для показу записів без додатного підсумку у сторіз. */
  explicitZero?: boolean;
}

export function aggregateNutrition(
  weekKey: string,
  options?: { includeUncountedMeals: boolean },
): NutritionAggregate | null {
  // Canonical log + append-only goal history from the SQLite warm cache.
  const log = loadNutritionLog();
  const goalPeriods = loadNutritionGoalPeriods();

  const monday = new Date(`${weekKey}T00:00:00`);
  const weekDays: string[] = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(monday);
    // eslint-disable-next-line sergeant-design/prefer-kyiv-time -- pre-existing kyiv-time burndown (Theme 1), out of scope for this routine-source fix
    d.setDate(monday.getDate() + i);
    weekDays.push(localDateKey(d));
  }
  const targetKcal = averageKcalGoalForDays(goalPeriods, weekDays) ?? 0;

  // AI-CONTEXT: W1-CANON-AGG стадія 4 — числа не рухаються (дайджест уже
  // рахував за канонічною семантикою «дні з ≥1 прийомом»), рухається лише
  // джерело коду: inline-копія замінена викликом канону. Збіг, який тримався
  // на дисципліні, тепер тримається на спільній функції.
  const period = calcNutritionPeriodAverages(log, weekDays);

  // Для слайдів і нового звіту зберігаємо різницю
  // між відсутністю їжі в журналі, невідомою калорійністю й явним нулем.
  if (
    period.daysLogged === 0 &&
    (!options?.includeUncountedMeals || !period.daysWithMeals)
  )
    return null;

  return {
    ...(period.daysLogged === 0
      ? {
          explicitZero: weekDays.every((day) =>
            (log[day]?.meals ?? []).every((m) => m.macros.kcal === 0),
          ),
        }
      : {}),
    avgKcal: period.avgKcal,
    avgProtein: period.avgProtein,
    avgFat: period.avgFat,
    avgCarbs: period.avgCarbs,
    targetKcal,
    daysLogged: period.daysLogged,
    daysInPeriod: period.daysInPeriod,
    completeDays: period.completeDays,
    incompleteDays: period.incompleteDays,
    avgKcalCompleteDays: period.avgKcalCompleteDays,
    daysWithMeals: period.daysWithMeals,
  };
}

export interface HabitStat {
  name: string;
  done: number;
  total: number;
  completionRate: number;
}

export interface RoutineAggregate {
  habitCount: number;
  overallRate: number;
  habits: HabitStat[];
}

export function aggregateRoutine(weekKey: string): RoutineAggregate | null {
  // Stage 8 PR #057r-tombstone retired the legacy `hub_routine_v1` LS key — it
  // used to be deleted on boot after a one-time SQLite import
  // (`residualImport.ts`, removed 2026-08 once no pre-beta testers were left
  // with pre-SQLite LS data to migrate) and `saveRoutineState()` no longer
  // writes it. Reading that key here returned `null` in production, so the
  // weekly digest (and the `compare_weeks` chat tool, which calls this)
  // reported zero habits even for users who had them. Read
  // `loadRoutineState()` — the canonical SQLite-backed source the Routine UI
  // and `queryRoutineActions` use — so digest and module UI agree.
  const state = loadRoutineState();

  const habits = state.habits.filter((h) => !h.archived);
  if (!habits.length) return null;

  const completions = state.completions;
  const monday = new Date(`${weekKey}T00:00:00`);

  const weekDays: string[] = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(monday);
    // eslint-disable-next-line sergeant-design/prefer-kyiv-time -- pre-existing kyiv-time burndown (Theme 1), out of scope for this routine-source fix
    d.setDate(monday.getDate() + i);
    weekDays.push(localDateKey(d));
  }

  // AI-CONTEXT: W1-CANON-AGG стадія 4 — знаменник більше не «7 днів на
  // звичку». Локальний підрахунок замінено делегуванням у канонічну
  // `calcRoutinePeriodCompletion`, тож дайджест, Hub-Reports і модуль Звички
  // читають один і той самий код. `total` у `HabitStat` тепер означає
  // «скільки днів звичка була запланована», а не «7».
  //
  // `pausedFrom` — заморозка минулого (ADR-0079 §2). Для дайджеста це
  // критичніше, ніж будь-де: він рахує ЗАКРИТІ тижні, тож без параметра
  // пауза, поставлена сьогодні, переписувала б підсумки за минулі тижні —
  // рівно те, що ADR називає «цифри за минуле перераховуються поточною
  // конфігурацією».
  // Host-local, як і `weekDays` вище; київська межа доби — окремий борг
  // реєстру метрик (стадія 5г).
  const period = calcRoutinePeriodCompletion(habits, completions, weekDays, {
    pausedFrom: localDateKey(new Date()),
    // «Не зміг» з причиною виходить зі знаменника (канон routine.md §5,
    // рішення власника 2026-11-18, METRICS_VERSION 20; П-18 (А)).
    skips: state.skips ?? {},
    // Звітний тиждень міряється цілком, станом на знімок: гнучка звичка з
    // 2 відмітками з 3 дає 67%, а не «тиждень ще не рахується» (0%).
    weekInProgress: "as-closed",
  });

  // Форма payload незмінна (Hard Rule #3): на сервер їдуть ЦІЛІ done/total
  // (гнучкі звички дають дробові значення, METRICS_VERSION 27), а
  // `completionRate` — із точних значень.
  const habitStats: HabitStat[] = period.perHabit.map((h) => {
    const counts = roundedCompletionCounts(h.done, h.scheduled);
    return {
      name: h.name,
      done: counts.completed,
      total: counts.scheduled,
      completionRate: h.completionRate,
    };
  });

  return {
    habitCount: habits.length,
    overallRate: period.pct,
    habits: habitStats,
  };
}

/**
 * Змінні мутації генерації. `ifAbsent` шле лише автогенерація (С-3 (а),
 * 2026-11-18): якщо звіт тижня вже згенерував інший пристрій, сервер віддає
 * збережений без виклику моделі. Ручне «Оновити звіт» поля не шле і
 * генерує заново.
 */
interface GenerateVars {
  weekKey: string;
  ifAbsent?: boolean;
}

async function generateWeeklyDigest({
  weekKey,
  ifAbsent,
}: GenerateVars): Promise<{
  report: WeeklyDigestReport;
  generatedAt: string;
  weekKey: string;
  weekRange: string;
}> {
  const currentWeekRange = getWeekRange(new Date(weekKey + "T12:00:00"));
  const finyk = aggregateFinyk(weekKey);
  const fizruk = aggregateFizruk(weekKey);
  const meals = aggregateNutrition(weekKey, { includeUncountedMeals: true });
  // Ознака явного нуля потрібна лише слайду, у запиті її немає.
  const nutrition = meals ? { ...meals } : null;
  if (nutrition) delete nutrition.explicitZero;
  const routine = aggregateRoutine(weekKey);

  // Не огортаємо `ApiError` у plain `Error` — це ламало retry-логіку
  // React Query (`isRetriableError` читає `.status`) і приховувало `kind`
  // від UI-селекторів. Консьюмери тепер читають `.serverMessage` через
  // `isApiError(query.error)`.
  const json = await weeklyDigestApi.generate({
    weekRange: currentWeekRange,
    // Канонічний ключ тижня для ai_memories.source_ref (сервер падає назад
    // на weekRange лише для старих бандлів без цього поля).
    weekKey,
    // AI-CONTEXT: провенанс методики (ADR-0079 §3-§4). Числа вище пораховані
    // агрегаторами цього бандла, тож дайджест штампується версією, чинною на
    // момент підрахунку. Без цього штампу коуч, який тримає 8 тижнів,
    // прочитає майбутній стрибок визначення як зміну поведінки користувача.
    metricsVersion: METRICS_VERSION,
    ...(ifAbsent ? { ifAbsent: true } : {}),
    finyk,
    fizruk,
    nutrition,
    routine,
  });

  // `WeeklyDigestResponse` is a `{ report, generatedAt } | { error }` union;
  // the HTTP client throws an `ApiError` on non-2xx, so by the time we reach
  // this branch the response is the success variant. Narrow via `'report' in`.
  if (!("report" in json)) {
    throw new Error(json.error);
  }

  return {
    report: json.report,
    generatedAt: json.generatedAt,
    weekKey,
    weekRange: currentWeekRange,
  };
}

const weeklyDigestQueryKey = (weekKey: string) => digestKeys.byWeek(weekKey);
const weeklyDigestHistoryQueryKey = digestKeys.history;

/**
 * Єдиний шлях, яким звіт тижня потрапляє на пристрій: сховище, кеш запиту
 * тижня й історія (з неї `WeeklyDigestCard` обирає тиждень). Ним кладе і
 * генерація, і серверна копія з іншого пристрою (`digestServerCopy.ts`,
 * С-3 (а)), тож картка не розрізняє, звідки прийшов звіт.
 */
export function persistDigest(
  queryClient: QueryClient,
  digest: WeeklyDigest,
): void {
  saveDigest(digest.weekKey, digest);
  queryClient.setQueryData(weeklyDigestQueryKey(digest.weekKey), digest);
  queryClient.invalidateQueries({ queryKey: weeklyDigestHistoryQueryKey });
}

/** Результат автогенерації — щоб автохук знав, чи ставити маркер спроби. */
export type AutoGenerateOutcome = "ok" | "insufficient" | "failed" | "skipped";

/**
 * Поріг публікації для тижневого дайджесту (Хвиля 4, hub-coach § G2 / §6.2)
 * повернув сервер саме цим кодом — `apps/server/src/modules/digest/weekly-digest.ts`
 * → `countDigestSignalModules`. Розрізняємо цю відповідь від справжніх
 * помилок (мережа, 5xx, парсинг Anthropic), щоб UI показав чесне «замало
 * даних», а не порожню картку чи generic error-банер (обидва варіанти
 * канон § G2 явно забороняє для цього шляху).
 */
function isInsufficientDataError(err: unknown): boolean {
  if (!isApiError(err)) return false;
  const code = (err.body as { code?: unknown } | undefined)?.code;
  return code === "INSUFFICIENT_DATA";
}

/**
 * Чи звіт за `weekKey` зараз збирається: генерація цього тижня в польоті
 * (ключ мутації `digestKeys.generate`) або автохук читає серверну копію
 * (`coachKeys.memory`, `digestServerCopy.ts`). Джерело правди — сам React
 * Query, окремого прапорця немає (С-3 (а), рішення власника 2026-11-18).
 */
export function useAutoDigestPending(weekKey: string): boolean {
  const generating = useIsMutating({
    mutationKey: digestKeys.generate(weekKey),
  });
  const readingServerCopy = useIsFetching({ queryKey: coachKeys.memory });
  return generating + readingServerCopy > 0;
}

export function useDigestHistory() {
  return useQuery({
    queryKey: weeklyDigestHistoryQueryKey,
    queryFn: listDigestHistory,
    staleTime: Infinity,
    gcTime: Infinity,
  });
}

export function useWeeklyDigest(selectedWeekKey?: string) {
  const queryClient = useQueryClient();
  const currentWeekKey = getWeekKey();
  const weekKey = selectedWeekKey || currentWeekKey;
  const weekRange = getWeekRange(new Date(weekKey + "T12:00:00"));
  const isCurrentWeek = weekKey === currentWeekKey;
  // Минулий (щойно завершений) тиждень теж генерується: понеділковий
  // авто-звіт підбиває САМЕ його, а ручна кнопка дає перегенерувати
  // неповний недільний знімок повними даними. Старіші тижні лишаються
  // read-only: їхні локальні дані вже могли поїхати, і звіт брехав би.
  const previousWeekKey = getWeekKey(
    new Date(new Date(currentWeekKey + "T12:00:00").getTime() - 7 * 86_400_000),
  );
  const isPreviousWeek = weekKey === previousWeekKey;
  const canGenerate = isCurrentWeek || isPreviousWeek;

  const query = useQuery({
    queryKey: weeklyDigestQueryKey(weekKey),
    queryFn: () => loadDigest(weekKey) ?? null,
    staleTime: Infinity,
    gcTime: Infinity,
    initialData: () => loadDigest(weekKey) ?? undefined,
    initialDataUpdatedAt: () => {
      const existing = loadDigest(weekKey);
      return existing ? Date.now() : undefined;
    },
  });

  const mutation = useMutation({
    mutationKey: digestKeys.generate(weekKey),
    mutationFn: generateWeeklyDigest,
    onSuccess: ({ report, generatedAt, weekKey: wk, weekRange: wr }) => {
      const newDigest = {
        ...report,
        generatedAt,
        weekKey: wk,
        weekRange: wr,
      };
      persistDigest(queryClient, newDigest);
      queryClient.invalidateQueries({ queryKey: coachKeys.all });

      try {
        // Кореляції рахуються кодом (не LLM) з локальних даних усіх модулів —
        // коуч отримує «помічені звʼязки» без окремого виклику моделі (WP3).
        const series = buildCrossModuleSeries();
        const pairs = notablePairsFromSeries(series);
        // Генерація звіту - теж тижнева перевірка пар. Без цього рядка
        // серію накопичував би лише візит на `/insights`, і той, кому звіт
        // приходить автоматом по понеділках, ніколи не дійшов би до
        // другого ступеня (`crossModuleLinkHistory.ts`).
        recordWeeklyChecks(pairs, series);
        const correlations = correlationsFromPairs(pairs);
        coachApi
          .postMemory({
            weeklyDigest: {
              weekKey: wk,
              weekRange: wr,
              generatedAt,
              ...report,
              correlations,
            },
          })
          .catch((err: unknown) => {
            // non-fatal, але без логу не було видно серверних збоїв у
            // персоналізованому coach-контексті — digest генерувався, а
            // памʼять мовчки не оновлювалася.
            logger.warn("[weeklyDigest] coachApi.postMemory failed", err);
          });
      } catch {
        /* non-fatal */
      }
    },
    // Провал генерації інакше зникає безслідно: `generate` нижче ковтає
    // помилку в `catch { return null }`, і зовні це не відрізнити від
    // «звіту ще немає». Емітимо тут, а не в тому catch, щоб не рахувати
    // двічі — mutateAsync прокидає ту саму помилку далі.
    onError: (err: unknown) => {
      trackAdviceFailed({
        source: "weekly_digest",
        kind: isApiError(err) ? err.kind : "unknown",
        status: isApiError(err) && err.kind === "http" ? err.status : null,
      });
    },
  });

  const { mutateAsync } = mutation;

  const generate = useCallback(async () => {
    if (!canGenerate) return null;
    try {
      const result = await mutateAsync({ weekKey });
      return {
        ...result.report,
        generatedAt: result.generatedAt,
        weekKey: result.weekKey,
        weekRange: result.weekRange,
      };
    } catch {
      return null;
    }
  }, [weekKey, canGenerate, mutateAsync]);

  // Для автогенерації (С-3 (а)): той самий виклик, але з видом результату,
  // бо `generate` ковтає помилку, а маркер спроби ставиться лише на
  // `INSUFFICIENT_DATA`, не на збій мережі.
  const autoGenerate = useCallback(async (): Promise<AutoGenerateOutcome> => {
    if (!canGenerate) return "skipped";
    try {
      await mutateAsync({ weekKey, ifAbsent: true });
      return "ok";
    } catch (err) {
      return isInsufficientDataError(err) ? "insufficient" : "failed";
    }
  }, [weekKey, canGenerate, mutateAsync]);

  const insufficientData = isInsufficientDataError(mutation.error);

  return {
    digest: query.data ?? null,
    loading: mutation.isPending,
    // `insufficientData` — окрема, чесна відповідь («замало даних»), не
    // помилка: суперечило б §6.2, якби вона рендерилась як generic
    // error-банер разом із мережевими/5xx збоями.
    error:
      mutation.error && !insufficientData
        ? formatApiError(mutation.error, {
            fallback: failedCopy("скласти звіт"),
          })
        : null,
    insufficientData,
    weekKey,
    weekRange,
    generate,
    autoGenerate,
    isCurrentWeek,
    canGenerate,
  };
}
