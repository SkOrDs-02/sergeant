/**
 * Pure-фабрика дефолтних prefs + нормалізація (парсинг) довільного JSON-вводу
 * у валідний `NutritionPrefs`. `load*`/`persist*` I/O-шар лишається у web.
 */
import { normalizeMacrosNullable, type NullableMacros } from "@sergeant/shared";

import { GOAL_INPUT_MAX } from "./nutritionGoals.js";
import { isMealTypeId } from "./mealTypes.js";
import { normalizeFavoriteIds } from "./nutritionFavorites.js";
import {
  KITCHEN_EQUIPMENT_STORED_MAX,
  canonicalizeEquipment,
  normalizeKitchenEquipment,
  normalizeStoredEquipmentIds,
} from "./kitchenEquipment.js";
import {
  DEFAULT_WEEKLY_RATE_KG,
  WEEKLY_RATES_KG,
  type MealTemplate,
  type NutritionPrefs,
} from "./nutritionTypes.js";

// Дзеркалить WEIGHT_KG_RANGE з apps/web/src/core/profile/biometrics.ts.
const GOAL_WEIGHT_KG_MIN = 20;
const GOAL_WEIGHT_KG_MAX = 400;

function optionalPositiveNumber(v: unknown): number | null {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function cappedGoal(v: unknown, max: number): number | null {
  const n = optionalPositiveNumber(v);
  return n == null ? null : Math.min(n, max);
}

/** Стабільний 32-бітний хеш (FNV-1a) вмісту шаблону, base36. */
function contentHash(t: {
  name: string;
  mealType: string;
  macros: NullableMacros;
}): string {
  const m = t.macros;
  const text = [
    t.name,
    t.mealType,
    m.kcal,
    m.protein_g,
    m.fat_g,
    m.carbs_g,
  ].join("|");
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

/** Булеве з JSON/storage: рядки «false»/«0»/«» — хибні, не truthy. */
function parseBool(v: unknown): boolean {
  if (typeof v === "string") {
    const t = v.trim().toLowerCase();
    return !(
      t === "" ||
      t === "false" ||
      t === "0" ||
      t === "no" ||
      t === "off"
    );
  }
  return Boolean(v);
}

/** Додатне число в `[min, max]`; усе інше (NaN, ≤0, від'ємне) → `fallback`. */
function positiveOr(
  v: unknown,
  fallback: number,
  min: number,
  max: number,
): number {
  if (v == null) return fallback;
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(max, Math.max(min, n));
}

function normalizeGoalWeight(v: unknown): number | null {
  const n = optionalPositiveNumber(v);
  return n != null && n >= GOAL_WEIGHT_KG_MIN && n <= GOAL_WEIGHT_KG_MAX
    ? n
    : null;
}

export function defaultNutritionPrefs(): NutritionPrefs {
  return {
    goal: "balanced",
    servings: 1,
    timeMinutes: 25,
    exclude: "",
    recipeMealType: "any",
    recipePantryMode: "prefer",
    // Ключі техніки навмисно відсутні: «не вказано» читачі трактують як `[]`
    // (`?? []`), а рядок prefs, старший за фічу, не обростає порожніми
    // списками й не шле їх патчем у синк.
    dailyTargetKcal: null,
    dailyTargetProtein_g: null,
    dailyTargetFat_g: null,
    dailyTargetCarbs_g: null,
    mealTemplates: [],
    reminderEnabled: false,
    reminderHour: 12,
    waterGoalMl: 2000,
    weeklyRateKg: DEFAULT_WEEKLY_RATE_KG,
    goalWeightKg: null,
    adaptiveGoalEnabled: true,
    adaptiveGoalIntent: "maintenance",
    trainingDayProteinEnabled: false,
    adaptiveGoalLastUpdatedAt: null,
    adaptiveGoalLastReason: null,
  };
}

/**
 * Знімок підстави перерахунку. Усі чотири поля мусять бути СПРАВЖНІМИ
 * числами — половина знімка гірша за його відсутність: картка показала б
 * «витрата ≈NaN» замість того, щоб просто змовчати.
 *
 * AI-DANGER: перевірка йде на `typeof`, а не через `Number(...)`. Коерція
 * тут пробивала саме те правило, заради якого функція й існує:
 * `Number(null)`, `Number("")`, `Number(false)` і `Number([])` — усе це 0,
 * тож знімок із суцільних `null` ставав валідною «нульовою підставою», а
 * булеві давали ще й `weightDeltaKg: 1`, тобто вигаданий тренд «+1,0 кг».
 * Людині показали б упевнене пояснення зміни її цілі, зіткане з нічого.
 *
 * Рядки-числа («2180») теж відкидаємо: цей знімок пише наш власний код
 * через `JSON.stringify`, тож рядок на цьому місці означає не «інший
 * формат», а пошкоджені дані.
 */
function normalizeGoalReason(
  v: unknown,
): NutritionPrefs["adaptiveGoalLastReason"] {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const raw = v as Record<string, unknown>;
  const nums = [
    "averageIntakeKcal",
    "weightDeltaKg",
    "tdeeKcal",
    "goalKcal",
  ] as const;
  const parsed: Record<string, number> = {};
  for (const key of nums) {
    const n = raw[key];
    if (typeof n !== "number" || !Number.isFinite(n)) return null;
    parsed[key] = n;
  }
  return {
    averageIntakeKcal: parsed["averageIntakeKcal"] as number,
    weightDeltaKg: parsed["weightDeltaKg"] as number,
    tdeeKcal: parsed["tdeeKcal"] as number,
    goalKcal: parsed["goalKcal"] as number,
  };
}

/**
 * Ключі, значення яких `normalizeNutritionPrefs` ВИВОДИТЬ з інших ключів сирого
 * входу, коли власного немає: «джерело» -> залежні ключі.
 *  - `dailyTargetKcal` -> `adaptiveGoalEnabled` (є ручна ціль -> `false`, немає -> `true`);
 *  - `kitchenEquipmentCustom` -> `kitchenEquipment` (свій прилад, що збігся з чипом,
 *    переноситься в список `owned`).
 * Потрібна синк-патчу: щоб серверне злиття (лише надіслані ключі) дало те саме, що
 * бачить автор, патч з ключем-джерелом несе й залежний ключ, якого немає в сирому `prev`.
 * Додаєш виведення в нормалізацію - додай рядок сюди.
 */
export const NUTRITION_PREFS_DERIVED_KEYS: Readonly<
  Record<string, readonly string[]>
> = {
  dailyTargetKcal: ["adaptiveGoalEnabled"],
  kitchenEquipmentCustom: ["kitchenEquipment"],
};

export function normalizeNutritionPrefs(p: unknown): NutritionPrefs {
  if (!p || typeof p !== "object" || Array.isArray(p))
    return defaultNutritionPrefs();
  try {
    const defaults = defaultNutritionPrefs();
    const raw = p as Record<string, unknown>;
    const waterGoalMl = cappedGoal(raw["waterGoalMl"], GOAL_INPUT_MAX.waterMl);
    // Обидва ключі разом: свій прилад «Духовка» стає чипом «Духовка».
    const equipment = canonicalizeEquipment(
      raw["kitchenEquipment"],
      raw["kitchenEquipmentCustom"],
    );
    const hasOwnedKey = "kitchenEquipment" in raw;
    const hasCustomKey = "kitchenEquipmentCustom" in raw;
    const transferredToOwned =
      hasCustomKey &&
      equipment.owned.length >
        normalizeKitchenEquipment(raw["kitchenEquipment"]).length;
    const usedIds = new Set<string>();
    const mealTemplates: MealTemplate[] = Array.isArray(raw["mealTemplates"])
      ? (raw["mealTemplates"] as unknown[])
          .filter(
            (t): t is Record<string, unknown> => !!t && typeof t === "object",
          )
          .map((t) => ({
            rawId: String(t["id"] || ""),
            name: String(t["name"] || "").trim(),
            mealType: isMealTypeId(t["mealType"]) ? t["mealType"] : "snack",
            macros: normalizeMacrosNullable(t["macros"]) as NullableMacros,
          }))
          .filter((t) => t.name)
          .slice(0, 40)
          .map(({ rawId, ...t }) => {
            // Шаблон без id: id детерміновано з вмісту (назва + тип + макроси),
            // тож він однаковий на кожну нормалізацію — без churn React-ключів
            // і зайвих sync-патчів. Суфікс `_<n>` лише при колізії.
            const base = rawId || `tpl_${contentHash(t)}`;
            let id = base;
            for (let n = 2; usedIds.has(id); n += 1) id = `${base}_${n}`;
            usedIds.add(id);
            return { id, ...t };
          })
      : [];
    return {
      ...defaults,
      ...(raw as Partial<NutritionPrefs>),
      servings: positiveOr(raw["servings"], 1, 1, 50),
      timeMinutes: positiveOr(raw["timeMinutes"], 25, 1, 1440),
      exclude: raw["exclude"] == null ? "" : String(raw["exclude"]),
      recipeMealType:
        raw["recipeMealType"] === "any" || isMealTypeId(raw["recipeMealType"])
          ? raw["recipeMealType"]
          : "any",
      recipePantryMode:
        raw["recipePantryMode"] === "only" ||
        raw["recipePantryMode"] === "ignore"
          ? raw["recipePantryMode"]
          : "prefer",
      // Кожен ключ техніки виводиться за наявністю у вході: інакше
      // `computePrefsPatch` на старому рядку надіслав би `[]` і міг затерти
      // список з іншого пристрою. Явне зняття останнього приладу лишає ключ
      // зі значенням `[]`. Другий ключ зʼявляється лише коли правило
      // перенесення (свій «Духовка» → чип) справді дало прилади в `owned`.
      // Невідомі id (новіший клієнт) лишаються в збереженому ключі на місці;
      // перенесені зі своїх назв відомі id дописуються в кінець.
      ...(hasOwnedKey || transferredToOwned
        ? {
            kitchenEquipment: (() => {
              const stored = normalizeStoredEquipmentIds(
                raw["kitchenEquipment"],
              );
              return [
                ...stored,
                ...equipment.owned.filter((id) => !stored.includes(id)),
              ].slice(0, KITCHEN_EQUIPMENT_STORED_MAX);
            })(),
          }
        : {}),
      ...(hasCustomKey ? { kitchenEquipmentCustom: equipment.custom } : {}),
      goal: raw["goal"] ? String(raw["goal"]) : "balanced",
      dailyTargetKcal: cappedGoal(raw["dailyTargetKcal"], GOAL_INPUT_MAX.kcal),
      dailyTargetProtein_g: cappedGoal(
        raw["dailyTargetProtein_g"],
        GOAL_INPUT_MAX.protein_g,
      ),
      dailyTargetFat_g: cappedGoal(
        raw["dailyTargetFat_g"],
        GOAL_INPUT_MAX.fat_g,
      ),
      dailyTargetCarbs_g: cappedGoal(
        raw["dailyTargetCarbs_g"],
        GOAL_INPUT_MAX.carbs_g,
      ),
      mealTemplates,
      // Ключі лише коли вони є: старі prefs не обростають порожніми
      // списками, і синк не шле зайвого патча.
      ...("favoriteFoodIds" in raw
        ? { favoriteFoodIds: normalizeFavoriteIds(raw["favoriteFoodIds"]) }
        : {}),
      ...("favoriteRecipeIds" in raw
        ? { favoriteRecipeIds: normalizeFavoriteIds(raw["favoriteRecipeIds"]) }
        : {}),
      reminderEnabled: parseBool(raw["reminderEnabled"]),
      reminderHour:
        raw["reminderHour"] != null &&
        Number.isFinite(Number(raw["reminderHour"]))
          ? Math.min(23, Math.max(0, Math.floor(Number(raw["reminderHour"]))))
          : 12,
      waterGoalMl: waterGoalMl != null ? waterGoalMl : defaults.waterGoalMl,
      weeklyRateKg:
        WEEKLY_RATES_KG.find((r) => r === Number(raw["weeklyRateKg"])) ??
        DEFAULT_WEEKLY_RATE_KG,
      goalWeightKg: normalizeGoalWeight(raw["goalWeightKg"]),
      adaptiveGoalEnabled:
        raw["adaptiveGoalEnabled"] == null
          ? optionalPositiveNumber(raw["dailyTargetKcal"]) == null
          : parseBool(raw["adaptiveGoalEnabled"]),
      adaptiveGoalIntent:
        raw["adaptiveGoalIntent"] === "cutting" ||
        raw["adaptiveGoalIntent"] === "bulking"
          ? raw["adaptiveGoalIntent"]
          : "maintenance",
      // Лише явне `true`/«true»: відсутнє чи сміттєве значення = вимкнено.
      trainingDayProteinEnabled:
        raw["trainingDayProteinEnabled"] != null &&
        parseBool(raw["trainingDayProteinEnabled"]),
      adaptiveGoalLastUpdatedAt:
        typeof raw["adaptiveGoalLastUpdatedAt"] === "string"
          ? raw["adaptiveGoalLastUpdatedAt"]
          : null,
      adaptiveGoalLastReason: normalizeGoalReason(
        raw["adaptiveGoalLastReason"],
      ),
    };
  } catch {
    return defaultNutritionPrefs();
  }
}
