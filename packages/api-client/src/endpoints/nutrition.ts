import type { HttpClient } from "../httpClient";
import type {
  AnalyzeLabelResponse,
  ProductContributionInput,
  ProductContributionReported,
  ProductContributionSaved,
  ProductContributionWithdrawn,
  PantryCategoryResolveEntry as SharedPantryCategoryResolveEntry,
  PantryCategoryResolveResponse as SharedPantryCategoryResolveResponse,
  PantryCategorySource as SharedPantryCategorySource,
} from "@sergeant/shared/schemas";
import type {
  EquipmentInput,
  MealTypeId,
  NullableMacros,
  PlanMealEquipment,
  RecipeEquipment,
  RecipeEquipmentInput,
} from "@sergeant/shared";

// ---------------------------------------------------------------------------
// Response shapes returned by `apps/server/src/modules/nutrition/*`.
// These match the server normalizers in
// `apps/server/src/modules/nutrition/lib/nutritionResponse.js` and inline
// normalizers in individual handlers.
// ---------------------------------------------------------------------------

// unification-modules.md #2.27: канон — `NullableMacros` у
// `@sergeant/shared/utils/macros`.
export type NutritionMacros = NullableMacros;

// analyze-photo / refine-photo
export interface NutritionPhotoPortion {
  label: string | null;
  gramsApprox: number | null;
}

export interface NutritionPhotoIngredient {
  name: string;
  notes: string | null;
}

/**
 * Що в кадрі замість їжі. Заповнене ТІЛЬКИ при `isFood: false` — і саме воно
 * задає тон відмови на екрані (тваринку пропонуємо погладити, а не «обрати
 * інше фото»). Джерело правди — `resolveNotFoodKind` на сервері.
 */
export type NutritionNotFoodKind = "animal" | "person" | "other";

/**
 * Уточнення до `notFoodKind: "other"`: чек/рахунок чи меню/прайс. Окреме
 * опційне поле, а не значення енума, щоб старі клієнти не падали на невідомому
 * ключі копії. Джерело правди — `resolveNotFoodHint` на сервері.
 */
export type NutritionNotFoodHint = "receipt" | "menu";

/**
 * Одна позиція на кадрі — страва, як її назве людина, а не інгредієнт.
 * «Рис з овочами» — одна позиція; що саме в ній, описує `ingredients`
 * верхнього рівня. Сервер віддає не більше 5 і гарантує щонайменше одну
 * при `isFood: true`, тож споживач завжди має що показати рядком.
 */
export interface NutritionPhotoItem {
  name: string;
  macros: NutritionMacros;
  gramsApprox: number | null;
  confidence: number;
  /**
   * Client-set only — сервер це поле НІКОЛИ не повертає (модель не знає
   * про каталог продуктів). Заповнюється, коли позицію замінено через
   * пошук у `PhotoAddItemPicker` (ініціатива 0023, PR-3): відрізняє
   * рядок журналу `macroSource: "productDb"` від вгаданого моделлю
   * `"photoAI"` без окремого поля для того самого факту.
   */
  foodId?: string | null;
}

export interface NutritionPhotoResult {
  /**
   * `false` — на фото немає їжі. Сервер у цьому разі гарантує порожні `macros`
   * і `questions`; споживач не має пропонувати ні збереження в журнал, ні
   * уточнення порції. Джерело правди — `normalizePhotoResult` на сервері.
   */
  isFood: boolean;
  /** Непорожнє лише при `isFood: false`; при `true` сервер шле `null`. */
  notFoodKind: NutritionNotFoodKind | null;
  /** Лише при `isFood: false` для чека/меню; інакше поля немає. */
  notFoodHint?: NutritionNotFoodHint;
  dishName: string;
  confidence: number;
  portion: NutritionPhotoPortion | null;
  ingredients: NutritionPhotoIngredient[];
  /**
   * Позиції кадру. `macros` верхнього рівня — їхня сума, порахована
   * сервером через `sumMacrosNullable`; клієнт після видалення рядка
   * перераховує підсумок тією ж функцією, щоб числа не розійшлися.
   */
  items: NutritionPhotoItem[];
  macros: NutritionMacros;
  questions: string[];
}

