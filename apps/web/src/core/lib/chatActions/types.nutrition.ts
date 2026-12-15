/**
 * Nutrition-доменні chat-action payload-и + NutritionMeal/NutritionDay.
 * Виокремлено з `types.ts` (initiative 0001 Phase 2).
 */

// ─── Action payload-и ──────────────────────────────────────────────────────

export interface LogMealAction {
  name: "log_meal";
  input: {
    name?: string;
    kcal?: number | string;
    protein_g?: number | string;
    fat_g?: number | string;
    carbs_g?: number | string;
    /** Вага порції в грамах; без неї пропозиції списати з комори немає. */
    amount_g?: number | string;
    /** `breakfast` / `lunch` / `dinner` / `snack`; без нього — за годиною. */
    meal_type?: string;
    /** «ГГ:ХХ»; без нього — поточний час пристрою. */
    time?: string;
    /** YYYY-MM-DD за календарем пристрою; без нього — сьогодні. */
    date?: string;
  };
}

export interface LogWaterAction {
  name: "log_water";
  input: {
    /** Відʼємне зменшує день (не нижче 0). */
    amount_ml: number | string;
    date?: string;
  };
}

export interface AddRecipeAction {
  name: "add_recipe";
  input: {
    title: string;
    ingredients?: string[];
    steps?: string[];
    servings?: number | string;
    time_minutes?: number | string;
    kcal?: number | string;
    protein_g?: number | string;
    fat_g?: number | string;
    carbs_g?: number | string;
  };
}

export interface AddToShoppingListAction {
  name: "add_to_shopping_list";
  input: {
    name: string;
    quantity?: string;
    note?: string;
    category?: string;
  };
}

export interface ClearPantryAction {
  name: "clear_pantry";
  /** Аргументів немає: очищується активна комора, інших варіантів нема. */
  input: Record<string, never>;
}

export interface ConsumeFromPantryAction {
  name: "consume_from_pantry";
  /**
   * `qty` опційна: без неї позиція прибирається цілком (стара поведінка й
   * єдина можлива до W1-PANTRY-APPEND). Модель шле рядок або число залежно
   * від того, як сформулювала виклик, тому приймаємо обидва.
   */
  input: { name: string; qty?: number | string };
}

export interface SetDailyPlanAction {
  name: "set_daily_plan";
  input: {
    kcal?: number | string;
    protein_g?: number | string;
    fat_g?: number | string;
    carbs_g?: number | string;
    water_ml?: number | string;
  };
}

export interface SuggestMealAction {
  name: "suggest_meal";
  input: { focus?: string; meal_type?: string };
}

export interface CopyMealFromDateAction {
  name: "copy_meal_from_date";
  input: { source_date: string; meal_index?: number | string };
}

export interface PlanMealsForDayAction {
  name: "plan_meals_for_day";
  input: {
    target_kcal?: number | string;
    meals_count?: number | string;
    preferences?: string;
  };
}

export interface DeleteMealAction {
  name: "delete_meal";
  input: { date: string; meal_id: string };
}

export interface UpdateMealAction {
  name: "update_meal";
  input: {
    date: string;
    meal_id: string;
    name?: string;
    kcal?: number | string;
    protein_g?: number | string;
    fat_g?: number | string;
    carbs_g?: number | string;
    meal_type?: string;
  };
}

export interface AddToPantryAction {
  name: "add_to_pantry";
  input: {
    name: string;
    qty?: number | string;
    unit?: string;
    place?: string;
  };
}

export interface ApplyReceiptToPantryAction {
  name: "apply_receipt_to_pantry";
  input: { receipt_id: number | string };
}

export interface CheckShoppingItemAction {
  name: "check_shopping_item";
  input: { name: string; checked?: boolean };
}

export interface RemoveShoppingItemAction {
  name: "remove_shopping_item";
  input: { name: string };
}

export interface BuildShoppingListAction {
  name: "build_shopping_list";
  input: { source?: "week_plan" | "recipes" | string; recipes?: unknown };
}

export interface AddToSilpoCartAction {
  name: "add_to_silpo_cart";
  /**
   * `pinned` і `after_build` ставить клієнт у момент згоди
   * (`pinSilpoCartItems`), модель їх не шле: схема інструмента їх не знає.
   */
  input: { items?: unknown; pinned?: boolean; after_build?: boolean };
}

export interface QueryRecipesAction {
  name: "query_recipes";
  input: { query?: string };
}

export interface DeleteRecipeAction {
  name: "delete_recipe";
  input: { recipe_id: string };
}

export interface LogRecipeAction {
  name: "log_recipe";
  input: {
    recipe_id: string;
    servings?: number | string;
    meal_type?: string;
    date?: string;
  };
}

export interface QueryFoodsAction {
  name: "query_foods";
  input: { query: string; limit?: number | string };
}

export interface FavoriteFoodAction {
  name: "favorite_food";
  input: { action: "add" | "remove" | "list"; food_id?: string };
}

// ─── Domain entities (зберігаються в localStorage) ──────────────────────────

export interface NutritionMeal {
  id: string;
  name: string;
  macros: {
    kcal: number;
    protein_g: number;
    fat_g: number;
    carbs_g: number;
  };
  // Optional: meals loaded from the canonical SQLite store (domain `Meal`) do
  // not carry `addedAt` — only locally-constructed / test meals set it, and no
  // chat-action executor reads it. Required here previously broke the
  // `loadNutritionLog()` read path after the tombstone migration.
  addedAt?: string;
}

export interface NutritionDay {
  meals: NutritionMeal[];
}
