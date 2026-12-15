/**
 * Registry of per-tool summary builders for action cards.
 *
 * Replaces the monolithic `summaryFor` switch in `hubChatActionCardsSummary.ts`
 * (previously `complexity: 190`, `cognitive: 492`, 470 lines, with the
 * `stringField`/`numberField` helpers recreated on every call). Each entry is a
 * small pure function; the `Partial<Record<ToolName, …>>` shape lets us list
 * only the tools that need custom rendering and fall back to `truncate(result)`
 * for the rest.
 *
 * The `ToolName` union is the canonical Anthropic tool name set from
 * `chatActions/types.ts` — adding a new tool here is one entry instead of three
 * switch cases (`summaryFor`/`iconFor`/`titleFor`).
 */
import type { ChatAction } from "./chatActions/types";
import { stripTechnicalIds } from "./chatDisplayText";
import {
  categoryLabelFor,
  habitNameFor,
  mealTypeLabelFor,
} from "./hubChatActionCardsHelpers";
import {
  formatNumberUk,
  pluralDays,
  pluralExercises,
  pluralHabits,
} from "@sergeant/shared";
import type { WorkoutSet } from "@sergeant/fizruk-domain";
import {
  measureToItemType,
  type ExerciseMeasure,
} from "@sergeant/fizruk-domain/domain";
import { formatMeasureSets } from "@fizruk/lib/measureFormat";

type SummaryInput = Record<string, unknown>;

/**
 * Підсумок `log_set` із секундами чи метрами. Тип — з даних запиту (метри →
 * дистанція, інакше час), бо картка бачить лише вхід, а не тип вправи.
 */
function timedSetSummary(
  input: SummaryInput,
  weightKg: number | undefined,
): string | undefined {
  const sec = Number(input["duration_sec"]);
  const meters = Number(input["distance_m"]);
  const hasSec = Number.isFinite(sec) && sec > 0;
  const hasMeters = Number.isFinite(meters) && meters > 0;
  if (!hasSec && !hasMeters) return undefined;
  const w = weightKg !== undefined && weightKg > 0 ? weightKg : 0;
  const measure: ExerciseMeasure = hasMeters
    ? w > 0
      ? "weight_distance"
      : "distance_time"
    : w > 0
      ? "weight_time"
      : "time";
  const count = Math.max(1, Math.min(20, Number(input["sets"]) || 1));
  const set: WorkoutSet = { weightKg: w, reps: 0 };
  if (hasSec) set.durationSec = Math.round(sec);
  if (hasMeters) set.distanceM = Math.round(meters);
  return (
    formatMeasureSets({
      measure,
      type: measureToItemType(measure),
      sets: Array.from({ length: count }, () => ({ ...set })),
    }) ?? undefined
  );
}

const stringField = (input: SummaryInput, key: string): string | undefined => {
  const v = input[key];
  return typeof v === "string" && v.trim() ? v.trim() : undefined;
};

const numberField = (input: SummaryInput, key: string): number | undefined => {
  const v = input[key];
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() && !Number.isNaN(Number(v))) {
    return Number(v);
  }
  return undefined;
};

const periodSummary = (input: SummaryInput): string => {
  const days = numberField(input, "period_days") ?? 30;
  return `Період: ${days} ${pluralDays(days)}`;
};

const joinParts = (
  parts: (string | undefined | null | false)[],
  sep = " · ",
): string | undefined => {
  const filtered = parts.filter((p): p is string => Boolean(p));
  return filtered.length ? filtered.join(sep) : undefined;
};

export type SummaryFn = (input: SummaryInput) => string | undefined;