export interface NutritionPhotoResponse {
  /**
   * Завжди обʼєкт: не-JSON / порожній вивід моделі сервер віддає як 502
   * `AI_BAD_OUTPUT`, а не як 200 з порожнім результатом.
   */
  result: NutritionPhotoResult;
  rawText: string | null;
}

// kitchen equipment (спека nutrition-kitchen-equipment)
/** Поле запиту `equipment` для day-plan / week-plan (верхній рівень тіла). */
export type NutritionEquipmentInput = EquipmentInput;
/** Поле запиту `preferences.equipment` для recommend-recipes (+ `preferred`). */
export type NutritionRecipeEquipmentInput = RecipeEquipmentInput;

/** Прилад страви плану: тип один раз у `@sergeant/shared` (Hard Rule #3). */
export type NutritionPlanMealEquipment = PlanMealEquipment;

/** Прилад рецепта: плюс режим, температура (30..300) і час (1..600). */
export type NutritionRecipeEquipment = RecipeEquipment;

// recommend-recipes
export interface NutritionRecipe {
  title: string;
  timeMinutes: number | null;
  servings: number | null;
  ingredients: string[];
  steps: string[];
  tips: string[];
  macros: NutritionMacros;
  /** Лише коли запит ніс непорожню техніку; `null` для страви без приладу. */
  equipment?: NutritionRecipeEquipment | null;
}

export interface NutritionRecipesResponse {
  recipes: NutritionRecipe[];
  rawText: string | null;
}

// week-plan
export interface NutritionWeekDay {
  label: string;
  note: string;
  meals: string[];
  /**
   * Прилад страви `meals[i]` (та сама довжина). Лише коли запит ніс
   * непорожню техніку. Паралельний масив: `meals` лишається рядками.
   */
  mealEquipment?: (NutritionPlanMealEquipment | null)[];
}

export interface NutritionWeekPlan {
  days: NutritionWeekDay[];
  shoppingList: string[];
}

export interface NutritionWeekPlanResponse {
  plan: NutritionWeekPlan;
  rawText: string | null;
}

// day-plan
// unification-modules.md #2.25: канон — `MealTypeIdSchema` у
// `@sergeant/shared/schemas`; nutrition-domain реекспортує той самий тип.
export type NutritionMealType = MealTypeId;

export interface NutritionDayMeal {
  type: NutritionMealType;
  label: string;
  name: string;
  description: string;
  ingredients: string[];
  kcal: number | null;
  protein_g: number | null;
  fat_g: number | null;
  carbs_g: number | null;
  /** Лише коли запит ніс непорожню техніку. */
  equipment?: NutritionPlanMealEquipment | null;
}

export interface NutritionDayPlan {
  meals: NutritionDayMeal[];
  totalKcal: number | null;
  totalProtein_g: number | null;
  totalFat_g: number | null;
  totalCarbs_g: number | null;
  note: string;
}

export interface NutritionDayPlanResponse {
  plan: NutritionDayPlan;
  /** Сервер шле завжди; `null`, бо порожній план тепер 502 `AI_BAD_OUTPUT`. */
  rawText: string | null;
}

// shopping-list
export interface NutritionShoppingItem {
  /** `si_<ts>_<uuid>`, генерує сервер у кожній відповіді. */
  id: string;
  name: string;
  quantity: string;
  note: string;
  /** Сервер завжди шле `false`: позначка «куплено» живе на клієнті. */
  checked: boolean;
}

export interface NutritionShoppingCategory {
  name: string;
  items: NutritionShoppingItem[];
}

export interface NutritionShoppingListResponse {
  categories: NutritionShoppingCategory[];
  rawText: string | null;
}

// parse-pantry
export interface NutritionPantryItem {
  name: string;
  qty: number | null;
  unit: string | null;
  notes: string | null;
}

