/**
 * Hub nutrition quick-stats snapshot — the figures the Hub bento card
 * shows for the nutrition module (`todayCal` / `calGoal`).
 *
 * Reuses `getDayMacros` (the same day-total the NutritionDashboard shows)
 * so the card can never drift from the module, and reads the daily kcal
 * target straight from prefs. The day boundary lives in the caller —
 * `dayKey` is passed in as a `YYYY-MM-DD` key (device-local, ADR-0078),
 * matching `getDayMacros`.
 */

import { getDayMacros, getDaySummary } from "./nutritionLog.js";
import type { NutritionLogLike, NutritionPrefs } from "./nutritionTypes.js";

export interface NutritionQuickStats {
  /** Total kcal logged for `dayKey`, rounded. */
  todayCal: number;
  /** Daily kcal target, or `0` when the user has not set one. */
  calGoal: number;
}

export function computeNutritionQuickStats(
  log: NutritionLogLike,
  prefs: Pick<NutritionPrefs, "dailyTargetKcal"> | null | undefined,
  dayKey: string,
): NutritionQuickStats {
  return {
    todayCal: Math.round(getDayMacros(log, dayKey).kcal),
    calGoal: prefs?.dailyTargetKcal ?? 0,
  };
}

export interface NutritionPeriodAverages {
  /** Середні за день значення; знаменник — `daysLogged`. */
  avgKcal: number;
  avgProtein: number;
  avgFat: number;
  avgCarbs: number;
  /** Сумарні значення за період (без округлення знаменника). */
  totalKcal: number;
  /** Кількість днів періоду з ккал > 0 (те саме правило, що в `weekKcalChart`). */
  daysLogged: number;
  /**
   * Дні з ≥1 прийомом, навіть якщо ккал = 0 (стара семантика `daysLogged`,
   * для підписів «записано N днів»). Знаменник середніх — `daysLogged`.
   */
  daysWithMeals: number;
  /** Скільки днів узагалі було в періоді (довжина `dayKeys`). */
  daysInPeriod: number;
  /** Дні з ккал > 0 і ≥ `MIN_MEAL_TYPES_FOR_COMPLETE_DAY` типів прийомів. */
  completeDays: number;
  /**
   * Залоговані дні з меншою кількістю типів прийомів (канон §5.2: неповний
   * день позначається і НЕ подається як «недоїв»).
   */
  incompleteDays: number;
  /**
   * Середні ккал лише по повних днях; `null`, коли повних днів немає.
   * Споживачам, що судять про дефіцит/профіцит, читати ЦЕ поле, не `avgKcal`.
   */
  avgKcalCompleteDays: number | null;
}

/**
 * Повний день за каноном §5.2: щонайменше 3 типи прийомів із 4.
 *
 * AI-CONTEXT: це НЕ те саме, що `isDayFullyLogged` в `adaptiveTdee.ts`
 * (частка від власної цілі людини). Тут питання «чи можна показувати день
 * як повний у звітах і судити по ньому дефіцит» — це канонічне правило
 * про склад дня. Там питання «чи достатньо калорій у дні, щоб не занизити
 * виміряний TDEE»: лічильник прийомів промахується в обидва боки (три
 * перекуси по 100 ккал; OMAD на двох прийомах). Два різні питання, два
 * правила; зводити їх в одне не можна, не зламавши одне з двох.
 */
export const MIN_MEAL_TYPES_FOR_COMPLETE_DAY = 3;

/** Чи день журналу повний за правилом вище (і взагалі має калорії). */
export function isCompleteMealDay(
  log: NutritionLogLike,
  dayKey: string,
): boolean {
  const { kcal, loggedMealTypesCount } = getDaySummary(log, dayKey);
  return kcal > 0 && loggedMealTypesCount >= MIN_MEAL_TYPES_FOR_COMPLETE_DAY;
}

/**
 * Частка від власного звичайного дня, нижче якої день іде лише в першу з
 * трьох перевірок порівняння. День від цього не стає «неповним»: поріг
 * перевіряє, чи висновок не тримається на найменших записах (nutrition §5.2).
 */
export const LOW_RECORD_SHARE = 0.6;

/**
 * Три вибірки днів для порівнянь калорій і білка. Повноту журналу Sergeant
 * не знає, тож висновок має збігтися в усіх, яким вистачає днів.
 */
export interface FoodDaySamples {
  /** Усі дні, де записано калорії. */
  logged: ReadonlySet<string>;
  /** Без днів, де записано набагато менше, ніж зазвичай у цієї людини. */
  withoutLow: ReadonlySet<string>;
  /** Лише дні з трьома типами прийомів. */
  complete: ReadonlySet<string>;
}