const SUMMARY_REGISTRY: Record<string, SummaryFn> = {
  create_transaction: (input) => {
    const amount = numberField(input, "amount");
    return joinParts([
      amount !== undefined ? `${formatNumberUk(amount)} ₴` : undefined,
      stringField(input, "description") || stringField(input, "category_id"),
    ]);
  },

  find_transaction: (input) => {
    const amount = numberField(input, "amount");
    return joinParts([
      stringField(input, "query"),
      amount !== undefined ? `${formatNumberUk(amount)} ₴` : undefined,
    ]);
  },

  batch_categorize: (input) => {
    const pattern = stringField(input, "pattern");
    const category = stringField(input, "category_id");
    return joinParts([pattern, category ? `→ ${category}` : undefined], " ");
  },

  log_meal: (input) => {
    // Схема інструмента шле `kcal`; `calories` — давня форма карток.
    const calories =
      numberField(input, "calories") ?? numberField(input, "kcal");
    const grams = numberField(input, "amount_g");
    return joinParts([
      mealTypeLabelFor(stringField(input, "meal_type")),
      stringField(input, "description") || stringField(input, "name"),
      grams !== undefined && grams > 0
        ? `${formatNumberUk(grams)}\u00a0г`
        : undefined,
      calories !== undefined ? `${formatNumberUk(calories)} ккал` : undefined,
    ]);
  },

  log_water: (input) => {
    const ml = numberField(input, "amount_ml") ?? numberField(input, "amount");
    return ml !== undefined ? `${formatNumberUk(ml)} мл` : undefined;
  },

  log_set: (input) => {
    const weightKg =
      numberField(input, "weight_kg") ?? numberField(input, "weight");
    const reps = numberField(input, "reps");
    const name =
      stringField(input, "exercise_name") ||
      stringField(input, "name") ||
      stringField(input, "exercise");
    // Підхід на час чи дистанцію — тим самим підсумком, що в сесії:
    // «3 × 30 с», «400 м» (спека типу виміру, зріз 7).
    const timed = timedSetSummary(input, weightKg);
    if (timed) return joinParts([name, timed]);
    return joinParts([
      name,
      weightKg !== undefined ? `${formatNumberUk(weightKg)} кг` : undefined,
      reps !== undefined ? `${reps} повт.` : undefined,
    ]);
  },

  // AI-4 (`docs/work/specs/audits/2026-09-01-product-audit/findings.md`) —
  // `habitNameFor` резолвить `hab_<uuid>` у назву звички з локального
  // стану Рутини. Сирий id на екран не йде (перевірка першої хвилі
  // 2026-11-18): коли звички локально немає, білдер повертає `undefined`
  // і картка бере результат виконавця, де назва вже є.
  mark_habit_done: (input) =>
    habitNameFor(stringField(input, "habit_id")) || stringField(input, "name"),
  create_habit: (input) =>
    stringField(input, "name") || habitNameFor(stringField(input, "habit_id")),

  set_habit_schedule: (input) => {
    const days = input["days"];
    if (!Array.isArray(days) || days.length === 0) return undefined;
    const cleaned = days
      .map((d) => (typeof d === "string" ? d.trim() : ""))
      .filter((d) => d.length > 0);
    return cleaned.length ? cleaned.join(", ") : undefined;
  },

  pause_habit: (input) => {
    // Невідома локально звичка: результат виконавця несе і назву, і діапазон.
    const habit = habitNameFor(stringField(input, "habit_id"));
    if (!habit) return undefined;
    if (input["paused"] === false) return `${habit} · повернення з паузи`;
    // Показуємо саме діапазон: без нього картка підтвердження не давала б
    // відповісти на єдине питання, яке тут важить, — «на скільки?».
    const from = stringField(input, "from");
    const to = stringField(input, "to");
    const range = from && to ? `${from} – ${to}` : from ? `з ${from}` : "пауза";
    return `${habit} · ${range}`;
  },

  // `program_id` — технічний id, не назва: без `name` картка бере результат.
  start_workout: (input) => stringField(input, "name"),

  compare_weeks: (input) => {
    const a = stringField(input, "week_a");
    const b = stringField(input, "week_b");
    if (a && b) return `${a} vs ${b}`;
    if (a) return `${a} vs попередній`;
    if (b) return `поточний vs ${b}`;
    return "поточний vs попередній";
  },

  // Операції Фініка (change_category, delete/hide/split_transaction,
  // mark_debt_paid) свого білдера не мають: у вході лише id (`TX: m_…` на
  // картці — перевірка першої хвилі 2026-11-18), а підпис операції (опис,
  // сума) виконавець уже кладе в результат. Картка бере його без `(id:…)`.

  set_budget_limit: (input) => {
    const limit =
      numberField(input, "limit") ?? numberField(input, "target_amount");
    return joinParts([
      categoryLabelFor(stringField(input, "category_id")) ||
        stringField(input, "category_id"),
      limit !== undefined ? `${formatNumberUk(limit)} ₴` : undefined,
    ]);
  },
  update_budget: (input) => {
    const limit =
      numberField(input, "limit") ?? numberField(input, "target_amount");
    return joinParts([
      categoryLabelFor(stringField(input, "category_id")) ||
        stringField(input, "category_id"),
      limit !== undefined ? `${formatNumberUk(limit)} ₴` : undefined,
    ]);
  },

  set_monthly_plan: (input) => {
    const income = numberField(input, "income");
    const expense = numberField(input, "expense");
    const savings = numberField(input, "savings");
    return joinParts([
      income !== undefined ? `Дохід: ${formatNumberUk(income)} ₴` : undefined,
      expense !== undefined
        ? `Витрати: ${formatNumberUk(expense)} ₴`
        : undefined,
      savings !== undefined
        ? `Заощадження: ${formatNumberUk(savings)} ₴`
        : undefined,
    ]);
  },

  create_debt: (input) => {
    const amount = numberField(input, "amount");
    return joinParts([
      stringField(input, "name"),
      amount !== undefined ? `${formatNumberUk(amount)} ₴` : undefined,
    ]);
  },
  create_receivable: (input) => {
    const amount = numberField(input, "amount");
    return joinParts([
      stringField(input, "name"),
      amount !== undefined ? `${formatNumberUk(amount)} ₴` : undefined,
    ]);
  },

  add_asset: (input) => {
    const amount = numberField(input, "amount");
    return joinParts([
      stringField(input, "name"),
      amount !== undefined
        ? `${formatNumberUk(amount)} ${stringField(input, "currency") || "UAH"}`
        : undefined,
    ]);
  },

  recurring_expense: (input) => {
    const amount = numberField(input, "amount");
    return joinParts([
      stringField(input, "name"),
      amount !== undefined ? `${formatNumberUk(amount)} ₴` : undefined,
    ]);
  },

  export_report: (input) =>
    `Період: ${stringField(input, "period") || "month"}`,

  create_reminder: (input) => {
    return joinParts(
      [
        habitNameFor(stringField(input, "habit_id")),
        stringField(input, "time")
          ? `о ${stringField(input, "time")}`
          : undefined,
      ],
      " ",
    );
  },

  complete_habit_for_date: (input) => {
    const habitId = habitNameFor(stringField(input, "habit_id"));
    const date = stringField(input, "date");
    const state = input["completed"] === false ? "не виконано" : "виконано";
    if (habitId && date) return `${habitId} · ${date} · ${state}`;
    if (habitId) return `${habitId} · ${state}`;
    return undefined;
  },

  archive_habit: (input) => habitNameFor(stringField(input, "habit_id")),
  delete_habit: (input) => habitNameFor(stringField(input, "habit_id")),
  skip_habit: (input) =>
    joinParts([
      habitNameFor(stringField(input, "habit_id")),
      stringField(input, "date"),
    ]),
  add_habit_note: (input) =>
    joinParts([
      habitNameFor(stringField(input, "habit_id")),
      stringField(input, "date"),
    ]),
  remove_reminder: (input) =>
    joinParts([
      habitNameFor(stringField(input, "habit_id")),
      stringField(input, "time"),
    ]),
  edit_habit: (input) => habitNameFor(stringField(input, "habit_id")),

  add_calendar_event: (input) =>
    joinParts([stringField(input, "name"), stringField(input, "date")]),

  reorder_habits: (input) => {
    const ids = input["habit_ids"];
    return Array.isArray(ids)
      ? `${ids.length} ${pluralHabits(ids.length)}`
      : undefined;
  },

  habit_stats: (input) => {
    const habitId = habitNameFor(stringField(input, "habit_id"));
    const periodDays = numberField(input, "period_days") ?? 30;
    if (habitId) return `${habitId} · ${periodDays} ${pluralDays(periodDays)}`;
    return undefined;
  },

  add_recipe: (input) => {
    const timeMinutes = numberField(input, "time_minutes");
    return joinParts([
      stringField(input, "title"),
      timeMinutes !== undefined
        ? `${formatNumberUk(timeMinutes)} хв`
        : undefined,
    ]);
  },

  add_to_shopping_list: (input) =>
    joinParts([stringField(input, "name"), stringField(input, "quantity")]),

  consume_from_pantry: (input) => stringField(input, "name"),
  add_to_pantry: (input) =>
    joinParts([stringField(input, "name"), stringField(input, "unit")]),
  apply_receipt_to_pantry: (input) => {
    const id = numberField(input, "receipt_id");
    return id === undefined ? undefined : `Чек ${id}`;
  },
  check_shopping_item: (input) => stringField(input, "name"),
  remove_shopping_item: (input) => stringField(input, "name"),
  build_shopping_list: (input) => {
    const recipes = Array.isArray(input["recipes"])
      ? input["recipes"].filter((r): r is string => typeof r === "string")
      : [];
    if (input["source"] === "recipes" || recipes.length > 0) {
      return recipes.length > 0
        ? `Рецепти: ${recipes.slice(0, 3).join(", ")}`
        : "Рецепти";
    }
    return "Тижневий план";
  },
  update_meal: (input) =>
    joinParts([stringField(input, "name"), stringField(input, "date")]),
  delete_meal: (input) => stringField(input, "date"),
  log_recipe: (input) =>
    joinParts([
      stringField(input, "date"),
      numberField(input, "servings") !== undefined
        ? `${formatNumberUk(numberField(input, "servings") as number)} порц.`
        : undefined,
    ]),
  set_profile: (input) =>
    joinParts([
      numberField(input, "height_cm") !== undefined
        ? `${formatNumberUk(numberField(input, "height_cm") as number)} см`
        : undefined,
      stringField(input, "birth_date"),
    ]),
  notification_settings: (input) =>
    joinParts([
      stringField(input, "setting"),
      typeof input["enabled"] === "boolean"
        ? input["enabled"]
          ? "увімкнено"
          : "вимкнено"
        : undefined,
    ]),

  set_daily_plan: (input) => {
    const kcal = numberField(input, "kcal");
    const proteinG = numberField(input, "protein_g");
    return joinParts([
      kcal !== undefined ? `${formatNumberUk(kcal)} ккал` : undefined,
      proteinG !== undefined
        ? `${formatNumberUk(proteinG)} г білка`
        : undefined,
    ]);
  },

  suggest_meal: (input) =>
    joinParts([
      mealTypeLabelFor(stringField(input, "meal_type")),
      stringField(input, "focus"),
    ]),

  copy_meal_from_date: (input) => {
    const targetKcal = numberField(input, "target_kcal");
    return joinParts([
      stringField(input, "source_date"),
      targetKcal !== undefined
        ? `${formatNumberUk(targetKcal)} ккал`
        : undefined,
    ]);
  },
  plan_meals_for_day: (input) => {
    const targetKcal = numberField(input, "target_kcal");
    return joinParts([
      stringField(input, "source_date"),
      targetKcal !== undefined
        ? `${formatNumberUk(targetKcal)} ккал`
        : undefined,
    ]);
  },

  plan_workout: (input) => {
    const date = stringField(input, "date");
    const time = stringField(input, "time") || "09:00";
    const exercises = input["exercises"];
    return joinParts([
      date,
      `о ${time}`,
      Array.isArray(exercises)
        ? `${exercises.length} ${pluralExercises(exercises.length)}`
        : undefined,
    ]);
  },

  // Свого білдера немає: у вході лише `workout_id`, а результат виконавця
  // каже, скільки підходів зроблено.

  log_measurement: (input) => {
    const weightKg = numberField(input, "weight_kg");
    const bodyFatPct = numberField(input, "body_fat_pct");
    return joinParts([
      weightKg !== undefined ? `${formatNumberUk(weightKg)} кг` : undefined,
      bodyFatPct !== undefined
        ? `${formatNumberUk(bodyFatPct)}% жиру`
        : undefined,
    ]);
  },

  log_wellbeing: (input) => {
    const sleepHours = numberField(input, "sleep_hours");
    return joinParts([
      sleepHours !== undefined
        ? `${formatNumberUk(sleepHours)} год сну`
        : undefined,
      numberField(input, "energy_level") !== undefined
        ? `енергія ${numberField(input, "energy_level")}/5`
        : undefined,
      numberField(input, "mood_score") !== undefined
        ? `настрій ${numberField(input, "mood_score")}/5`
        : undefined,
    ]);
  },

  log_weight: (input) => {
    const weightKg = numberField(input, "weight_kg");
    return weightKg !== undefined
      ? `${formatNumberUk(weightKg)} кг`
      : undefined;
  },

  suggest_workout: (input) =>
    stringField(input, "focus") || "Загальне тренування",

  // `source_workout_id` — технічний id, тож на картці лише дата.
  copy_workout: (input) => {
    const date = stringField(input, "date");
    return date ? `на ${date}` : "Останнє тренування";
  },

  compare_progress: (input) => {
    const exercise = stringField(input, "exercise_name");
    const muscle = stringField(input, "muscle_group");
    const period = numberField(input, "period_days") ?? 30;
    return joinParts([exercise || muscle, `${period} ${pluralDays(period)}`]);
  },

  // rel-16: `set_goal` зберігає ЛИШЕ денну норму ккал; ціль ваги, дедлайн
  // і тренування виконавець не пише (і каже про це моделі). Картка
  // «Ціль встановлено» показувала опис і цільову вагу, тобто те, чого не
  // збережено (перевірка першої хвилі 2026-11-18). Без ккал виконавець
  // відмовляє, і картка бере текст відмови.
  set_goal: (input) => {
    const kcal = numberField(input, "daily_kcal");
    return kcal !== undefined && kcal > 0
      ? `${formatNumberUk(kcal)} ккал/день`
      : undefined;
  },

  spending_trend: periodSummary,
  weight_chart: periodSummary,
  category_breakdown: periodSummary,
  detect_anomalies: periodSummary,
  habit_trend: periodSummary,

  calculate_1rm: (input) => {
    const weightKg = numberField(input, "weight_kg");
    const reps = numberField(input, "reps");
    return joinParts([
      weightKg !== undefined ? `${formatNumberUk(weightKg)} кг` : undefined,
      reps !== undefined ? `${reps} повт.` : undefined,
    ]);
  },

  convert_units: (input) => {
    const value = numberField(input, "value");
    return joinParts(
      [
        value !== undefined ? `${formatNumberUk(value)}` : undefined,
        stringField(input, "from_unit") && stringField(input, "to_unit")
          ? `${stringField(input, "from_unit")} → ${stringField(input, "to_unit")}`
          : undefined,
      ],
      " ",
    );
  },

  save_note: (input) =>
    stringField(input, "title") || stringField(input, "name"),
  list_notes: (input) =>
    stringField(input, "title") || stringField(input, "name"),
  delete_note: () => "Нотатку видалено",

  export_module_data: (input) => {
    const mod = stringField(input, "module");
    return mod ? `Модуль: ${mod}` : "Експорт даних";
  },

  // AI-DANGER: беремо саме `fact`, а не сирий `result`. У результаті
  // виконавця живе технічний id (`…, id:84920a0a-…`) — він потрібен моделі,
  // щоб потім викликати `forget`, але в картці це шум, який користувач
  // читає як збій. Поля `key`/`id` тут стояли помилково: схема `remember`
  // несе `fact` + `category`, тож білдер завжди повертав `undefined` і
  // картка падала у `truncate(result)` — тобто показувала id.
  remember: (input) => stringField(input, "fact"),
  forget: () => "Запис видалено з памʼяті",

  my_profile: () => "Профіль користувача",

  undo_last_action: () => "Остання дія чату",

  set_one_time_reminder: (input) =>
    joinParts([
      stringField(input, "text"),
      stringField(input, "due_at")?.replace("T", " "),
    ]),
  one_time_reminders: (input) =>
    input["action"] === "cancel"
      ? "Скасування разового нагадування"
      : "Заплановані разові нагадування",

  recall_memory: (input) => stringField(input, "query") || "Пошук у памʼяті",
};