export interface NutritionParsePantryResponse {
  items: NutritionPantryItem[];
  rawText: string | null;
}

// category-cache (фаза Б спеки pantry-categorization-ai): спільний кеш рішень
// моделі про категорію товару комори. Типи виведені зі схем `@sergeant/shared`
// (Hard Rule #3), які сервер парсить перед `res.json()`.
export type NutritionCategorySource = SharedPantryCategorySource;
export type NutritionCategoryResolveEntry = SharedPantryCategoryResolveEntry;
export type NutritionCategoryResolveResponse =
  SharedPantryCategoryResolveResponse;

// backup-upload / backup-download
export interface NutritionBackupUploadResponse {
  ok: true;
  savedAt: number;
}

/**
 * Відповідь `POST /api/nutrition/photo-feedback`. `stored: false` - не
 * помилка: збір вимкнено, кадр протух чи пару вже закрито.
 */
export interface NutritionPhotoFeedbackResponse {
  stored: boolean;
}

/** Позиція, як її збережено в журнал після фото-аналізу. */
export interface NutritionPhotoFeedbackItem {
  name: string;
  grams: number | null;
  kcal: number | null;
  protein_g: number | null;
  fat_g: number | null;
  carbs_g: number | null;
}

export interface NutritionPhotoFeedbackBody {
  /** SHA-256 (hex) рядка `image_base64.trim()`, який ішов в analyze-photo. */
  image_sha256: string;
  items: NutritionPhotoFeedbackItem[];
}

export interface NutritionBackupDownloadResponse {
  ok: true;
  blob: unknown;
}

/**
 * Необов'язкові параметри AI-запитів Їжі. Поки це лише `signal`: «Скасувати» в
 * картках плану, рецептів і фото справді обриває мережевий запит. Обрив дає
 * `ApiError` з `kind: "aborted"`.
 */
export interface NutritionRequestOptions {
  signal?: AbortSignal;
}

export interface NutritionEndpoints {
  analyzePhoto: (
    body: unknown,
    opts?: NutritionRequestOptions,
  ) => Promise<NutritionPhotoResponse>;
  refinePhoto: (
    body: unknown,
    opts?: NutritionRequestOptions,
  ) => Promise<NutritionPhotoResponse>;
  /**
   * Версія людини для датасету фото страв. Не списує квоту; клієнт шле у
   * фоні й відповідь ігнорує.
   */
  photoFeedback: (
    body: NutritionPhotoFeedbackBody,
  ) => Promise<NutritionPhotoFeedbackResponse>;
  recommendRecipes: (
    body: unknown,
    opts?: NutritionRequestOptions,
  ) => Promise<NutritionRecipesResponse>;
  weekPlan: (
    body: unknown,
    opts?: NutritionRequestOptions,
  ) => Promise<NutritionWeekPlanResponse>;
  dayPlan: (
    body: unknown,
    opts?: NutritionRequestOptions,
  ) => Promise<NutritionDayPlanResponse>;
  shoppingList: (
    body: unknown,
    opts?: NutritionRequestOptions,
  ) => Promise<NutritionShoppingListResponse>;
  parsePantry: (
    body: unknown,
    opts?: NutritionRequestOptions,
  ) => Promise<NutritionParsePantryResponse>;
  /**
   * Спитати спільний кеш категорій про назви (до 30 за запит). Не списує
   * AI-квоту; відсутні рішення сервер добуває у фоні й віддає `pending`.
   * `poll: true` для повторних опитів після `pending`: лічильник зустрічей
   * не росте (§3 спеки).
   */
  resolveCategoryCache: (
    body: { names: string[]; poll?: boolean },
    opts?: NutritionRequestOptions,
  ) => Promise<NutritionCategoryResolveResponse>;
  backupUpload: (body: {
    blob: unknown;
  }) => Promise<NutritionBackupUploadResponse>;
  backupDownload: () => Promise<NutritionBackupDownloadResponse>;
  /**
   * Прочитати таблицю харчової цінності з фото етикетки (спека
   * `nutrition-shared-products.md`). Тіло як у `analyzePhoto`. Free 10 на
   * тиждень, 429 `AI_LABEL_QUOTA` на вичерпаному ліміті.
   */
  analyzeLabel: (
    body: unknown,
    opts?: NutritionRequestOptions,
  ) => Promise<AnalyzeLabelResponse>;
  /** Поділитися продуктом зі штрихкодом; 422 на непройденій автоперевірці. */
  saveContribution: (
    barcode: string,
    body: ProductContributionInput,
  ) => Promise<ProductContributionSaved>;
  withdrawContribution: (
    barcode: string,
  ) => Promise<ProductContributionWithdrawn>;
  /** «Неправильні дані» на продукті зі спільної бази. */
  reportContribution: (barcode: string) => Promise<ProductContributionReported>;
}

