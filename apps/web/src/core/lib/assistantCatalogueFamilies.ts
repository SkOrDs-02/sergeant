/** @status Active */
import type { AssistantCapability, CapabilityModule } from "@sergeant/shared";

/**
 * Родини можливостей для сторінки «Що вміє Сержант».
 *
 * AI-CONTEXT: каталог (`ASSISTANT_CAPABILITIES`) лишається пласким списком,
 * один запис на інструмент чату: з нього беруться чипи над полем чату,
 * пошук і `/help`. Але показаний як є, він давав людині 120+ карток, які
 * повторювали внутрішні тули один в один, напр. шість окремих карток про
 * борги (слоп-аудит 2026-12, рішення власника 2026-12-15 братися за
 * розкладку). Тож сторінка групує записи в людські задачі: одна картка на
 * родину, під нею дії. Пошук і далі показує окремі можливості.
 *
 * Запис без родини показується окремою карткою, як раніше. Кожна родина
 * тримає записи лише свого модуля (стереже тест).
 */
export interface CapabilityFamily {
  id: string;
  module: CapabilityModule;
  label: string;
  /** Що людина може тут зробити, інфінітивом, як описи каталогу. */
  description: string;
  ids: readonly string[];
}

export const CAPABILITY_FAMILIES: readonly CapabilityFamily[] = [
  {
    id: "finyk-transactions",
    module: "finyk",
    label: "Витрати й доходи",
    description: "Записати, знайти, виправити чи розділити операцію.",
    ids: [
      "create_transaction",
      "find_transaction",
      "query_transactions",
      "update_transaction",
      "split_transaction",
      "annotate_transaction",
      "hide_transaction",
      "delete_transaction",
      "import_monobank_range",
    ],
  },
  {
    id: "finyk-categories",
    module: "finyk",
    label: "Категорії",
    description: "Перенести операції в іншу категорію або задати правило.",
    ids: ["change_category", "batch_categorize", "merchant_rule"],
  },
  {
    id: "finyk-debts",
    module: "finyk",
    label: "Борги й позики",
    description: "Записати борг чи позику, позначити повернення або видалити.",
    ids: [
      "create_debt",
      "mark_debt_paid",
      "delete_debt",
      "create_receivable",
      "settle_receivable",
      "delete_receivable",
    ],
  },
  {
    id: "finyk-plan",
    module: "finyk",
    label: "Бюджети й план",
    description: "Поставити ліміт, план на місяць або ціль накопичення.",
    ids: [
      "budget_risks",
      "set_budget_limit",
      "update_budget",
      "set_monthly_plan",
    ],
  },
  {
    id: "finyk-subscriptions",
    module: "finyk",
    label: "Підписки й активи",
    description: "Додати чи змінити підписку, актив або переглянути їх.",
    ids: [
      "recurring_expense",
      "edit_subscription",
      "add_asset",
      "edit_asset",
      "list_finyk_items",
    ],
  },
  {
    id: "finyk-reports",
    module: "finyk",
    label: "Підрахунки",
    description: "Порахувати витрати, порівняти періоди, зібрати звіт.",
    ids: ["aggregate_spending", "compare_periods", "export_report"],
  },
  {
    id: "fizruk-workout",
    module: "fizruk",
    label: "Тренування",
    description: "Почати, записати підходи, завершити або повторити минуле.",
    ids: [
      "start_workout",
      "log_set",
      "edit_set",
      "finish_workout",
      "log_workout",
      "copy_workout",
      "delete_workout",
    ],
  },
  {
    id: "fizruk-plan",
    module: "fizruk",
    label: "Плани й програми",
    description: "Запланувати тренування, зберегти шаблон, обрати програму.",
    ids: [
      "plan_workout",
      "suggest_workout",
      "save_workout_template",
      "set_active_program",
      "list_fizruk_items",
    ],
  },
  {
    id: "fizruk-body",
    module: "fizruk",
    label: "Тіло й самопочуття",
    description: "Записати вагу, заміри, самопочуття або травму.",
    ids: [
      "log_weight",
      "log_measurement",
      "log_wellbeing",
      "mark_injury",
      "query_body_log",
    ],
  },
  {
    id: "fizruk-progress",
    module: "fizruk",
    label: "Прогрес",
    description: "Подивитись динаміку вправи і статистику тренувань.",
    ids: [
      "compare_progress",
      "exercise_progress",
      "training_stats",
      "query_workouts",
    ],
  },
  {
    id: "routine-marks",
    module: "routine",
    label: "Відмітки",
    description: "Позначити звичку, пропуск із причиною або нотатку до дня.",
    ids: [
      "mark_habit_done",
      "mark_all_habits_done",
      "complete_habit_for_date",
      "skip_habit",
      "add_habit_note",
    ],
  },
  {
    id: "routine-habits",
    module: "routine",
    label: "Звички",
    description: "Створити звичку, змінити розклад, поставити на паузу.",
    ids: [
      "create_habit",
      "edit_habit",
      "set_habit_schedule",
      "pause_habit",
      "reorder_habits",
      "archive_habit",
      "delete_habit",
    ],
  },
  {
    id: "routine-reminders",
    module: "routine",
    label: "Нагадування й події",
    description: "Поставити або прибрати нагадування, додати подію.",
    ids: ["create_reminder", "remove_reminder", "add_calendar_event"],
  },
  {
    id: "routine-stats",
    module: "routine",
    label: "Як ідуть звички",
    description: "Подивитись статистику і пропуски за тиждень.",
    ids: [
      "habit_stats",
      "query_habits",
      "missed_this_week",
      "habit_correlation",
    ],
  },
  {
    id: "nutrition-meals",
    module: "nutrition",
    label: "Прийоми їжі й вода",
    description: "Записати їжу чи воду, виправити або повторити прийом.",
    ids: [
      "log_meal",
      "log_water",
      "log_recipe",
      "copy_meal_from_date",
      "update_meal",
      "delete_meal",
    ],
  },
  {
    id: "nutrition-plan",
    module: "nutrition",
    label: "Ціль і меню",
    description: "Задати денну ціль, скласти меню, підказати, що зʼїсти.",
    ids: ["set_daily_plan", "plan_meals_for_day", "suggest_meal"],
  },
  {
    id: "nutrition-pantry",
    module: "nutrition",
    label: "Комора",
    description: "Покласти продукти, списати, перенести чек у комору.",
    ids: [
      "add_to_pantry",
      "apply_receipt_to_pantry",
      "consume_from_pantry",
      "query_pantry",
      "clear_pantry",
    ],
  },
  {
    id: "nutrition-shopping",
    module: "nutrition",
    label: "Покупки",
    description: "Скласти список покупок, відмітити куплене, зібрати кошик.",
    ids: [
      "build_shopping_list",
      "add_to_shopping_list",
      "query_shopping_list",
      "check_shopping_item",
      "remove_shopping_item",
      "add_to_silpo_cart",
    ],
  },
  {
    id: "nutrition-recipes",
    module: "nutrition",
    label: "Рецепти й продукти",
    description: "Зберегти рецепт, знайти продукт, позначити улюблене.",
    ids: [
      "add_recipe",
      "query_recipes",
      "delete_recipe",
      "query_foods",
      "favorite_food",
    ],
  },
  {
    id: "nutrition-stats",
    module: "nutrition",
    label: "Підсумки харчування",
    description: "Подивитись їжу за період і середні значення.",
    ids: ["query_nutrition", "nutrition_averages"],
  },
  {
    id: "cross-summaries",
    module: "cross",
    label: "План і підсумки",
    description: "План на сьогодні, підсумок дня чи тижня, порівняння тижнів.",
    ids: [
      "morning_briefing",
      "daily_summary",
      "weekly_summary",
      "compare_weeks",
    ],
  },
  {
    id: "analytics-trends",
    module: "analytics",
    label: "Графіки й тренди",
    description: "Тренди витрат і звичок, графік ваги, незвичні дні.",
    ids: [
      "spending_trend",
      "category_breakdown",
      "weight_chart",
      "habit_trend",
      "detect_anomalies",
      "get_daily_series",
    ],
  },
  {
    id: "utility-notes",
    module: "utility",
    label: "Нотатки",
    description: "Зберегти, переглянути або видалити нотатку.",
    ids: ["save_note", "list_notes", "delete_note"],
  },
  {
    id: "utility-reminders",
    module: "utility",
    label: "Разові нагадування",
    description: "Нагадати один раз, переглянути заплановане, налаштувати.",
    ids: [
      "set_one_time_reminder",
      "one_time_reminders",
      "notification_settings",
    ],
  },
  {
    id: "utility-calculators",
    module: "utility",
    label: "Калькулятори",
    description: "Порахувати максимум на один повтор або перевести одиниці.",
    ids: ["calculate_1rm", "convert_units"],
  },
  {
    id: "memory",
    module: "memory",
    label: "Памʼять і профіль",
    description: "Запамʼятати чи забути факт, змінити дані профілю.",
    ids: ["remember", "recall_memory", "forget", "my_profile", "set_profile"],
  },
];

