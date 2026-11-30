/**
 * Спільні типи + LS-ключі модуля Харчування.
 *
 * Жодних залежностей на `localStorage` / `window` / `document` — це дозволяє
 * імпортувати той самий набір з web і з RN, не тягнучи `apps/web`-специфіку.
 */
import type { Macros, NullableMacros } from "@sergeant/shared";

import type { MealTypeId } from "./mealTypes.js";
import type { PantryItem } from "./pantryTextParser.js";

export const NUTRITION_PANTRIES_KEY = "nutrition_pantries_v1";
export const NUTRITION_ACTIVE_PANTRY_KEY = "nutrition_active_pantry_v1";
export const NUTRITION_PREFS_KEY = "nutrition_prefs_v1";
export const NUTRITION_LOG_KEY = "nutrition_log_v1";
/**
 * Per-tab sessionStorage cache for AI-generated recipes (Menu → recipes sub-tab).
 * Stored as `Record<cacheKey, RecipeCacheEntry>` JSON blob; values keyed by
 * `buildRecipeCacheKey(...)` from `apps/web/.../lib/recipeCache.ts`.
 */
export const NUTRITION_RECIPES_CACHE_KEY = "nutrition_recipes_cache_v1";

export type NutritionGoal = string;
/**
 * `chatAI` — КБЖВ оцінив Сержант у чаті (`log_meal`, з 2026-11-30). До того
 * такі записи йшли як `manual` і були невідрізнимі від набраних руками, тож
 * поле ваги з пропорційним перерахунком їм не можна було дати, не давши
 * його й ручним підсумкам (канон nutrition, 2026-09-11).
 */
export type MealMacroSource =
  "manual" | "productDb" | "photoAI" | "recipeAI" | "recipe" | "chatAI";
export type MealSource = "manual" | "photo";

export interface MealTemplate {
  id: string;
  name: string;
  mealType: MealTypeId;
  macros: NullableMacros;
}

export const WEEKLY_RATES_KG = [0.25, 0.5, 0.75] as const;
export type WeeklyRateKg = (typeof WEEKLY_RATES_KG)[number];
export const DEFAULT_WEEKLY_RATE_KG: WeeklyRateKg = 0.5;

export interface NutritionPrefs {
  goal: NutritionGoal;
  servings: number;
  timeMinutes: number;
  exclude: string;
  recipeMealType: MealTypeId | "any";
  recipePantryMode: "prefer" | "only" | "ignore";
  /**
   * Кухонна техніка; `[]` = не вказано (без обмежень). Зберігаються й id, яких
   * цей клієнт не знає (їх додав новіший), тож тип `string[]`; читачі беруть
   * лише відомі через `normalizeKitchenEquipment` (`KitchenEquipmentId[]`).
   */
  kitchenEquipment?: string[] | undefined;
  /** Свої прилади (до 5, кожен до 40 символів). Відсутній ключ = `[]`. */
  kitchenEquipmentCustom?: string[] | undefined;
  dailyTargetKcal: number | null;
  dailyTargetProtein_g: number | null;
  dailyTargetFat_g: number | null;
  dailyTargetCarbs_g: number | null;
  mealTemplates: MealTemplate[];
  /**
   * Улюблені продукти (`foodId`) і рецепти (id книги), найсвіжіша позначка
   * перша (OD-27 Х-3 б). Необовʼязкові: prefs до 2026-11-19 їх не мають.
   */
  favoriteFoodIds?: string[];
  favoriteRecipeIds?: string[];
  reminderEnabled: boolean;
  reminderHour: number;
  waterGoalMl: number;
  /** Темп схуднення, кг/тиж (дефіцит = round(7700 × темп / 7)). */
  weeklyRateKg: WeeklyRateKg;
  /** Цільова вага для орієнтовної дати цілі; `null` - не задана. */
  goalWeightKg: number | null;
  /** Щотижневе калібрування цілі за фактичним енергобалансом. */
  adaptiveGoalEnabled: boolean;
  adaptiveGoalIntent: "cutting" | "maintenance" | "bulking";
  /**
   * У день із завершеним тренуванням у Фізруку ціль білка вища на денну
   * надбавку (`trainingDayGoal.ts`). За замовчуванням вимкнено: ціль
   * людини не міняється без її згоди. Калорії не чіпає.
   */
  trainingDayProteinEnabled: boolean;
  /** ISO timestamp останнього успішного автоматичного перерахунку. */
  adaptiveGoalLastUpdatedAt: string | null;
  /**
   * ЗНІМОК підстави останнього перерахунку — числа на момент, коли ціль
   * змінилась.
   *
   * AI-DANGER: картка пояснення мусить читати саме це, а не рахувати
   * заново. Виміряний TDEE перераховується з ковзного вікна на КОЖЕН
   * рендер, тож «жива» підстава через день після зміни вже інша — і
   * картка приписувала б минулій зміні сьогоднішні числа. Пояснення
   * говорить про ПОДІЮ, а подія вже сталась.
   */
  adaptiveGoalLastReason: {
    averageIntakeKcal: number;
    weightDeltaKg: number;
    tdeeKcal: number;
    goalKcal: number;
  } | null;
}