export function createNutritionEndpoints(http: HttpClient): NutritionEndpoints {
  function postNutrition<T>(
    path: string,
    body: unknown,
    opts?: NutritionRequestOptions,
  ): Promise<T> {
    // `opts` передаємо лише коли він є: виклики без нього лишаються
    // байт-у-байт такими, як були (`http.post(path, body)`).
    return opts
      ? http.post<T>(path, body ?? {}, opts)
      : http.post<T>(path, body ?? {});
  }

  return {
    analyzePhoto: (body, opts) =>
      postNutrition<NutritionPhotoResponse>(
        "/api/nutrition/analyze-photo",
        body,
        opts,
      ),
    refinePhoto: (body, opts) =>
      postNutrition<NutritionPhotoResponse>(
        "/api/nutrition/refine-photo",
        body,
        opts,
      ),
    photoFeedback: (body) =>
      postNutrition<NutritionPhotoFeedbackResponse>(
        "/api/nutrition/photo-feedback",
        body,
      ),
    recommendRecipes: (body, opts) =>
      postNutrition<NutritionRecipesResponse>(
        "/api/nutrition/recommend-recipes",
        body,
        opts,
      ),
    weekPlan: (body, opts) =>
      postNutrition<NutritionWeekPlanResponse>(
        "/api/nutrition/week-plan",
        body,
        opts,
      ),
    dayPlan: (body, opts) =>
      postNutrition<NutritionDayPlanResponse>(
        "/api/nutrition/day-plan",
        body,
        opts,
      ),
    shoppingList: (body, opts) =>
      postNutrition<NutritionShoppingListResponse>(
        "/api/nutrition/shopping-list",
        body,
        opts,
      ),
    parsePantry: (body, opts) =>
      postNutrition<NutritionParsePantryResponse>(
        "/api/nutrition/parse-pantry",
        body,
        opts,
      ),
    resolveCategoryCache: (body, opts) =>
      postNutrition<NutritionCategoryResolveResponse>(
        "/api/nutrition/category-cache/resolve",
        body,
        opts,
      ),
    backupUpload: (body) =>
      postNutrition<NutritionBackupUploadResponse>(
        "/api/nutrition/backup-upload",
        body,
      ),
    backupDownload: () =>
      postNutrition<NutritionBackupDownloadResponse>(
        "/api/nutrition/backup-download",
        {},
      ),
    analyzeLabel: (body, opts) =>
      postNutrition<AnalyzeLabelResponse>(
        "/api/nutrition/analyze-label",
        body,
        opts,
      ),
    saveContribution: (barcode, body) =>
      http.put<ProductContributionSaved>(
        `/api/nutrition/contributions/${encodeURIComponent(barcode)}`,
        body,
      ),
    withdrawContribution: (barcode) =>
      http.del<ProductContributionWithdrawn>(
        `/api/nutrition/contributions/${encodeURIComponent(barcode)}`,
      ),
    reportContribution: (barcode) =>
      postNutrition<ProductContributionReported>(
        `/api/nutrition/contributions/${encodeURIComponent(barcode)}/report`,
        {},
      ),
  };
}