export type CatalogueEntry =
  | { kind: "family"; family: CapabilityFamily; items: AssistantCapability[] }
  | { kind: "single"; capability: AssistantCapability };

/**
 * Перетворює можливості одного модуля на картки сторінки: родини в порядку
 * першої появи їхнього запису в каталозі, решта окремо. Дії всередині
 * родини йдуть у порядку `ids`. Родина з одним наявним записом
 * показується як окрема можливість.
 */
export function groupIntoFamilies(
  capabilities: readonly AssistantCapability[],
): CatalogueEntry[] {
  const byId = new Map(capabilities.map((c) => [c.id, c]));
  const familyOf = new Map<string, CapabilityFamily>();
  for (const f of CAPABILITY_FAMILIES) {
    for (const id of f.ids) familyOf.set(id, f);
  }
  const out: CatalogueEntry[] = [];
  const placed = new Set<string>();
  for (const cap of capabilities) {
    const fam = familyOf.get(cap.id);
    if (!fam) {
      out.push({ kind: "single", capability: cap });
      continue;
    }
    if (placed.has(fam.id)) continue;
    placed.add(fam.id);
    const items = fam.ids
      .map((id) => byId.get(id))
      .filter((c): c is AssistantCapability => c !== undefined);
    const only = items[0];
    if (items.length === 1 && only) {
      out.push({ kind: "single", capability: only });
    } else {
      out.push({ kind: "family", family: fam, items });
    }
  }
  return out;
}