const QUERY_TOOLS_FOR_PASSTHROUGH: ReadonlySet<string> = new Set([
  "query_transactions",
  "aggregate_spending",
  "compare_periods",
  "query_workouts",
  "exercise_progress",
  "training_stats",
  "query_habits",
  "habit_correlation",
  "query_nutrition",
  "nutrition_averages",
  "query_pantry",
  "query_shopping_list",
  "query_recipes",
  "query_foods",
]);

/**
 * Public registry entry point. Returns the rendered summary for an action,
 * looking up the per-tool builder first, then the read-only query pass-through,
 * then the result-truncation fallback.
 *
 * Mirrors the legacy `summaryFor(name, input, result)` signature.
 */
export function renderSummary(
  name: string,
  input: ChatAction["input"] | SummaryInput,
  result: string,
): string {
  const truncate = (s: string, max = 120): string =>
    s.length > max ? `${s.slice(0, max - 1)}…` : s;
  const inputObj = (input || {}) as SummaryInput;

  if (QUERY_TOOLS_FOR_PASSTHROUGH.has(name)) {
    return result;
  }

  const builder = SUMMARY_REGISTRY[name];
  if (builder) {
    const built = builder(inputObj);
    if (built !== undefined) return built;
  }

  return truncate(stripTechnicalIds(result));
}