export interface Pantry {
  id: string;
  name: string;
  items: PantryItem[];
  text: string;
}

export interface Meal {
  id: string;
  name: string;
  time: string;
  mealType: MealTypeId;
  label: string;
  macros: NullableMacros;
  source: MealSource;
  macroSource: MealMacroSource;
  amount_g: number | null;
  foodId: string | null;
  demo?: true;
}

export interface NutritionDay {
  meals: Meal[];
}

export type NutritionLog = Record<string, NutritionDay>;

export type NutritionLogLike =
  | Record<string, { meals?: unknown[] | null } | null | undefined>
  | null
  | undefined;

export interface DaySummary extends Macros {
  date: string;
  /**
   * Raw journal row count for the day. A single photo with N items writes N
   * rows (`AddMealSheet` multi-item save, decision 2026-09-03) — this field
   * counts rows, NOT meal occasions. Do not use it to gate "is the day's
   * meal log complete" (that reads a plated dish as several meals); use
   * `loggedMealTypesCount` for that. Kept for callers that genuinely want a
   * row count.
   */
  mealCount: number;
  hasMeals: boolean;
  hasAnyMacros: boolean;
  /**
   * Number of distinct meal occasions (`MEAL_ORDER`: breakfast/lunch/
   * dinner/snack, 0..4) with non-zero kcal logged for the day —
   * calorie-weighted per type, mirroring `estimatedKcalShare` below.
   * Nutrition audit PR-N2 (2026-09-13): a single photo split into "суп +
   * хліб + салат" writes 3 rows of the SAME meal type, so `mealCount`
   * (row count) read that dinner as "3 прийоми їжі" and cleared the
   * incomplete-day marker. This field counts occasions, not rows — three
   * items from one photo count as 1, three genuinely separate meals count
   * as 3. Use this (not `mealCount`) for "day complete" / "N of 4 meals
   * logged" signals (canon §5.2).
   */
  loggedMealTypesCount: number;
  /**
   * Share of the day's kcal (0..1) that came from `photoAI`-sourced meals —
   * calorie-weighted, not meal-count-weighted (founder decision 2026-08-04,
   * nutrition audit E-5: three 100-kcal manual meals + one 900-kcal photo
   * guess is a 75%-guessed day, not 25%). `0` when the day has no kcal yet.
   */
  estimatedKcalShare: number;
}

/**
 * Above this share, the day's kcal total is "mostly guessed" and callers
 * should soften categorical copy/visuals (nutrition audit E-5). Exactly
 * 50% does NOT count — the founder's threshold is strictly ">50%".
 */
export const ESTIMATED_KCAL_SHARE_THRESHOLD = 0.5;

export interface MealSearchResult {
  date: string;
  meal: Meal;
}

export interface MacrosRow extends Macros {
  date: string;
}