/**
 * AI-CONTEXT: рівень «зазвичай» це верхній квартиль самих записів, а не ціль.
 * Частка від цілі давала хибні числа тим, хто на дієті, справді мало їсть або
 * має помилкову ціль (рішення власника 2026-12-26).
 */
export function foodDaySamples(
  log: NutritionLogLike,
  dayKeys: readonly string[],
): FoodDaySamples {
  const kcalByDay = new Map<string, number>();
  for (const day of dayKeys) {
    const { kcal } = getDayMacros(log, day);
    if (kcal > 0) kcalByDay.set(day, kcal);
  }
  const sorted = [...kcalByDay.values()].sort((a, b) => a - b);
  const usual = sorted[Math.floor(sorted.length * 0.75)] ?? 0;
  const logged = [...kcalByDay.keys()];
  return {
    logged: new Set(logged),
    withoutLow: new Set(
      logged.filter(
        (day) => (kcalByDay.get(day) ?? 0) >= usual * LOW_RECORD_SHARE,
      ),
    ),
    complete: new Set(logged.filter((day) => isCompleteMealDay(log, day))),
  };
}

/**
 * Канонічні середні КБЖВ за період.
 *
 * AI-CONTEXT: знаменник — **дні з ккал > 0**, а не всі дні періоду і
 * не «дні, для яких існує ключ у лозі». Це ратифікована семантика канону
 * (`docs/product/modules/nutrition.md` §5.2 «Неповний день позначається»:
 * пропущений день — це неповні дані, а не нульове споживання, тож він не
 * тягне статистику в дефіцит). Тижневий дайджест
 * (`apps/web/src/core/insights/useWeeklyDigest.ts` → `aggregateNutrition`)
 * уже так рахує; Hub-Reports (`hubReports.aggregation.ts` → `aggregateKcal`)
 * бере знаменником `Object.keys(daily).length`, тобто день із наявним, але
 * порожнім записом занижує середнє.
 *
 * W1-CANON-AGG стадія 1 — additive: функція нікого не перемикає, переведення
 * Hub-Reports на цю семантику — стадія 4. Реєстр розбіжностей:
 * `docs/engineering/architecture/metric-registry.md`.
 *
 * Межі доби задає викликач (`dayKeys` у форматі `YYYY-MM-DD`; для журналу
 * харчування це день ПРИСТРОЮ, ADR-0078) — функція DOM-free і без власного
 * годинника.
 */
export function calcNutritionPeriodAverages(
  log: NutritionLogLike,
  dayKeys: readonly string[],
): NutritionPeriodAverages {
  const keys = Array.isArray(dayKeys) ? dayKeys : [];
  let totalKcal = 0;
  let totalProtein = 0;
  let totalFat = 0;
  let totalCarbs = 0;
  let daysLogged = 0;
  let daysWithMeals = 0;
  let completeDays = 0;
  let completeKcal = 0;

  for (const dk of keys) {
    const dayMeals = log?.[dk]?.meals;
    if (Array.isArray(dayMeals) && dayMeals.length > 0) daysWithMeals += 1;
    const macros = getDayMacros(log, dk);
    // Один критерій «залогованого» дня з weekKcalChart: ккал > 0. День із
    // «кавою» без макросів (0 ккал) не тягне середнє вдвічі вниз.
    if (!(macros.kcal > 0)) continue;
    daysLogged += 1;
    if (isCompleteMealDay(log, dk)) {
      completeDays += 1;
      completeKcal += macros.kcal;
    }
    totalKcal += macros.kcal;
    totalProtein += macros.protein_g;
    totalFat += macros.fat_g;
    totalCarbs += macros.carbs_g;
  }

  const div = daysLogged > 0 ? daysLogged : 1;
  return {
    avgKcal: daysLogged > 0 ? Math.round(totalKcal / div) : 0,
    avgProtein: daysLogged > 0 ? Math.round(totalProtein / div) : 0,
    avgFat: daysLogged > 0 ? Math.round(totalFat / div) : 0,
    avgCarbs: daysLogged > 0 ? Math.round(totalCarbs / div) : 0,
    totalKcal: Math.round(totalKcal),
    daysLogged,
    daysWithMeals,
    daysInPeriod: keys.length,
    completeDays,
    incompleteDays: daysLogged - completeDays,
    avgKcalCompleteDays:
      completeDays > 0 ? Math.round(completeKcal / completeDays) : null,
  };
}
